// Proteção do formulário público de cadastro contra robôs e abuso:
// 1. senha de formulário assinada (prova que a página foi aberta, por quanto tempo, e vale para um envio só);
// 2. limite de envios por rede, por telefone e no total;
// 3. Cloudflare Turnstile, quando as chaves estão configuradas no painel (Membros → Link e QR code).
import { lerConfig, gravarConfig, executar, um } from './db';

const TEMPO_MINIMO = 5_000; // ninguém lê os termos e preenche em menos de 5 segundos
const VALIDADE = 24 * 3600_000;
// Por hora. O da rede é alto de propósito: num culto, muita gente se cadastra pelo mesmo Wi-Fi da igreja.
const LIMITE_REDE = 80, LIMITE_TELEFONE = 5, LIMITE_TOTAL = 400;

const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');

async function segredo() {
  const s = await lerConfig('cadastro_segredo');
  if (s) return s;
  const novo = hex(crypto.getRandomValues(new Uint8Array(32)).buffer);
  // Duas requisições ao mesmo tempo: vale o que foi gravado primeiro
  await executar("INSERT INTO config (chave, valor) VALUES ('cadastro_segredo', ?) ON CONFLICT(chave) DO NOTHING", novo);
  return lerConfig('cadastro_segredo');
}
async function chave() {
  return crypto.subtle.importKey('raw', new TextEncoder().encode(await segredo()), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
/** Código irreversível para contar envios sem guardar o IP nem o telefone. */
export const codificar = async (texto: string) => hex(await crypto.subtle.sign('HMAC', await chave(), new TextEncoder().encode(texto))).slice(0, 32);

export async function gerarSenha() {
  const dados = `${Date.now()}.${crypto.randomUUID()}`;
  return `${dados}.${hex(await crypto.subtle.sign('HMAC', await chave(), new TextEncoder().encode(dados)))}`;
}

/** Devolve o código único do formulário ou lança Error com a mensagem para a pessoa. */
export async function conferirSenha(senha: string) {
  const m = senha.match(/^(\d{13})\.([0-9a-f-]{36})\.([0-9a-f]{64})$/);
  const assinatura = m && Uint8Array.from(m[3].match(/../g)!, (x) => parseInt(x, 16));
  if (!m || !(await crypto.subtle.verify('HMAC', await chave(), assinatura!, new TextEncoder().encode(`${m[1]}.${m[2]}`)))) throw new Error('Não foi possível validar o formulário. Recarregue a página e tente de novo.');
  const tempo = Date.now() - Number(m[1]);
  if (tempo > VALIDADE) throw new Error('A página ficou aberta por muito tempo. Recarregue e preencha de novo.');
  if (tempo < TEMPO_MINIMO) throw new Error('Foi rápido demais. Aguarde alguns segundos e toque em enviar de novo.');
  return m[2];
}

export async function dentroDoLimite(ipHash: string, telHash: string) {
  const r = await um<{ rede: number; tel: number; total: number }>(
    `SELECT COALESCE(SUM(ip_hash = ?), 0) rede, COALESCE(SUM(tel_hash = ?), 0) tel, COUNT(*) total FROM membros_envios WHERE criado_em > datetime('now', '-1 hour')`, ipHash, telHash);
  return !r || (r.rede < LIMITE_REDE && r.tel < LIMITE_TELEFONE && r.total < LIMITE_TOTAL);
}

// ---------- Cloudflare Turnstile
export async function turnstile() {
  const site = await lerConfig('turnstile_site'), secreta = await lerConfig('turnstile_secreta');
  return site && secreta ? { site, secreta } : null;
}
export async function salvarTurnstile(site: string, secreta: string) {
  await gravarConfig('turnstile_site', site);
  await gravarConfig('turnstile_secreta', secreta);
}
/** Pergunta à Cloudflare se a resposta do desafio é válida. */
export async function conferirTurnstile(secreta: string, resposta: string, ip: string) {
  if (!resposta || resposta.length > 2048) return false;
  const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ secret: secreta, response: resposta, ...(ip ? { remoteip: ip } : {}) }),
    signal: AbortSignal.timeout(10_000),
  });
  return ((await r.json()) as { success?: boolean }).success === true;
}
