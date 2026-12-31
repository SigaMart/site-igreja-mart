// Notificações push (Web Push, sem Firebase): quem ativou os avisos no site (botão já retirado) segue inscrito,
// e o painel envia avisos na hora ou agendados. Tudo com WebCrypto, rodando no próprio Worker.
//
// - Chaves VAPID: geradas sozinhas no primeiro uso e guardadas em config (push_vapid).
// - Conteúdo criptografado conforme RFC 8291 (aes128gcm); assinatura VAPID conforme RFC 8292.
// - Cada rodada do agendador manda para até POR_RODADA inscritos (limite de requisições do Worker).
import { SITE } from '../../config/site';
import { brParaUtc, lerConfig, todos, um, executar } from './db';

const POR_RODADA = 40;
const enc = new TextEncoder();

const b64url = (b: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const deB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0));
const juntar = (...partes: Uint8Array[]) => {
  const r = new Uint8Array(partes.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of partes) { r.set(p, i); i += p.length; }
  return r;
};

type Vapid = { publica: string; privada: JsonWebKey };

/** Chaves VAPID do site (cria na primeira vez). A pública vai para o navegador; a privada nunca sai do servidor. */
export async function chavesVapid(): Promise<Vapid> {
  const salvo = await lerConfig('push_vapid', '');
  if (salvo) return JSON.parse(salvo);
  const par = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  const publica = b64url((await crypto.subtle.exportKey('raw', par.publicKey)) as ArrayBuffer);
  const privada = (await crypto.subtle.exportKey('jwk', par.privateKey)) as JsonWebKey;
  const v = { publica, privada };
  // Se duas requisições criarem ao mesmo tempo, fica a primeira gravada
  await executar('INSERT INTO config (chave, valor) VALUES (?, ?) ON CONFLICT(chave) DO NOTHING', 'push_vapid', JSON.stringify(v));
  return JSON.parse((await lerConfig('push_vapid', ''))!);
}

async function cabecalhoVapid(endpoint: string, v: Vapid) {
  const aud = new URL(endpoint).origin;
  const cab = b64url(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const corpo = b64url(enc.encode(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: SITE.url })));
  const chave = await crypto.subtle.importKey('jwk', v.privada, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const ass = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, chave, enc.encode(`${cab}.${corpo}`));
  return `vapid t=${cab}.${corpo}.${b64url(ass)}, k=${v.publica}`;
}

async function hkdf(sal: Uint8Array, ikm: Uint8Array, info: Uint8Array, bytes: number) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: sal, info }, k, bytes * 8));
}

/** Criptografa a mensagem para um inscrito (RFC 8291, aes128gcm, um registro só). */
async function criptografar(texto: string, p256dh: string, auth: string) {
  const uaPublica = deB64url(p256dh), segredo = deB64url(auth);
  const efemera = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
  const asPublica = new Uint8Array((await crypto.subtle.exportKey('raw', efemera.publicKey)) as ArrayBuffer);
  const chaveUa = await crypto.subtle.importKey('raw', uaPublica, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const compartilhado = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: chaveUa }, efemera.privateKey, 256));

  const ikm = await hkdf(segredo, compartilhado, juntar(enc.encode('WebPush: info\0'), uaPublica, asPublica), 32);
  const sal = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(sal, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(sal, ikm, enc.encode('Content-Encoding: nonce\0'), 12);

  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const cifrado = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, juntar(enc.encode(texto), new Uint8Array([2]))));
  const rs = new Uint8Array([0, 0, 0x10, 0]); // tamanho do registro: 4096
  return juntar(sal, rs, new Uint8Array([asPublica.length]), asPublica, cifrado);
}

export type Inscricao = { id: number; endpoint: string; p256dh: string; auth: string };
export type Aviso = { titulo: string; corpo: string; url: string };

/** Envia para um inscrito. Devolve 'ok', 'expirada' (apagar a inscrição) ou lança erro. */
export async function enviarPush(i: Inscricao, aviso: Aviso, v: Vapid) {
  const r = await fetch(i.endpoint, {
    method: 'POST',
    headers: {
      Authorization: await cabecalhoVapid(i.endpoint, v),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: String(3 * 24 * 3600),
      Urgency: 'normal',
    },
    body: await criptografar(JSON.stringify(aviso), i.p256dh, i.auth),
  });
  if (r.status === 404 || r.status === 410) return 'expirada';
  if (!r.ok) throw new Error(`${r.status} ${(await r.text()).slice(0, 120)}`);
  return 'ok';
}

