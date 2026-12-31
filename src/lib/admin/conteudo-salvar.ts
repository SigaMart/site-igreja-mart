// Gravação de devocionais e textos do blog no GitHub (editor do painel e MCP).
import { esconderTexto, guardarTexto, type TipoTexto } from '../ao-vivo';
import { guardarMidia } from './midia';
import { brParaUtc, utcParaBr } from './db';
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
 * Data futura agenda a publicação. Devolve o endereço (slug), quando vai ao ar e se já aparece no site (naHora).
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
  return { slug, quandoUtc, futuro, naHora };
}

export async function excluirConteudo(tipo: TipoConteudo, id: string) {
  await apagar(`${tipo.pasta}/${id}.md`, `Painel: remove ${tipo.singular} ${id}`);
  await esconderTexto(chave(tipo), id).catch((e) => console.error('excluir na hora', e));
  await cancelarPublicacao(`${tipo.url}${id}/`);
}
