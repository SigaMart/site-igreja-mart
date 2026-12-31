// Publicação na hora: ao salvar no painel, o texto vai para o GitHub (cópia definitiva, que gera o site de novo em
// alguns minutos) e para a tabela `textos`. Enquanto o site gerado não tem a última versão, as páginas do blog e dos
// devocionais são montadas daqui. Depois a linha é apagada e volta a valer a página pronta, mais leve.
import { env } from 'cloudflare:workers';
import { executar, todos, um } from './admin/db';
import { lerMarkdown } from './admin/github';
import { apagarMidia, lerAsset } from './admin/midia';
import { codigoGit } from './codigo-git';
import { momentoPublicacao } from './publicado';
import { formatarReferencia, interpretarReferencia, urlCapitulo } from './referencia';
import { minutosDeLeitura, type Capa, type CartaoTexto } from './textos';

export type TipoTexto = 'blog' | 'devocionais';
export type Linha = { tipo: TipoTexto; id: string; md: string; sha: string; capa: string | null; excluido: number; salvo_em: string };
export type DoSite = Omit<CartaoTexto, 'data'> & { data: string; rascunho: boolean; publicaEm: string; agendado: boolean; sha?: string };
type Site = { geradoEm: string } & Partial<Record<TipoTexto, DoSite[]>>;

export const lerSite = (url: URL) => lerAsset<Site>(url, '/dados/conteudo.json');
const imagemDe = (md: string) => lerMarkdown(md).dados.imagem ?? '';

/** Guarda a última versão. `capaNova`: chave da mídia, quando a pessoa enviou uma foto que ainda não está no site gerado. */
export async function guardarTexto(tipo: TipoTexto, id: string, md: string, capaNova: string | null) {
  const antes = await um<Linha>('SELECT * FROM textos WHERE tipo = ? AND id = ?', tipo, id);
  const capa = capaNova ?? (antes && !antes.excluido && imagemDe(antes.md) === imagemDe(md) ? antes.capa : null);
  await executar(`INSERT INTO textos (tipo, id, md, sha, capa, excluido, salvo_em) VALUES (?, ?, ?, ?, ?, 0, ?)
    ON CONFLICT(tipo, id) DO UPDATE SET md = excluded.md, sha = excluded.sha, capa = excluded.capa, excluido = 0, salvo_em = excluded.salvo_em`,
    tipo, id, md, await codigoGit(md), capa, new Date().toISOString());
  if (antes?.capa && antes.capa !== capa) await apagarMidia(antes.capa);
}
export async function esconderTexto(tipo: TipoTexto, id: string) {
  await executar(`INSERT INTO textos (tipo, id, md, sha, excluido, salvo_em) VALUES (?, ?, '', '', 1, ?)
    ON CONFLICT(tipo, id) DO UPDATE SET md = '', sha = '', excluido = 1, salvo_em = excluded.salvo_em`, tipo, id, new Date().toISOString());
}

/** A linha ainda vale, ou o site gerado já está em dia? */
function vale(l: Linha, site: Site) {
  const p = site[l.tipo]?.find((x) => x.id === l.id);
  const salvo = Date.parse(l.salvo_em);
  // Excluído: espera um pouco, porque uma geração que já estava em andamento ainda pode trazer o texto de volta
  if (l.excluido && !p) return Date.now() < salvo + 30 * 60_000;
  if (!l.excluido && p?.sha === l.sha) return p.agendado; // em dia; se agendado, segura até o site gerado mostrar
  // Site gerado bem depois de salvar e ainda diferente: alguém mudou o arquivo direto no GitHub, e vale o de lá
  return Date.parse(site.geradoEm) < salvo + 15 * 60_000;
}
/** Textos salvos que o site gerado ainda não mostra. */
export async function linhasAtivas(tipo: TipoTexto, url: URL) {
  // Direto no banco, sem conferir as tabelas antes: roda em toda visita ao blog e precisa ser rápido (o agendador já as cria)
  const linhas = (await env.DB.prepare('SELECT * FROM textos WHERE tipo = ?').bind(tipo).all<Linha>()).results;
  if (!linhas.length) return [];
  const site = await lerSite(url);
  return linhas.filter((l) => vale(l, site));
}
export function noAr(l: Linha) {
  if (l.excluido) return false;
  const { dados } = lerMarkdown(l.md);
  return dados.rascunho !== 'true' && momentoPublicacao(new Date(dados.data)) <= Date.now();
}

