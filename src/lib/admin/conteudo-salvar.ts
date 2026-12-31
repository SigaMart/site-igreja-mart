// Gravação de devocionais e textos do blog no GitHub (editor do painel e MCP).
import { esconderTexto, guardarTexto, type TipoTexto } from '../ao-vivo';
import { ajustarMensagens } from './divulgacao';
import { guardarMidia } from './midia';
import { brParaUtc, fmtDataHora, utcParaBr } from './db';
import { apagar, gravar, ler, lerMarkdown, montarMarkdown, slugificar } from './github';
import { agendarPublicacao, cancelarPublicacao } from './publicacoes';
import type { TipoConteudo } from './conteudo';

/** Valor do front matter -> "AAAA-MM-DDTHH:MM" (Brasília). Data sem hora vale a partir das 06:20. */
const paraCampo = (v?: string) => !v ? '' : v.includes('T') ? utcParaBr(new Date(v).toISOString()) : `${v}T06:20`;

const chave = (t: TipoConteudo) => t.url.replaceAll('/', '') as TipoTexto;
/** Aviso depois de salvar, igual no painel e no MCP. */
export const avisoPublicado = (naHora: boolean) => naHora ? 'Já está no site. A página inicial e o Google atualizam em alguns minutos.' : 'O site atualiza em alguns minutos.';

export async function lerConteudo(tipo: TipoConteudo, id: string) {
  const arq = await ler(`${tipo.pasta}/${id}.md`);
  if (!arq) return null;
  const { dados, corpo } = lerMarkdown(arq.texto);
  dados.data = paraCampo(dados.data);
  return { dados, corpo };
}

/**
 * Cria (id vazio) ou altera um texto. `dados` segue os campos do tipo (conteudo.ts), com a data em horário de Brasília.
 * Data futura agenda a publicação. Devolve o endereço (slug), quando vai ao ar, se já aparece no site (naHora) e o que mudou nas mensagens do WhatsApp.
 */
export async function salvarConteudo(tipo: TipoConteudo, id: string, dados: Record<string, string>, corpo: string, imagem: File | null, slugPedido = '') {
  const slug = id || slugificar(slugPedido || dados.titulo || '');
  if (!slug) throw new Error('Preencha o título.');
  const faltando = tipo.campos.filter((c) => c.obrigatorio && !dados[c.k] && !(c.tipo === 'imagem' && imagem?.size)).map((c) => c.rotulo);
  if (faltando.length) throw new Error(`Preencha: ${faltando.join(', ')}.`);
  if (!corpo.trim()) throw new Error('Escreva o texto.');

  let capaNova: string | null = null;
  // Imagem nova (blog): vai para src/assets/fotos/blog/
  if (imagem?.size) {
    if (imagem.size > 8 * 1024 * 1024) throw new Error('A imagem passa de 8 MB.');
    const ext = (imagem.name.split('.').pop() ?? 'jpg').toLowerCase().replace('jpeg', 'jpg');
    if (!['jpg', 'png', 'webp'].includes(ext)) throw new Error('Use uma imagem JPG, PNG ou WebP.');
    await gravar(`src/assets/fotos/blog/${slug}.${ext}`, new Uint8Array(await imagem.arrayBuffer()), `Painel: imagem do ${tipo.singular} ${slug}`);
    dados.imagem = `../../assets/fotos/blog/${slug}.${ext}`;
    // Cópia para mostrar já, enquanto a versão otimizada não fica pronta
    capaNova = await guardarMidia(new File([imagem], imagem.name, { type: `image/${ext === 'jpg' ? 'jpeg' : ext}` })).then((m) => m.chave, () => null);
  }

  // Data e hora com fuso de Brasília
  const quandoUtc = brParaUtc(dados.data);
  const salvar: Record<string, string> = { ...dados, data: `${dados.data}:00-03:00` };
  const md = montarMarkdown(Object.fromEntries(tipo.campos.map((c) => [c.k, c.tipo === 'check' ? (salvar[c.k] ? true : undefined) : salvar[c.k]])), corpo);
  await gravar(`${tipo.pasta}/${slug}.md`, md, `Painel: ${id ? 'atualiza' : 'novo'} ${tipo.singular} ${slug}`);
  const naHora = await guardarTexto(chave(tipo), slug, md, capaNova).then(() => true, (e) => { console.error('publicar na hora', e); return false; });

  // Publicação futura: o agendador gera o site de novo na hora marcada
  const futuro = new Date(quandoUtc).getTime() > Date.now() && !dados.rascunho;
  if (futuro) await agendarPublicacao(`${tipo.url}${slug}/`, quandoUtc);
  else await cancelarPublicacao(`${tipo.url}${slug}/`);
  const mensagens = await ajustarMensagens(`${chave(tipo)}/${slug}`, dados.rascunho ? null : quandoUtc);
  return { slug, quandoUtc, futuro, naHora, mensagens };
}

export async function excluirConteudo(tipo: TipoConteudo, id: string) {
  await apagar(`${tipo.pasta}/${id}.md`, `Painel: remove ${tipo.singular} ${id}`);
  await esconderTexto(chave(tipo), id).catch((e) => console.error('excluir na hora', e));
  await cancelarPublicacao(`${tipo.url}${id}/`);
  return ajustarMensagens(`${chave(tipo)}/${id}`, null);
}

export type Publicacao = 'agora' | 'agendar' | 'rascunho';
/** Aplica a escolha "publicar agora / agendar / rascunho" aos dados. Quem já está no site mantém a data ao salvar com "agora". */
export function aplicarPublicacao(dados: Record<string, string>, modo: Publicacao, data: string, jaNoSite: boolean) {
  const agora = utcParaBr(new Date().toISOString());
  if (modo === 'agendar') {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(data)) throw new Error('Escolha o dia e a hora da publicação.');
    if (data.slice(0, 16) <= agora) throw new Error('Esse horário já passou. Escolha um horário futuro ou publique agora.');
    dados.data = data.slice(0, 16);
  } else if (modo === 'agora' && !(jaNoSite && dados.data && dados.data <= agora)) dados.data = agora;
  dados.data ||= agora;
  dados.rascunho = modo === 'rascunho' ? 'true' : '';
}
/** Muda só a publicação de um texto que já existe (cards do painel e MCP). */
export async function mudarPublicacao(tipo: TipoConteudo, id: string, modo: Publicacao, data = '') {
  const c = await lerConteudo(tipo, id);
  if (!c) throw new Error('Texto não encontrado.');
  const jaNoSite = c.dados.rascunho !== 'true' && Date.parse(brParaUtc(c.dados.data)) <= Date.now();
  aplicarPublicacao(c.dados, modo, data, jaNoSite);
  return { ...(await salvarConteudo(tipo, id, c.dados, c.corpo, null)), rascunho: modo === 'rascunho' };
}
/** Frase com o resultado, igual no painel e no MCP. */
export const avisoSalvo = (r: { quandoUtc: string; futuro: boolean; naHora: boolean; mensagens: string }, rascunho: boolean) =>
  (rascunho ? 'Rascunho salvo. Ele não aparece no site.' : r.futuro ? `Agendado! Aparece no site em ${fmtDataHora(r.quandoUtc)}.` : `Salvo! ${avisoPublicado(r.naHora)}`) + r.mensagens;
