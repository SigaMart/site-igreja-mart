// Arquivos recebidos pelo MCP: por link público, por uma mídia já guardada no painel ou em base64.
import { env } from 'cloudflare:workers';
import { z } from 'astro/zod';
import { LIMITE_MB } from '../admin/midia';
import type { Contexto } from './tipos';

export const campoArquivo = (d: string) => z.strictObject({
  link: z.string().max(2000).optional().describe('Link direto e público (https) ou /midia/… devolvido por midia_enviar'),
  base64: z.string().optional().describe('Conteúdo em base64, quando não houver link (só arquivos pequenos)'),
  nome: z.string().max(150).optional().describe('Nome com extensão, ex.: convite.jpg'),
}).describe(d);
export type EntradaArquivo = z.output<ReturnType<typeof campoArquivo>>;

const MIMES: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg', aac: 'audio/aac', wav: 'audio/wav', pdf: 'application/pdf',
};
const ACEITOS = /^(image\/(jpeg|png|webp|gif|heic)|video\/|audio\/|application\/(pdf|zip|msword|vnd\.(ms-|openxmlformats))|text\/(plain|csv))/;
const extensao = (nome: string) => nome.match(/\.([a-z0-9]{2,5})$/i)?.[1].toLowerCase() ?? '';

export async function lerArquivo(e: EntradaArquivo, ctx: Contexto): Promise<File> {
  const montar = (dados: ArrayBuffer | Uint8Array, nome: string, mime = '') => {
    if (dados.byteLength > LIMITE_MB * 1024 * 1024) throw new Error(`O arquivo passa de ${LIMITE_MB} MB.`);
    if (!dados.byteLength) throw new Error('O arquivo está vazio.');
    let tipo = mime.split(';')[0].trim().toLowerCase();
    if (!tipo || tipo === 'application/octet-stream') tipo = MIMES[extensao(nome)] ?? '';
    // As mídias ficam públicas no endereço do site: nada que o navegador execute (HTML, SVG…)
    if (!ACEITOS.test(tipo)) throw new Error(`Tipo de arquivo não aceito (${tipo || 'desconhecido'}). Use imagem, vídeo, áudio, PDF ou documento, com a extensão no nome.`);
    if (!extensao(nome)) nome += `.${Object.entries(MIMES).find(([, m]) => m === tipo)?.[0] ?? 'bin'}`;
    return new File([dados as BlobPart], nome, { type: tipo });
  };
  if (e.base64) {
    let bin: Uint8Array;
    try { bin = Uint8Array.from(atob(e.base64.replace(/^data:[^,]*,/, '').replace(/\s/g, '')), (c) => c.charCodeAt(0)); } catch { throw new Error('O base64 do arquivo é inválido.'); }
    return montar(bin, e.nome || 'arquivo', e.base64.match(/^data:([^;,]+)/)?.[1]);
  }
  if (!e.link) throw new Error('Informe o link ou o base64 do arquivo.');
  let u: URL;
  try { u = new URL(e.link, ctx.origem); } catch { throw new Error('Link do arquivo inválido.'); }
  // Mídia do próprio painel: lê direto, sem dar a volta pela internet
  const chave = u.host === ctx.url.host && u.pathname.match(/^\/midia\/([0-9a-f]{32})(\/|$)/)?.[1];
  if (chave) {
    const m = await env.MIDIA.getWithMetadata<{ mime: string; nome: string }>(chave, 'arrayBuffer');
    if (!m.value) throw new Error('Essa mídia não existe mais.');
    return montar(m.value, e.nome || m.metadata?.nome || 'arquivo', m.metadata?.mime);
  }
  if (!/^https?:$/.test(u.protocol)) throw new Error('Link do arquivo inválido.');
  const r = await fetch(u, { signal: AbortSignal.timeout(60_000), headers: { 'User-Agent': 'Mozilla/5.0 (painel da igreja)' } }).catch(() => null);
  if (!r?.ok) throw new Error(`Não consegui baixar o arquivo (${r?.status ?? 'sem resposta'}). Confira se o link está público.`);
  if (Number(r.headers.get('content-length') ?? 0) > LIMITE_MB * 1024 * 1024) throw new Error(`O arquivo passa de ${LIMITE_MB} MB.`);
  let nome = u.pathname.split('/').pop() || 'arquivo';
  try { nome = decodeURIComponent(nome); } catch { /* fica como veio */ }
  return montar(await r.arrayBuffer(), e.nome || nome, r.headers.get('content-type') ?? '');
}
/** Bytes -> base64 (imagens devolvidas ao assistente). */
export { bytesParaB64 } from '../admin/github';
