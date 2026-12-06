// Link curto: /l/codigo/ redireciona para o destino e registra o clique em segundo plano.
import type { APIRoute } from 'astro';
import { um } from '../../lib/admin/db';
import { registrarClique, type Link } from '../../lib/admin/links';

export const prerender = false;

export const GET: APIRoute = async ({ params, request, url, clientAddress, locals, redirect }) => {
  const codigo = String(params.codigo ?? '').toLowerCase();
  const link = await um<Pick<Link, 'id' | 'destino'>>('SELECT id, destino FROM links WHERE codigo = ? AND ativo = 1', codigo);
  if (!link) return redirect('/links/', 302);

  const gravar = registrarClique(link, request, clientAddress).catch((e) => console.error('clique', e));
  const ctx = (locals as { cfContext?: ExecutionContext }).cfContext;
  if (ctx) ctx.waitUntil(gravar);
  else await gravar;

  const destino = new URL(link.destino, url.origin).href;
  return new Response(null, {
    status: 302,
    headers: { Location: destino, 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'no-referrer-when-downgrade' },
  });
};
