// Foto de perfil de um membro. Fica no banco e só abre com login no painel (o middleware protege /api/admin).
// ?id=1 mostra a foto atual; &nova=1, a que espera aprovação.
import type { APIRoute } from 'astro';
import { um } from '../../../lib/admin/db';

export const prerender = false;

export const GET: APIRoute = async ({ url }) => {
  const r = await um<{ foto: string; nova: string | null }>('SELECT foto, nova FROM membros_fotos WHERE membro_id = ?', Number(url.searchParams.get('id')) || 0);
  const base64 = url.searchParams.has('nova') ? r?.nova : r?.foto;
  if (!base64) return new Response('Não encontrada', { status: 404 });
  return new Response(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)), { headers: { 'Content-Type': 'image/jpeg', 'X-Content-Type-Options': 'nosniff' } });
};