type EnvioPush = { id: number; titulo: string; corpo: string; url: string | null; status: string; cursor: number };

/** Manda os avisos que já chegaram na hora, em lotes. Chamado a cada minuto pelo agendador e ao enviar "agora". */
export async function processarPush() {
  const envios = await todos<EnvioPush>(
    "SELECT * FROM push_envios WHERE status IN ('agendado', 'enviando') AND agendado_para <= ? ORDER BY agendado_para LIMIT 2", new Date().toISOString());
  if (!envios.length) return;
  const v = await chavesVapid();
  let orcamento = POR_RODADA;
  for (const e of envios) {
    if (orcamento <= 0) break;
    if (e.status === 'agendado') {
      const total = (await um<{ n: number }>('SELECT COUNT(*) n FROM push_inscricoes'))?.n ?? 0;
      await executar("UPDATE push_envios SET status = 'enviando', total = ? WHERE id = ? AND status = 'agendado'", total, e.id);
    }
    const lote = await todos<Inscricao>('SELECT * FROM push_inscricoes WHERE id > ? ORDER BY id LIMIT ?', e.cursor, orcamento);
    orcamento -= lote.length;
    const aviso = { titulo: e.titulo, corpo: e.corpo, url: e.url || '/' };
    const res = await Promise.allSettled(lote.map((i) => enviarPush(i, aviso, v)));
    let ok = 0, erros = 0;
    const expiradas: number[] = [];
    res.forEach((r, k) => {
      if (r.status === 'fulfilled') { ok++; if (r.value === 'expirada') { ok--; expiradas.push(lote[k].id); } }
      else erros++;
    });
    if (expiradas.length) await executar(`DELETE FROM push_inscricoes WHERE id IN (${expiradas.join(',')})`);
    const cursor = lote.length ? lote[lote.length - 1].id : e.cursor;
    const resta = (await um<{ n: number }>('SELECT COUNT(*) n FROM push_inscricoes WHERE id > ?', cursor))?.n ?? 0;
    await executar(
      `UPDATE push_envios SET cursor = ?, enviados = enviados + ?, erros = erros + ?, expiradas = expiradas + ?,
       status = CASE WHEN ? = 0 THEN 'enviado' ELSE 'enviando' END WHERE id = ?`,
      cursor, ok, erros, expiradas.length, resta, e.id);
  }
}

export async function gravarInscricao(s: { endpoint?: string; keys?: { p256dh?: string; auth?: string } }, userAgent = '') {
  if (!s?.endpoint?.startsWith('https://') || !s.keys?.p256dh || !s.keys?.auth) throw new Error('Inscrição inválida');
  await executar(
    `INSERT INTO push_inscricoes (endpoint, p256dh, auth, dispositivo) VALUES (?, ?, ?, ?)
     ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth`,
    s.endpoint, s.keys.p256dh, s.keys.auth, /iphone|ipad/i.test(userAgent) ? 'iPhone' : /android/i.test(userAgent) ? 'Android' : 'Computador');
}

export const removerInscricao = (endpoint: string) => executar('DELETE FROM push_inscricoes WHERE endpoint = ?', endpoint);

/** Cria um aviso (tela de Notificações e MCP). `agendadoPara` em horário de Brasília; vazio = sai agora. */
export async function criarAviso(d: { titulo: string; corpo: string; url: string; agendadoPara: string }) {
  const titulo = d.titulo.slice(0, 80), corpo = d.corpo.slice(0, 300);
  if (!titulo || !corpo) throw new Error('Preencha o título e a mensagem.');
  let url = d.url || '/';
  if (!/^(\/|https:\/\/)/.test(url)) url = '/' + url.replace(/^\/+/, '');
  const quando = d.agendadoPara ? brParaUtc(d.agendadoPara) : new Date().toISOString();
  if (d.agendadoPara && Date.parse(quando) < Date.now() - 60_000) throw new Error('Escolha uma data e hora no futuro.');
  const r = await executar('INSERT INTO push_envios (titulo, corpo, url, agendado_para) VALUES (?, ?, ?, ?)', titulo, corpo, url, quando);
  if (!d.agendadoPara) await processarPush();
  return { id: Number(r.meta.last_row_id), quando };
}
