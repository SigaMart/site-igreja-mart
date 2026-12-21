// Conexão com o WhatsApp por Evolution API (v2) ou GoWA (go-whatsapp-web-multidevice).
// Cada canal guarda: provedor, url do servidor, apikey (Evolution) ou usuário/senha (GoWA) e a instância.
//
// Evolution API v2 (cabeçalho apikey)
//   POST   /instance/create                      cria a instância (canal)
//   GET    /instance/connect/{instancia}         QR code (base64) e código de pareamento
//   GET    /instance/connectionState/{instancia} status: open | connecting | close
//   DELETE /instance/logout/{instancia}          desconecta o número
//   GET    /group/fetchAllGroups/{instancia}     grupos do número
//   POST   /message/sendText/{instancia}         texto
//   POST   /message/sendMedia/{instancia}        imagem, vídeo e documento (URL)
//   POST   /message/sendWhatsAppAudio/{instancia} áudio de voz (URL)
//
// GoWA (autenticação básica; com vários números, cabeçalho X-Device-Id = instância)
//   GET  /app/login        QR code (qr_link)
//   GET  /app/devices      números conectados
//   GET  /app/logout       desconecta
//   GET  /user/my/groups   grupos
//   POST /send/message     texto
//   POST /send/link        texto com link: a GoWA lê a página e manda com a "capa" (título, descrição e imagem)
//   POST /send/image | /send/video | /send/audio | /send/file   mídia (URL)
//   POST /message/{id}/revoke  apagar para todos (Evolution: DELETE /chat/deleteMessageForEveryone/{instancia})

export type Canal = {
  id: number; nome: string; provedor: 'evolution' | 'gowa'; url: string;
  apikey: string | null; instancia: string | null; usuario: string | null; senha: string | null;
};
export type Midia = { tipo: 'imagem' | 'video' | 'audio' | 'documento'; url: string; mime: string; nome: string };
export type Status = { conectado: boolean; estado: string; detalhe?: string };

const base = (c: Canal) => c.url.replace(/\/+$/, '');
const TEMPO = 25_000;

async function chamar(c: Canal, metodo: string, caminho: string, corpo?: unknown) {
  const h: Record<string, string> = { Accept: 'application/json' };
  if (corpo !== undefined) h['Content-Type'] = 'application/json';
  if (c.provedor === 'evolution') h.apikey = c.apikey ?? '';
  else {
    if (c.usuario) h.Authorization = 'Basic ' + btoa(`${c.usuario}:${c.senha ?? ''}`);
    if (c.instancia) h['X-Device-Id'] = c.instancia;
  }
  const r = await fetch(base(c) + caminho, {
    method: metodo, headers: h, body: corpo === undefined ? undefined : JSON.stringify(corpo),
    signal: AbortSignal.timeout(TEMPO),
  });
  const texto = await r.text();
  let json: any = null;
  try { json = JSON.parse(texto); } catch { /* resposta sem JSON */ }
  if (!r.ok) {
    const msg = json?.response?.message ?? json?.message ?? json?.error ?? texto.slice(0, 200);
    throw new Error(`${r.status}: ${Array.isArray(msg) ? msg.join(', ') : typeof msg === 'string' ? msg : JSON.stringify(msg)}`);
  }
  return json;
}

const inst = (c: Canal) => encodeURIComponent(c.instancia ?? '');

/** Número no formato do provedor (grupos já vêm com @g.us). */
function destino(c: Canal, d: string) {
  if (d.includes('@')) return d;
  return c.provedor === 'gowa' ? `${d}@s.whatsapp.net` : d;
}

export async function criarInstancia(c: Canal) {
  if (c.provedor !== 'evolution') return;
  try {
    await chamar(c, 'POST', '/instance/create', { instanceName: c.instancia, qrcode: true, integration: 'WHATSAPP-BAILEYS' });
  } catch (e) {
    // Já existe: tudo bem
    if (!/already|in use|existe|403|409/i.test(String(e))) throw e;
  }
}

