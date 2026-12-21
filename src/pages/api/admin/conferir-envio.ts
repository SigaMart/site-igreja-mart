// Conferência antes de salvar um envio de WhatsApp (tela de revisão do Compositor).
// Recebe os mesmos campos do formulário (sem o arquivo; o nome dele vem em midia_nome) e responde
// quantos destinatários vão receber e se já existe um envio parecido (para não duplicar).
import type { APIRoute } from 'astro';
import { brParaUtc } from '../../../lib/admin/db';
import { lerDestinos, parecidos, ESPERA_AGORA_MS } from '../../../lib/admin/envios';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  const f = await request.formData();
  const t = (k: string) => String(f.get(k) ?? '').trim();
  const destinos = await lerDestinos(f);
  let quando = new Date(Date.now() + ESPERA_AGORA_MS).toISOString();
  if (t('quando') === 'agendar' && t('data')) quando = brParaUtc(`${t('data')}T${t('hora') || '09:00'}`);
  const lista = await parecidos({
    canalId: Number(t('canal_id')), corpo: t('corpo'), midiaNome: t('midia_nome') || null,
    destinos: [...destinos.keys()], quando, ignorar: Number(t('envio_id')) || 0,
  });
  return Response.json({ total: destinos.size, parecidos: lista });
};
