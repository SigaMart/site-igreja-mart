// Conversas do WhatsApp para a tela no estilo WhatsApp Web (/admin/whatsapp/).
//   GET  ?acao=conversas&busca=&offset=   lista de conversas
//   GET  ?acao=mensagens&jid=             mensagens da conversa + envios agendados para ela
//   GET  ?acao=midia&jid=&msg=            arquivo de uma mensagem (imagem, áudio…)
//   GET  ?acao=contatos                   grupos e contatos do celular (para escolher destinatários)
//   GET  ?acao=previa&url=                capa de um link (título, descrição, imagem), como o WhatsApp mostra
//   POST (form) jid, nome, texto, midia?, agendado_para?, token   envia agora ou agenda
//   POST (form) acao=apagar, jid, id      apaga para todos uma mensagem enviada por este número
//   POST (form) acao=editar, id, texto, agendado_para, midia?, remover_midia?   edita uma agendada sem sair da conversa
import type { APIRoute } from 'astro';
import { um, todos, executar, banco, brParaUtc } from '../../../lib/admin/db';
import { guardarMidia, apagarMidia, linkMidia } from '../../../lib/admin/midia';
import { urlPublica } from '../../../lib/admin/fila';
import { conversas, mensagens, midiaDaMensagem, contatosDoWhatsApp, grupos, enviar, tipoDaMidia, apagarParaTodos, type Canal } from '../../../lib/admin/whatsapp';
import { env } from 'cloudflare:workers';

export const prerender = false;
const json = (d: unknown, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { 'Content-Type': 'application/json' } });
const erro = (e: unknown, s = 502) => json({ erro: String(e instanceof Error ? e.message : e) }, s);
// Por enquanto há um canal só
const canalAtual = () => um<Canal>('SELECT * FROM canais ORDER BY id LIMIT 1');
/** Nos envios, contatos ficam só com o número; grupos com o JID completo. */
const destinoDoJid = (jid: string) => (jid.endsWith('@s.whatsapp.net') ? jid.split('@')[0] : jid);

