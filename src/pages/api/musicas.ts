// Músicas liberadas no painel para os vídeos de Stories (cache de 1 minuto).
import type { APIRoute } from 'astro';
import { todos } from '../../lib/admin/db';

export const prerender = false;

export const GET: APIRoute = async ({ request }) => {
  const cache = (globalThis as unknown as { caches?: { default: Cache } }).caches?.default;
  const chave = new Request(new URL('/api/musicas/', request.url).href);
  const salvo = await cache?.match(chave);
  if (salvo) return salvo;

  const linhas = await todos<{ id: number; titulo: string; artista: string | null; chave: string; inicio: number; fim: number }>(
    'SELECT id, titulo, artista, chave, inicio, fim FROM musicas WHERE ativo = 1 ORDER BY ordem, id');
  const musicas = linhas.map((m) => ({ id: m.id, titulo: m.titulo, artista: m.artista ?? '', url: `/midia/${m.chave}/`, inicio: m.inicio || 0, fim: m.fim || 0 }));
  const resp = Response.json(musicas, { headers: { 'Cache-Control': 'public, max-age=60' } });
  await cache?.put(chave, resp.clone());
  return resp;
};