function montar(l: Linha, url: URL) {
  const { dados, corpo } = lerMarkdown(l.md);
  return montarTexto(l.tipo, l.id, dados, corpo, url, l);
}
/** Prepara um texto para mostrar. `linha`: a versão salva pelo painel, que pode ter uma capa ainda fora do site gerado. */
export async function montarTexto(tipo: TipoTexto, id: string, dados: Record<string, string>, corpo: string, url: URL, linha?: Linha | null) {
  linha ??= await um<Linha>('SELECT * FROM textos WHERE tipo = ? AND id = ? AND excluido = 0', tipo, id);
  let capa: Capa | null = null;
  if (linha?.capa && imagemDe(linha.md) === (dados.imagem ?? '')) capa = { src: `/midia/${linha.capa}/` };
  else if (dados.imagem) {
    const nome = dados.imagem.replace('../../assets/fotos/', '');
    const f = (await lerAsset<{ nome: string; foto: string }[]>(url, '/dados/fotos.json').catch(() => [])).find((x) => x.nome === nome);
    if (f) capa = { src: f.foto };
  }
  const cartao: CartaoTexto = {
    id, titulo: dados.titulo ?? '', descricao: dados.descricao ?? '', data: new Date(dados.data),
    autor: dados.autor || (tipo === 'blog' ? 'Igreja MART' : 'Equipe de Devocionais MART'),
    minutos: minutosDeLeitura(corpo), categoria: dados.categoria ?? '', versiculo: dados.versiculo ?? '', capa, imagemAlt: dados.imagemAlt ?? '',
  };
  return { cartao, dados, corpo };
}
export async function textoAoVivo(tipo: TipoTexto, id: string, url: URL) {
  const l = await um<Linha>('SELECT * FROM textos WHERE tipo = ? AND id = ?', tipo, id);
  return l && noAr(l) ? montar(l, url) : null;
}
/** Título, resumo e capa de um texto, mesmo que ainda esteja agendado ou em rascunho. */
export async function cartaoDoTexto(tipo: TipoTexto, id: string, url: URL): Promise<Pick<CartaoTexto, 'titulo' | 'descricao' | 'capa'> | null> {
  const l = (await linhasAtivas(tipo, url)).find((x) => x.id === id);
  if (l) return l.excluido ? null : (await montar(l, url)).cartao;
  return (await lerSite(url))[tipo]?.find((x) => x.id === id) ?? null;
}
/** O que está no site agora: o site gerado com as mudanças salvas por cima, do mais novo para o mais antigo. */
export async function listaAoVivo(tipo: TipoTexto, url: URL): Promise<CartaoTexto[]> {
  const linhas = await linhasAtivas(tipo, url), trocados = new Set(linhas.map((l) => l.id));
  const prontos = ((await lerSite(url))[tipo] ?? []).filter((p) => !trocados.has(p.id) && !p.rascunho && Date.parse(p.publicaEm) <= Date.now())
    .map((p): CartaoTexto => ({ ...p, data: new Date(p.data) }));
  const novos = await Promise.all(linhas.filter(noAr).map(async (l) => (await montar(l, url)).cartao));
  return [...prontos, ...novos].sort((a, b) => +b.data - +a.data);
}
export async function passagemDoSite(ref: string, url: URL) {
  const r = interpretarReferencia(ref);
  if (!r) throw new Error(`Referência inválida: ${ref}`);
  const versos = (await lerAsset<{ capitulos: string[][] }>(url, `/dados/biblia/${r.livro.slug}.json`)).capitulos[r.cap - 1] ?? [];
  return {
    referencia: formatarReferencia(r), url: urlCapitulo(r.livro.slug, r.cap) + (r.vIni ? `#v${r.vIni}` : ''),
    texto: versos.slice((r.vIni ?? 1) - 1, r.vFim ?? r.vIni ?? versos.length).join(' '),
  };
}

/** Páginas de blog e devocionais: a pronta, ou a montada na hora se houver mudança recente. Qualquer falha cai na pronta. */
export async function atenderTextos(request: Request, url: URL, tipo: TipoTexto, id: string, montarPagina: (r: Request) => Promise<Response>): Promise<Response> {
  const pronta = () => env.ASSETS.fetch(request);
  if (request.method !== 'GET' && request.method !== 'HEAD') return pronta();
  try {
    const linhas = await linhasAtivas(tipo, url), l = id ? linhas.find((x) => x.id === id) : undefined;
    if (id ? !l : !linhas.length) return pronta();
    if (l && !noAr(l)) return env.ASSETS.fetch(new Request(new URL('/nao-encontrado/', url), { method: request.method }));
    if (!url.pathname.endsWith('/')) return Response.redirect(`${url.origin}${url.pathname}/${url.search}`, 301);
    const r = await montarPagina(new Request(new URL(`/ao-vivo/${tipo}/${id ? `${id}/` : ''}`, url), { method: request.method, headers: request.headers }));
    if (!r.ok) throw new Error(`status ${r.status}`);
    const saida = new Response(r.body, r);
    saida.headers.set('Cache-Control', 'public, max-age=0, must-revalidate');
    return saida;
  } catch (e) {
    console.error('texto na hora', url.pathname, e);
    return pronta();
  }
}

/** Agendador: apaga as linhas que o site gerado já mostra. */
export async function limparTextos() {
  const linhas = await todos<Linha>('SELECT * FROM textos');
  if (!linhas.length) return;
  const site = await lerSite(new URL('https://site/'));
  for (const l of linhas.filter((x) => !vale(x, site))) {
    await executar('DELETE FROM textos WHERE tipo = ? AND id = ? AND salvo_em = ?', l.tipo, l.id, l.salvo_em);
    await apagarMidia(l.capa);
  }
}
