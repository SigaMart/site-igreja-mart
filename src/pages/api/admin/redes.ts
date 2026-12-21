// Atualização das redes sociais pelo painel (um perfil por chamada) e consulta do saldo de créditos.
import type { APIRoute } from 'astro';
import { atualizarPerfil, consultarSaldo } from '../../../lib/admin/redes';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  try {
    const { acao, perfil } = (await request.json()) as { acao: string; perfil?: number };
    if (acao === 'saldo') return Response.json({ saldo: await consultarSaldo() });
    if (acao === 'atualizar' || acao === 'antigas') {
      return Response.json({ ok: true, continua: await atualizarPerfil(Number(perfil), acao === 'antigas') });
    }
    return Response.json({ erro: 'Ação desconhecida.' }, { status: 400 });
  } catch (e) {
    return Response.json({ erro: String(e instanceof Error ? e.message : e).slice(0, 200) });
  }
};
