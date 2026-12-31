// Sugestões de pessoas para ligar como família ou amigo. Só responde a partir de 3 letras.
import type { APIRoute } from 'astro';
import { filtrarMembros, nomeCompleto } from '../../../lib/admin/membros';
import { fmtTelefone, idade } from '../../../lib/membros';

export const prerender = false;

export const GET: APIRoute = async ({ url }) => {
  const q = (url.searchParams.get('q') ?? '').trim(), fora = Number(url.searchParams.get('fora'));
  if (q.length < 3) return Response.json([]);
  const achados = (await filtrarMembros(new URLSearchParams({ q }), 9)).filter((m) => m.id !== fora).slice(0, 8);
  return Response.json(achados.map((m) => {
    const anos = idade(m.nascimento);
    return { id: m.id, nome: nomeCompleto(m), foto: !!m.tem_foto, detalhe: [anos !== null && `${anos} ${anos === 1 ? 'ano' : 'anos'}`, fmtTelefone(m.telefone)].filter(Boolean).join(' · ') };
  }));
};