export async function status(c: Canal): Promise<Status> {
  if (c.provedor === 'evolution') {
    const r = await chamar(c, 'GET', `/instance/connectionState/${inst(c)}`);
    const estado = r?.instance?.state ?? r?.state ?? 'desconhecido';
    return { conectado: estado === 'open', estado };
  }
  // GoWA: /app/status diz se o aparelho está logado. (/app/devices lista também aparelhos cadastrados
  // que ainda não leram o QR, por isso não serve para saber se está conectado.)
  try {
    const r = await chamar(c, 'GET', '/app/status');
    const s = r?.results ?? {};
    const conectado = !!s.is_logged_in;
    return { conectado, estado: conectado ? 'open' : s.is_connected ? 'connecting' : 'close', detalhe: s.jid || undefined };
  } catch (e) {
    if (!/^404/.test(String((e as Error).message))) throw e;
  }
  // Versões antigas da GoWA (sem /app/status): aparelhos com número (jid) vinculado; nas bem antigas
  // a lista nem tem "jid" e só traz os aparelhos logados
  const r = await chamar(c, 'GET', '/app/devices');
  const lista: any[] = Array.isArray(r?.results) ? r.results : [];
  const logados = lista.some((d) => 'jid' in d) ? lista.filter((d) => d.jid) : lista;
  const conectado = logados.length > 0;
  return { conectado, estado: conectado ? 'open' : 'close', detalhe: conectado ? logados.map((d) => d.jid ?? d.device ?? d.name).join(', ') : undefined };
}

/** QR code para conectar: devolve uma imagem (data URL ou link) e, se houver, o código de pareamento. */
export async function conectar(c: Canal): Promise<{ qr?: string; codigo?: string; mensagem?: string }> {
  if (c.provedor === 'evolution') {
    await criarInstancia(c);
    const r = await chamar(c, 'GET', `/instance/connect/${inst(c)}`);
    if (r?.instance?.state === 'open') return { mensagem: 'Este número já está conectado.' };
    const qr = r?.base64 ?? r?.qrcode?.base64;
    return { qr, codigo: r?.pairingCode ?? undefined };
  }
  const r = await chamar(c, 'GET', '/app/login');
  const link: string | undefined = r?.results?.qr_link;
  if (!link) return { mensagem: r?.message ?? 'Sem QR code (o número pode já estar conectado).' };
  // O link do QR aponta para o servidor da GoWA, que pode exigir login: baixa e devolve como imagem.
  try {
    const h: Record<string, string> = {};
    if (c.usuario) h.Authorization = 'Basic ' + btoa(`${c.usuario}:${c.senha ?? ''}`);
    const img = await fetch(link, { headers: h, signal: AbortSignal.timeout(TEMPO) });
    const buf = new Uint8Array(await img.arrayBuffer());
    let bin = '';
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return { qr: `data:${img.headers.get('content-type') ?? 'image/png'};base64,${btoa(bin)}` };
  } catch {
    return { qr: link };
  }
}

export async function desconectar(c: Canal) {
  if (c.provedor === 'evolution') await chamar(c, 'DELETE', `/instance/logout/${inst(c)}`);
  else await chamar(c, 'GET', '/app/logout');
}

export async function grupos(c: Canal): Promise<{ id: string; nome: string }[]> {
  if (c.provedor === 'evolution') {
    const r = await chamar(c, 'GET', `/group/fetchAllGroups/${inst(c)}?getParticipants=false`);
    return (Array.isArray(r) ? r : []).map((g: any) => ({ id: g.id, nome: g.subject ?? g.id }));
  }
  const r = await chamar(c, 'GET', '/user/my/groups');
  const lista = r?.results?.data ?? r?.results ?? [];
  return (Array.isArray(lista) ? lista : []).map((g: any) => ({ id: g.JID ?? g.jid ?? g.id, nome: g.Name ?? g.name ?? g.JID }));
}

