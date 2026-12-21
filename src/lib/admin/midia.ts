// Mídias enviadas pelo painel (fotos dos stories, imagens/vídeos/áudios do WhatsApp), guardadas no KV.
// Ficam públicas em /midia/<chave>/ com um nome impossível de adivinhar.
import { env } from 'cloudflare:workers';

export const LIMITE_MB = 20;

export async function guardarMidia(arquivo: File) {
  if (arquivo.size > LIMITE_MB * 1024 * 1024) throw new Error(`O arquivo passa de ${LIMITE_MB} MB.`);
  const chave = crypto.randomUUID().replace(/-/g, '');
  const mime = arquivo.type || 'application/octet-stream';
  await env.MIDIA.put(chave, await arquivo.arrayBuffer(), { metadata: { mime, nome: arquivo.name } });
  return { chave, mime, nome: arquivo.name };
}

/** Baixa um arquivo de áudio a partir de um link direto (MP3/M4A), do Google Drive ou do Dropbox. */
export async function baixarAudio(link: string): Promise<File> {
  let url: URL;
  try { url = new URL(link.trim()); } catch { throw new Error('Link inválido.'); }
  if (!/^https?:$/.test(url.protocol)) throw new Error('Link inválido.');
  if (/(^|\.)(youtube\.com|youtu\.be|spotify\.com|deezer\.com|music\.apple\.com)$/i.test(url.hostname)) {
    throw new Error('Links do YouTube, Spotify e outros serviços de streaming não podem ser baixados. Use o arquivo MP3/M4A ou um link do Google Drive/Dropbox.');
  }
  // Google Drive: link de compartilhar → link de download
  const drive = url.hostname.endsWith('drive.google.com') && (url.pathname.match(/\/file\/d\/([^/]+)/)?.[1] ?? url.searchParams.get('id'));
  if (drive) url = new URL(`https://drive.usercontent.google.com/download?id=${drive}&export=download&confirm=t`);
  if (url.hostname.endsWith('dropbox.com')) url.searchParams.set('dl', '1');

  const r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(60_000), headers: { 'User-Agent': 'Mozilla/5.0 (painel da igreja)' } }).catch(() => null);
  if (!r || !r.ok) throw new Error(`Não consegui baixar o link (${r?.status ?? 'sem resposta'}). Confira se ele está público.`);
  const tamanho = Number(r.headers.get('content-length') || 0);
  if (tamanho > LIMITE_MB * 1024 * 1024) throw new Error(`O arquivo do link passa de ${LIMITE_MB} MB.`);
  const dados = await r.arrayBuffer();
  if (dados.byteLength > LIMITE_MB * 1024 * 1024) throw new Error(`O arquivo do link passa de ${LIMITE_MB} MB.`);

  const disp = r.headers.get('content-disposition') ?? '';
  const nomeCab = decodeURIComponent(disp.match(/filename\*=UTF-8''([^;]+)/i)?.[1] ?? disp.match(/filename="?([^";]+)"?/i)?.[1] ?? '');
  const nome = nomeCab || decodeURIComponent(url.pathname.split('/').pop() || '') || 'musica.mp3';
  let tipo = (r.headers.get('content-type') ?? '').split(';')[0].trim();
  if (!tipo.startsWith('audio/')) {
    const ext = nome.split('.').pop()?.toLowerCase();
    const porExt: Record<string, string> = { mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg' };
    if (ext && porExt[ext]) tipo = porExt[ext];
    else throw new Error('O link não é de um arquivo de áudio (MP3 ou M4A). Se for do Google Drive, deixe o arquivo como "Qualquer pessoa com o link".');
  }
  return new File([dados], nome, { type: tipo });
}

export async function apagarMidia(chave: string | null | undefined) {
  if (chave) await env.MIDIA.delete(chave);
}

/** Lê um arquivo gerado no build (ex.: /dados/fotos.json). Em produção vem dos assets; no computador, do servidor de dev. */
export async function lerAsset<T>(base: URL, caminho: string): Promise<T> {
  const url = new URL(caminho, base);
  let r = await env.ASSETS.fetch(url).catch(() => null);
  if ((!r || !r.ok) && import.meta.env.DEV) r = await fetch(url);
  if (!r || !r.ok) throw new Error(`Não encontrei ${caminho} (status ${r?.status}).`);
  return r.json() as Promise<T>;
}

const EXTENSOES: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/heic': 'heic',
  'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/3gpp': '3gp', 'video/webm': 'webm',
  'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/ogg': 'ogg', 'audio/aac': 'aac', 'audio/wav': 'wav', 'audio/webm': 'webm',
  'application/pdf': 'pdf',
};
/**
 * Link público de uma mídia com nome de arquivo e extensão (ex.: .../midia/<chave>/IMG_5393-2.jpg).
 * Os provedores de WhatsApp (GoWA) usam a extensão do link para saber o tipo do arquivo.
 */
export function linkMidia(base: string, chave: string, nome: string | null, mime: string | null) {
  const limpo = (nome || 'arquivo').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w.-]+/g, '-').replace(/^[-.]+|-+$/g, '') || 'arquivo';
  const temExt = /\.[a-z0-9]{2,5}$/i.test(limpo);
  const ext = EXTENSOES[(mime || '').toLowerCase()];
  const arquivo = temExt ? limpo : `${limpo}.${ext ?? 'bin'}`;
  return `${base.replace(/\/+$/, '')}/midia/${chave}/${encodeURIComponent(arquivo)}`;
}
