// Inscrição nas notificações push do site.
//   GET            chave pública VAPID (para o navegador se inscrever)
//   POST   {json}  grava a inscrição (PushSubscription.toJSON())
//   DELETE {json}  remove a inscrição ({ endpoint })
import type { APIRoute } from 'astro';
import { chavesVapid, gravarInscricao, removerInscricao } from '../../lib/admin/push';

export const prerender = false;
const json = (d: unknown, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

export const GET: APIRoute = async () => json({ chave: (await chavesVapid()).publica });

export const POST: APIRoute = async ({ request }) => {
  try {
    await gravarInscricao(await request.json(), request.headers.get('user-agent') ?? '');
    return json({ ok: true });
  } catch (e) {
    return json({ erro: (e as Error).message }, 400);
  }
};

export const DELETE: APIRoute = async ({ request }) => {
  const { endpoint } = await request.json().catch(() => ({}));
  if (endpoint) await removerInscricao(String(endpoint));
  return json({ ok: true });
};
