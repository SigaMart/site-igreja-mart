// Bíblia narrada: serve o áudio (.mp3) e o tempo de cada palavra (.json) de cada capítulo,
// guardados no R2 (binding AUDIO). Gerados por scripts/colab/gerar_audio.py e enviados
// por scripts/enviar-audio.mjs. Suporta "Range" (o iPhone exige para tocar e avançar o áudio).
import type { APIContext } from 'astro';
import { env } from 'cloudflare:workers';

const TIPOS: Record<string, string> = { mp3: 'audio/mpeg', json: 'application/json; charset=utf-8' };

export const servirAudio = async ({ params, request }: APIContext, ext: 'mp3' | 'json') => {
  const { livro = '', cap = '' } = params;
  const m = /^\d{1,3}$/.test(cap) ? [cap, cap, ext] : null;
  const bucket = (env as unknown as { AUDIO?: R2Bucket }).AUDIO;
  if (!bucket || !m || !/^[a-z0-9-]+$/.test(livro)) return new Response('Não encontrado', { status: 404 });

  const chave = `biblia/${livro}/${m[1]}.${m[2]}`;
  const obj = await bucket.get(chave, { range: request.headers, onlyIf: request.headers });
  if (!obj) return new Response('Não encontrado', { status: 404 });

  const h = new Headers({
    'Content-Type': TIPOS[m[2]],
    'Cache-Control': 'public, max-age=604800',
    'Accept-Ranges': 'bytes',
    ETag: obj.httpEtag,
  });
  if (!('body' in obj)) return new Response(null, { status: 304, headers: h });

  const r = obj.range as { offset?: number; length?: number; suffix?: number } | undefined;
  if (request.headers.has('range') && r) {
    const inicio = r.suffix !== undefined ? obj.size - r.suffix : (r.offset ?? 0);
    const tam = r.suffix !== undefined ? r.suffix : (r.length ?? obj.size - inicio);
    h.set('Content-Range', `bytes ${inicio}-${inicio + tam - 1}/${obj.size}`);
    h.set('Content-Length', String(tam));
    return new Response(obj.body, { status: 206, headers: h });
  }
  h.set('Content-Length', String(obj.size));
  return new Response(obj.body, { headers: h });
};