/** Envia uma mensagem (texto e/ou uma mídia) para um número ou grupo. */
export async function enviar(c: Canal, para: string, texto: string, midia?: Midia | null) {
  const d = destino(c, para);
  if (c.provedor === 'evolution') {
    const i = inst(c);
    if (!midia) return chamar(c, 'POST', `/message/sendText/${i}`, { number: d, text: texto, linkPreview: true });
    if (midia.tipo === 'audio') {
      await chamar(c, 'POST', `/message/sendWhatsAppAudio/${i}`, { number: d, audio: midia.url });
      // Áudio não tem legenda: o texto vai em seguida
      if (texto.trim()) await chamar(c, 'POST', `/message/sendText/${i}`, { number: d, text: texto });
      return;
    }
    const mediatype = midia.tipo === 'imagem' ? 'image' : midia.tipo === 'video' ? 'video' : 'document';
    return chamar(c, 'POST', `/message/sendMedia/${i}`, { number: d, mediatype, mimetype: midia.mime, caption: texto, media: midia.url, fileName: midia.nome });
  }
  // GoWA
  if (!midia) {
    // Com link: vai pela rota de link, que monta a capa da página. Ela põe o link numa linha
    // abaixo do texto, então o link sai do meio do texto para não aparecer duas vezes.
    const link = primeiroLink(texto);
    if (link) {
      const legenda = texto.replace(new RegExp(link.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[.,;:!?]*'), '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/[ \t]{2,}/g, ' ').trim();
      try {
        return await chamar(c, 'POST', '/send/link', { phone: d, link, caption: legenda });
      } catch (e) {
        // Recusado antes de sair (rota ausente, página fora do ar…): manda como texto simples
        if (!/^(400|404|405|422|500):/.test(String((e as Error).message))) throw e;
      }
    }
    return chamar(c, 'POST', '/send/message', { phone: d, message: texto });
  }
  const rota = { imagem: 'image', video: 'video', audio: 'audio', documento: 'file' }[midia.tipo];
  const campo = { imagem: 'image_url', video: 'video_url', audio: 'audio_url', documento: 'file_url' }[midia.tipo];
  await chamar(c, 'POST', `/send/${rota}`, { phone: d, caption: texto, [campo]: midia.url });
  if (midia.tipo === 'audio' && texto.trim()) await chamar(c, 'POST', '/send/message', { phone: d, message: texto });
}

/** Primeiro link (http/https) do texto, sem a pontuação colada no fim. */
export function primeiroLink(texto: string) {
  return texto.match(/https?:\/\/[^\s<>"]+/)?.[0].replace(/[.,;:!?)\]}*_~]+$/, '') ?? null;
}

/** O WhatsApp só deixa apagar para todos até cerca de 2 dias e meio depois do envio. */
export const PRAZO_APAGAR_MS = 60 * 3600_000;

/** Apaga para todos uma mensagem enviada por este número ("Esta mensagem foi apagada" para quem recebeu). */
export async function apagarParaTodos(c: Canal, jid: string, id: string) {
  if (c.provedor === 'evolution') {
    await chamar(c, 'DELETE', `/chat/deleteMessageForEveryone/${inst(c)}`, { id, remoteJid: jid, fromMe: true });
    return;
  }
  await chamar(c, 'POST', `/message/${encodeURIComponent(id)}/revoke`, { phone: jid });
}

/** Tipo de mídia a partir do mime. */
export function tipoDaMidia(mime: string): Midia['tipo'] {
  if (mime.startsWith('image/')) return 'imagem';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  return 'documento';
}

// ---------- Conversas (tela no estilo WhatsApp Web)
//   GoWA:      GET /chats · GET /chat/{jid}/messages · GET /message/{id}/download · GET /user/my/contacts
//   Evolution: POST /chat/findChats · POST /chat/findMessages · POST /chat/getBase64FromMediaMessage · POST /chat/findContacts

export type Conversa = { jid: string; nome: string; quando: string | null; grupo: boolean };
export type Mensagem = { id: string; deMim: boolean; texto: string; quando: string; tipo: string | null; autor: string | null };

const ehGrupo = (jid: string) => jid.endsWith('@g.us');
const numeroDoJid = (jid: string) => jid.split('@')[0].split(':')[0];
/** Normaliza o que cada provedor chama de "agora" (ISO, segundos ou milissegundos). */
function iso(v: unknown): string | null {
  if (v == null || v === '') return null;
  if (typeof v === 'number' || /^\d+$/.test(String(v))) { const n = Number(v); return new Date(n < 1e12 ? n * 1000 : n).toISOString(); }
  const d = new Date(String(v));
  return isNaN(+d) ? null : d.toISOString();
}

export async function conversas(c: Canal, busca = '', offset = 0): Promise<{ lista: Conversa[]; total: number }> {
  if (c.provedor === 'evolution') {
    const r = await chamar(c, 'POST', `/chat/findChats/${inst(c)}`, {});
    let lista: Conversa[] = (Array.isArray(r) ? r : []).map((x: any) => {
      const jid = x.remoteJid ?? x.id;
      return { jid, nome: x.name ?? x.pushName ?? numeroDoJid(jid), quando: iso(x.updatedAt ?? x.lastMessage?.messageTimestamp), grupo: ehGrupo(jid) };
    }).filter((x: Conversa) => x.jid && !x.jid.includes('@broadcast') && !x.jid.includes('@lid'));
    if (busca) lista = lista.filter((x) => x.nome.toLowerCase().includes(busca.toLowerCase()) || x.jid.includes(busca));
    lista.sort((a, b) => (b.quando ?? '').localeCompare(a.quando ?? ''));
    return { lista: lista.slice(offset, offset + 50), total: lista.length };
  }
  const q = new URLSearchParams({ limit: '50', offset: String(offset) });
  if (busca) q.set('search', busca);
  const r = await chamar(c, 'GET', `/chats?${q}`);
  const dados: any[] = r?.results?.data ?? [];
  return {
    lista: dados.filter((x) => x.jid && !x.jid.includes('@broadcast') && !x.jid.includes('@newsletter'))
      .map((x) => ({ jid: x.jid, nome: x.name || numeroDoJid(x.jid), quando: iso(x.last_message_time), grupo: ehGrupo(x.jid) })),
    total: r?.results?.pagination?.total ?? dados.length,
  };
}

/** Mensagens de uma conversa, da mais antiga para a mais nova. */
export async function mensagens(c: Canal, jid: string, offset = 0): Promise<Mensagem[]> {
  if (c.provedor === 'evolution') {
    const r = await chamar(c, 'POST', `/chat/findMessages/${inst(c)}`, { where: { key: { remoteJid: jid } }, page: Math.floor(offset / 50) + 1, offset: 50 });
    const recs: any[] = r?.messages?.records ?? (Array.isArray(r) ? r : []);
    return recs.map((m) => {
      const msg = m.message ?? {};
      const texto = msg.conversation ?? msg.extendedTextMessage?.text ?? msg.imageMessage?.caption ?? msg.videoMessage?.caption ?? msg.documentMessage?.fileName ?? '';
      const tipo = msg.imageMessage ? 'image' : msg.videoMessage ? 'video' : msg.audioMessage ? 'audio' : msg.documentMessage ? 'document' : msg.stickerMessage ? 'sticker' : null;
      return { id: m.key?.id, deMim: !!m.key?.fromMe, texto, quando: iso(m.messageTimestamp) ?? '', tipo, autor: m.key?.fromMe ? null : m.pushName ?? null };
    }).reverse();
  }
  const q = new URLSearchParams({ limit: '50', offset: String(offset) });
  const r = await chamar(c, 'GET', `/chat/${encodeURIComponent(jid)}/messages?${q}`);
  const dados: any[] = r?.results?.data ?? [];
  const lista = dados.filter((m) => m.media_type !== 'call' && (m.content || m.media_type)).map((m) => ({
    id: m.id, deMim: !!m.is_from_me, texto: m.content ?? '', quando: iso(m.timestamp) ?? '', tipo: m.media_type || null,
    autor: m.is_from_me ? null : m.sender_display_name || numeroDoJid(m.sender_jid ?? ''),
  }));
  // A GoWA devolve da mais nova para a mais antiga
  return lista.sort((a, b) => a.quando.localeCompare(b.quando));
}

/** Baixa a mídia de uma mensagem recebida/enviada (para mostrar na conversa). */
export async function midiaDaMensagem(c: Canal, jid: string, id: string): Promise<Response> {
  if (c.provedor === 'evolution') {
    const r = await chamar(c, 'POST', `/chat/getBase64FromMediaMessage/${inst(c)}`, { message: { key: { id, remoteJid: jid } }, convertToMp4: false });
    const bin = Uint8Array.from(atob(r?.base64 ?? ''), (x) => x.charCodeAt(0));
    return new Response(bin, { headers: { 'Content-Type': r?.mimetype ?? 'application/octet-stream' } });
  }
  const r = await chamar(c, 'GET', `/message/${encodeURIComponent(id)}/download?phone=${encodeURIComponent(jid)}`);
  let url: string | undefined = r?.results?.file_url;
  if (!url && r?.results?.file_path) url = `${base(c)}/${String(r.results.file_path).replace(/^\/+/, '')}`;
  if (!url) throw new Error('Mídia indisponível');
  // O arquivo fica no servidor da GoWA, que pode pedir login
  const h: Record<string, string> = {};
  if (c.usuario) h.Authorization = 'Basic ' + btoa(`${c.usuario}:${c.senha ?? ''}`);
  const arq = await fetch(new URL(url, base(c) + '/').href, { headers: h, signal: AbortSignal.timeout(TEMPO) });
  if (!arq.ok) throw new Error(`Mídia indisponível (${arq.status})`);
  return new Response(arq.body, { headers: { 'Content-Type': arq.headers.get('content-type') ?? 'application/octet-stream' } });
}

/** Contatos salvos no celular (para escolher destinatários). */
export async function contatosDoWhatsApp(c: Canal): Promise<{ id: string; nome: string }[]> {
  if (c.provedor === 'evolution') {
    const r = await chamar(c, 'POST', `/chat/findContacts/${inst(c)}`, {});
    return (Array.isArray(r) ? r : []).filter((x: any) => x.remoteJid?.endsWith('@s.whatsapp.net'))
      .map((x: any) => ({ id: x.remoteJid, nome: x.pushName || numeroDoJid(x.remoteJid) }));
  }
  const r = await chamar(c, 'GET', '/user/my/contacts');
  const lista: any[] = r?.results?.data ?? [];
  return lista.filter((x) => x.jid?.endsWith('@s.whatsapp.net')).map((x) => ({ id: x.jid, nome: x.name || numeroDoJid(x.jid) }));
}