/** Capa de um link (og:title, og:description, og:image), guardada 1 dia no KV. */
async function previaLink(link: string) {
  const chave = `previa-link:${link.slice(0, 400)}`;
  const salvo = await env.MIDIA.get(chave, 'json');
  if (salvo) return salvo;
  const r = await fetch(link, { headers: { 'User-Agent': 'WhatsApp/2.23 (link preview)', Accept: 'text/html' }, redirect: 'follow', signal: AbortSignal.timeout(8000) });
  const html = (await r.text()).slice(0, 300_000);
  const meta = (nome: string) => {
    const m = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${nome}["'][^>]*>`, 'i'))?.[0];
    return m?.match(/content=["']([^"']*)["']/i)?.[1]?.trim() || '';
  };
  const decodificar = (t: string) => t.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  const titulo = decodificar(meta('og:title') || html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.trim() || '');
  let imagem = meta('og:image') || meta('twitter:image');
  if (imagem) imagem = new URL(decodificar(imagem), r.url).href;
  const dados = { url: link, titulo, descricao: decodificar(meta('og:description') || meta('description')), imagem, site: new URL(r.url).hostname.replace(/^www\./, '') };
  await env.MIDIA.put(chave, JSON.stringify(dados), { expirationTtl: 86400 });
  return dados;
}

export const GET: APIRoute = async ({ url }) => {
  if (url.searchParams.get('acao') === 'previa') {
    const link = url.searchParams.get('url') ?? '';
    if (!/^https?:\/\//.test(link)) return json({ erro: 'Link inválido' }, 400);
    try { return json(await previaLink(link)); } catch { return json({ url: link, titulo: '', descricao: '', imagem: '', site: '' }); }
  }
  const c = await canalAtual();
  if (!c) return json({ erro: 'Nenhum número cadastrado. Cadastre em Configurações.' }, 404);
  const p = url.searchParams;
  try {
    switch (p.get('acao')) {
      case 'conversas':
        return json(await conversas(c, p.get('busca') ?? '', Number(p.get('offset')) || 0));
      case 'mensagens': {
        const jid = p.get('jid') ?? '';
        const [lista, agendadas] = await Promise.all([
          mensagens(c, jid).catch((e) => ({ erro: String(e instanceof Error ? e.message : e) })),
          todos<{ id: number; corpo: string; agendado_para: string; midia_tipo: string | null; midia_nome: string | null; midia_chave: string | null; midia_mime: string | null; total: number }>(
            `SELECT e.id, e.corpo, e.agendado_para, e.midia_tipo, e.midia_nome, e.midia_chave, e.midia_mime, e.total FROM envio_destinos d JOIN envios e ON e.id = d.envio_id
             WHERE d.destino IN (?, ?) AND d.status = 'pendente' AND e.status IN ('agendado', 'enviando') ORDER BY e.agendado_para`, jid, destinoDoJid(jid)),
        ]);
        return json({ mensagens: Array.isArray(lista) ? lista : [], erro: Array.isArray(lista) ? undefined : lista.erro, agendadas });
      }
      case 'midia':
        return await midiaDaMensagem(c, p.get('jid') ?? '', p.get('msg') ?? '');
      case 'contatos': {
        const [g, ct] = await Promise.all([grupos(c).catch(() => []), contatosDoWhatsApp(c).catch(() => [])]);
        return json({ grupos: g, contatos: ct });
      }
      default:
        return json({ erro: 'Ação desconhecida' }, 400);
    }
  } catch (e) {
    return erro(e);
  }
};

export const POST: APIRoute = async ({ request }) => {
  const c = await canalAtual();
  if (!c) return json({ erro: 'Nenhum número cadastrado.' }, 404);
  const f = await request.formData();
  const t = (k: string) => String(f.get(k) ?? '').trim();
  const jid = t('jid'), texto = t('texto');

  // Editar uma agendada dentro da conversa (vale para todos os destinatários daquele envio)
  if (t('acao') === 'editar') {
    const id = Number(t('id'));
    const atual = await um<{ status: string; enviados: number; erros: number; midia_chave: string | null }>('SELECT status, enviados, erros, midia_chave FROM envios WHERE id = ?', id);
    if (!atual) return json({ erro: 'Agendamento não encontrado.' }, 404);
    if (atual.status !== 'agendado' || atual.enviados || atual.erros) return json({ erro: 'Esta mensagem já começou a sair e não pode mais ser editada.' }, 409);
    if (!t('agendado_para')) return json({ erro: 'Escolha a data e a hora.' }, 400);
    const quando = brParaUtc(t('agendado_para'));
    if (Date.parse(quando) < Date.now() - 60_000) return json({ erro: 'Escolha uma data e hora no futuro.' }, 400);
    const arq = f.get('midia');
    const nova = arq instanceof File && arq.size > 0 ? await guardarMidia(arq) : null;
    const tirar = !!nova || t('remover_midia') === '1';
    if (!texto && !nova && (tirar || !atual.midia_chave)) {
      if (nova) await apagarMidia(nova.chave);
      return json({ erro: 'Escreva a mensagem ou anexe um arquivo.' }, 400);
    }
    const sets = ['corpo = ?', 'agendado_para = ?'];
    const vals: unknown[] = [texto, quando];
    if (tirar) {
      sets.push('midia_chave = ?', 'midia_tipo = ?', 'midia_nome = ?', 'midia_mime = ?');
      vals.push(nova?.chave ?? null, nova ? tipoDaMidia(nova.mime) : null, nova?.nome ?? null, nova?.mime ?? null);
    }
    // Só grava se ainda estiver agendado (a fila pode ter começado neste instante)
    const r = await executar(`UPDATE envios SET ${sets.join(', ')} WHERE id = ? AND status = 'agendado' AND enviados = 0`, ...vals, id);
    if (!r.meta.changes) {
      if (nova) await apagarMidia(nova.chave);
      return json({ erro: 'Esta mensagem acabou de começar a sair e não pode mais ser editada.' }, 409);
    }
    if (tirar) await apagarMidia(atual.midia_chave);
    return json({ ok: true, agendada: quando });
  }

  if (!jid) return json({ erro: 'Escolha a conversa.' }, 400);

  if (t('acao') === 'apagar') {
    if (!t('id')) return json({ erro: 'Mensagem não informada.' }, 400);
    try {
      await apagarParaTodos(c, jid, t('id'));
      return json({ ok: true });
    } catch (e) {
      return erro(`O WhatsApp não deixou apagar (${e instanceof Error ? e.message : e}). Só dá para apagar para todos até cerca de 2 dias e meio depois do envio.`);
    }
  }

  // O mesmo envio chegando de novo (clique duplo, conexão que repetiu o pedido): não manda duas vezes.
  // A marca fica 1 hora no KV de mídias, com prefixo próprio.
  const token = t('token').slice(0, 64);
  const marca = token ? `token-chat:${token}` : '';
  if (marca && (await env.MIDIA.get(marca))) return json({ ok: true, repetido: true });
  try {
    if (marca) await env.MIDIA.put(marca, '1', { expirationTtl: 3600 });
    const arq = f.get('midia');
    const m = arq instanceof File && arq.size > 0 ? await guardarMidia(arq) : null;
    if (!texto && !m) return json({ erro: 'Escreva a mensagem ou anexe um arquivo.' }, 400);
    const midia = m ? { tipo: tipoDaMidia(m.mime), url: linkMidia(await urlPublica(), m.chave, m.nome, m.mime), mime: m.mime, nome: m.nome } : null;

    // Agendada: vira um envio na fila, como os da aba Agendamentos
    if (t('agendado_para')) {
      const quando = brParaUtc(t('agendado_para'));
      if (Date.parse(quando) < Date.now() - 60_000) return json({ erro: 'Escolha uma data e hora no futuro.' }, 400);
      const db = await banco();
      const r = await db.prepare(
        `INSERT INTO envios (titulo, canal_id, corpo, midia_chave, midia_tipo, midia_nome, midia_mime, agendado_para, intervalo, total, token) VALUES (?,?,?,?,?,?,?,?,?,1,?)`,
      ).bind(`Conversa: ${t('nome') || jid}`.slice(0, 80), c.id, texto, m?.chave ?? null, midia?.tipo ?? null, m?.nome ?? null, m?.mime ?? null, quando, 8, token || null).run();
      await executar('INSERT INTO envio_destinos (envio_id, destino, nome) VALUES (?,?,?)', Number(r.meta.last_row_id), destinoDoJid(jid), t('nome') || jid);
      return json({ ok: true, agendada: quando });
    }

    await enviar(c, jid, texto, midia);
    return json({ ok: true });
  } catch (e) {
    // Não saiu: libera a marca para poder tentar de novo
    if (marca) await env.MIDIA.delete(marca).catch(() => {});
    return erro(e);
  }
};
