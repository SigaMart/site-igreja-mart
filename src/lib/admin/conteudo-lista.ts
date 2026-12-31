// Lista de devocionais ou textos do blog, com o título e a situação de agora (painel e MCP).
import { linhasAtivas, type TipoTexto } from '../ao-vivo';
import { todos } from './db';
import { ler, lerMarkdown, listar } from './github';
import { lerAsset } from './midia';
import { TIPOS } from './conteudo';
import { mensagensDe } from './divulgacao';
import { momentoPublicacao } from '../publicado';
import type { Capa } from '../textos';

export type Situacao = 'no site' | 'publicando' | 'agendado' | 'rascunho';
/** `quando`: dia e hora em que aparece no site (UTC). */
export type TextoDaLista = {
  id: string; titulo: string; quando: string; situacao: Situacao;
  /** Categoria (blog) ou versículo (devocional) */
  detalhe: string; descricao: string; capa: Capa | null;
  /** Mensagens de WhatsApp ainda por sair: quantas e quando sai a próxima (UTC) */
  mensagens: number; proximaMensagem: string;
};
type DoBuild = { id: string; titulo: string; data: string; rascunho: boolean; agendado?: boolean; sha?: string; categoria?: string; versiculo?: string; descricao?: string; capa?: Capa | null };

export async function listarConteudo(chave: string, url: URL): Promise<{ textos: TextoDaLista[]; erro: string }> {
  const tipo = TIPOS[chave], agora = Date.now();
  const doBuild = await lerAsset<Record<string, DoBuild[]>>(url, '/dados/conteudo.json').then((d) => d[chave] ?? [], () => [] as DoBuild[]);
  const porId = new Map(doBuild.map((p) => [p.id, p]));
  let arquivos: { id: string; sha?: string }[], erro = '';
  try { arquivos = (await listar(tipo.pasta)).filter((a) => a.name.endsWith('.md')).map((a) => ({ id: a.name.slice(0, -3), sha: a.sha })); }
  catch (e) { erro = e instanceof Error ? e.message : String(e); arquivos = doBuild.map((p) => ({ id: p.id, sha: p.sha })); }
  const agenda = new Map((await todos<{ caminho: string; quando: string }>('SELECT caminho, quando FROM publicacoes WHERE feito = 0')).map((p) => [p.caminho, p.quando]));

  // Novo ou alterado depois da última publicação do site: lê direto do arquivo (até 15, para a página abrir rápido)
  const mudou = (a: { id: string; sha?: string }) => { const p = porId.get(a.id); return !p || (!!p.sha && p.sha !== a.sha); };
  // Salvo pelo painel: já aparece no site e o texto está no banco
  const linhas = (await linhasAtivas(chave as TipoTexto, url).catch(() => [])).filter((l) => !l.excluido);
  const salvos = new Map(linhas.map((l) => [l.id, lerMarkdown(l.md).dados])), capas = new Map(linhas.filter((l) => l.capa).map((l) => [l.id, l.capa]));
  const mudados = arquivos.filter((a) => mudou(a) && !salvos.has(a.id));
  const frescos = new Map(await Promise.all(mudados.slice(0, 15).map(async ({ id }) =>
    [id, await ler(`${tipo.pasta}/${id}.md`).then((x) => x && lerMarkdown(x.texto).dados, () => null)] as const)));

  // Capa de quem ainda não está no site gerado: foto enviada agora ou uma das fotos do site
  const fotos = [...salvos.values(), ...frescos.values()].some((d) => d?.imagem) ? await lerAsset<{ nome: string; foto: string }[]>(url, '/dados/fotos.json').catch(() => []) : [];
  const capaDe = (id: string, imagem?: string): Capa | null => {
    if (capas.has(id)) return { src: `/midia/${capas.get(id)}/` };
    const f = imagem && fotos.find((x) => `../../assets/fotos/${x.nome}` === imagem);
    return f ? { src: f.foto } : null;
  };
  const porSair = (await mensagensDe(chave)).filter((m) => m.status === 'agendado' || m.status === 'editando' || m.status === 'enviando');

  const textos = arquivos.map((a): TextoDaLista => {
    const p = porId.get(a.id), novo = salvos.get(a.id) ?? frescos.get(a.id), data = new Date(novo?.data ?? p?.data ?? '');
    const marcado = agenda.get(`${tipo.url}${a.id}/`), quando = marcado ?? (isNaN(+data) ? '' : new Date(momentoPublicacao(data)).toISOString());
    const rascunho = novo ? novo.rascunho === 'true' : !!p?.rascunho;
    const msgs = porSair.filter((m) => m.conteudo === `${chave}/${a.id}`);
    return {
      id: a.id, titulo: novo?.titulo || p?.titulo || a.id, quando,
      detalhe: (novo ? novo.categoria || novo.versiculo : p?.categoria || p?.versiculo) ?? '', descricao: (novo ?? p)?.descricao ?? '',
      capa: novo ? capaDe(a.id, novo.imagem) ?? p?.capa ?? null : p?.capa ?? null, mensagens: msgs.length, proximaMensagem: msgs[0]?.agendado_para ?? '',
      situacao: rascunho ? 'rascunho' : quando && Date.parse(quando) > agora ? 'agendado' : !salvos.has(a.id) && (mudou(a) || p?.agendado) ? 'publicando' : 'no site',
    };
  });
  return { textos: textos.sort((a, b) => (b.quando || '9999').localeCompare(a.quando || '9999')), erro };
}
