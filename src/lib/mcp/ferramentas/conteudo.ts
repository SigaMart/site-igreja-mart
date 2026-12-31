// Devocionais, blog, assistente de IA e Bíblia.
import { z } from 'astro/zod';
import { fmtDataHora, utcParaBr } from '../../admin/db';
import { corrigirVersiculos, lerCorrecoes, textoOriginal, type LivroPublicado } from '../../admin/biblia-correcoes';
import { TIPOS } from '../../admin/conteudo';
import { listarConteudo } from '../../admin/conteudo-lista';
import { avisoPublicado, avisoSalvo, excluirConteudo, lerConteudo, mudarPublicacao, salvarConteudo } from '../../admin/conteudo-salvar';
import { mensagensDe } from '../../admin/divulgacao';
import { listar, slugificar } from '../../admin/github';
import { assistenteConteudo, sugerirMensagem, type CamposConteudo } from '../../admin/ia';
import { lerAsset } from '../../admin/midia';
import { formatarReferencia, interpretarReferencia, livros, urlCapitulo } from '../../referencia';
import { campoArquivo, lerArquivo } from '../arquivos';
import { dataHora, existe, ferramenta, limite, opcional, texto, type Contexto } from '../tipos';

type Tipo = 'devocionais' | 'blog';
const tipo = z.enum(['devocionais', 'blog']);
const slug = z.string().max(150).regex(/^[a-z0-9][a-z0-9-]*$/, 'Use o id de conteudo_listar').describe('Id (endereço) do texto, de conteudo_listar');
const camposIA = { tipo, texto: opcional.texto('Texto principal', 60_000), titulo: opcional.texto('Título', 200), descricao: opcional.texto('Resumo', 600), versiculo: opcional.texto('Referência do versículo', 100), oracao: opcional.texto('Oração', 4000), pergunta: opcional.texto('Pergunta', 500), categoria: opcional.texto('Categoria', 80) };

const referencia = (t: string) => {
  const r = interpretarReferencia(t);
  if (!r) throw new Error(`Não entendi a referência "${t}". Use, por exemplo, João 3:16-18 ou Salmos 23.`);
  return r;
};
const livroPublicado = (ctx: Contexto, s: string) => lerAsset<LivroPublicado>(ctx.url, `/dados/biblia/${s}.json`);
const semAcento = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const DEMORA = 'O site atualiza em alguns minutos.';

export const CONTEUDO = [
  ferramenta({
    nome: 'conteudo_listar', titulo: 'Devocionais e blog', tipo: 'leitura', externo: true, descricao: 'Lista os devocionais ou os textos do blog, dos mais novos para os mais antigos, com a data, a situação (no site, publicando, agendado ou rascunho) e as mensagens de WhatsApp marcadas.', entrada: { tipo, situacao: z.enum(['no site', 'publicando', 'agendado', 'rascunho']).optional(), busca: opcional.texto('Parte do título ou do endereço', 100), limite: limite(50, 300) },
    executar: async (a, ctx) => {
      const { textos, erro } = await listarConteudo(a.tipo, ctx.url);
      const lista = textos.filter((x) => (!a.situacao || x.situacao === a.situacao) && (!a.busca || semAcento(`${x.titulo} ${x.id}`).includes(semAcento(a.busca))));
      return {
        total: lista.length, ...(erro && { aviso: `Lista do último site publicado: não consegui ler o GitHub (${erro.slice(0, 150)}).` }),
        textos: lista.slice(0, a.limite).map((x) => ({ id: x.id, titulo: x.titulo, data: x.quando && utcParaBr(x.quando), situacao: x.situacao, ...(x.mensagens && { whatsapp_agendado: x.mensagens, proxima_mensagem: utcParaBr(x.proximaMensagem) }), endereco: `${ctx.origem}${TIPOS[a.tipo].url}${x.id}/` })),
      };
    },
  }),
  ferramenta({
    nome: 'conteudo_ver', titulo: 'Abrir devocional ou texto', tipo: 'leitura', externo: true, descricao: 'Todos os campos, o texto em Markdown e as mensagens de WhatsApp que o divulgam.', entrada: { tipo, id: slug },
    executar: async (a, ctx) => { const c = existe(await lerConteudo(TIPOS[a.tipo], a.id), 'Texto'); return { id: a.id, endereco: `${ctx.origem}${TIPOS[a.tipo].url}${a.id}/`, ...c.dados, whatsapp: (await mensagensDe(`${a.tipo}/${a.id}`)).map((m) => ({ envio_id: m.id, situacao: m.status, sai_em: utcParaBr(m.agendado_para), destinatarios: m.total })), texto: c.corpo }; },
  }),
  ferramenta({
    nome: 'conteudo_salvar', titulo: 'Publicar ou alterar devocional ou texto', tipo: 'escrita', externo: true,
    descricao: 'Antes de escrever, leia orientacoes. Sem id cria; com id altera só os campos enviados. Aparece no site na hora, ou na data marcada, se for futura; sem data, publica agora. Devocional exige titulo, versiculo (só a referência: o texto vem da Bíblia do site), descricao, oracao, pergunta e texto. Blog exige titulo, categoria, descricao, imagem, imagemAlt e texto.',
    entrada: {
      tipo, id: slug.optional(), titulo: opcional.texto('Título', 200), texto: z.string().max(200_000).optional().describe('Texto em Markdown, sem repetir o título'), descricao: opcional.texto('Resumo de 1 ou 2 frases, para o Google e o WhatsApp', 600),
      data: dataHora('Só para marcar dia e hora; em branco publica agora (devocionais costumam sair às 06:20)').optional(), autor: opcional.texto('Autor; em branco usa o nome da equipe', 120), rascunho: opcional.sim('true só se a pessoa pedir rascunho: o texto fica guardado e NÃO aparece no site. false publica um rascunho'),
      versiculo: opcional.texto('Devocional: referência, ex.: Salmos 23:1-3', 100), oracao: opcional.texto('Devocional: oração', 4000), pergunta: opcional.texto('Devocional: pergunta para refletir', 500),
      categoria: opcional.texto('Blog: categoria', 80), imagem: opcional.texto('Blog: capa de uma foto do site (capa_blog, de fotos_listar)', 300), imagem_arquivo: campoArquivo('Blog: capa nova, em JPG, PNG ou WebP de até 8 MB').optional(), imagemAlt: opcional.texto('Blog: o que aparece na capa', 300),
      endereco: opcional.texto('Endereço desejado ao criar; em branco sai do título', 150),
    },
    executar: async (a, ctx) => {
      const t = TIPOS[a.tipo], atual = a.id ? existe(await lerConteudo(t, a.id), 'Texto') : null;
      const novos = a as unknown as Record<string, string | boolean | undefined>, dados: Record<string, string> = {};
      const alheios = ['versiculo', 'oracao', 'pergunta', 'categoria', 'imagem', 'imagemAlt', 'imagem_arquivo'].filter((k) => novos[k] !== undefined && !t.campos.some((c) => c.k === k || (k === 'imagem_arquivo' && c.k === 'imagem')));
      if (alheios.length) throw new Error(`Estes campos não existem em ${t.nome}: ${alheios.join(', ')}.`);
      for (const c of t.campos) dados[c.k] = c.tipo === 'check' ? ((novos[c.k] ?? atual?.dados[c.k] === 'true') ? 'true' : '') : String(novos[c.k] ?? atual?.dados[c.k] ?? '').trim();
      if (a.versiculo) dados.versiculo = formatarReferencia(referencia(a.versiculo));
      if (a.imagem && !/^\.\.\/\.\.\/assets\/fotos\/[\w./-]+$/.test(a.imagem)) throw new Error('Em "imagem", use o campo capa_blog de fotos_listar. Para uma foto nova, use imagem_arquivo.');
      if (a.imagem && a.imagem.slice(6).includes('..')) throw new Error('Endereço da imagem inválido.');
      if (a.imagem) {
        // Capa que não existe derruba a publicação do site inteiro
        const partes = a.imagem.slice('../../'.length).split('/'), arquivo = partes.pop();
        if (!(await listar(`src/${partes.join('/')}`)).some((x) => x.name === arquivo)) throw new Error('Essa foto não existe no site. Escolha outra em fotos_listar e copie o campo capa_blog.');
      }
      if (!dados.data) dados.data = utcParaBr(new Date().toISOString());
      if (!atual) {
        const s = slugificar(a.endereco || a.titulo || '');
        if (s && (await lerConteudo(t, s))) throw new Error(`Já existe um ${t.singular} com o endereço "${s}". Para alterar, envie id="${s}"; para criar outro, informe um endereco diferente.`);
      }
      const r = await salvarConteudo(t, a.id ?? '', dados, a.texto ?? atual?.corpo ?? '', a.imagem_arquivo ? await lerArquivo(a.imagem_arquivo, ctx) : null, a.endereco ?? '');
      return { id: r.slug, titulo: dados.titulo, endereco: `${ctx.origem}${t.url}${r.slug}/`, situacao: dados.rascunho ? `Guardado como RASCUNHO: não aparece no site. Diga isso à pessoa e pergunte se quer publicar; para publicar, chame conteudo_salvar com id="${r.slug}" e rascunho=false. Para ler antes, com o acesso do painel: ${ctx.origem}/admin/${a.tipo}/ler/?id=${r.slug}` : r.futuro ? `Agendado: aparece no site em ${fmtDataHora(r.quandoUtc)}.${r.mensagens} Para avisar no WhatsApp, use whatsapp_envio_salvar com divulga.` : `Publicado. ${avisoPublicado(r.naHora)}${r.mensagens}` };
    },
  }),
  ferramenta({
    nome: 'conteudo_agendar', titulo: 'Agendar ou publicar um texto que já existe', tipo: 'escrita', externo: true,
    descricao: 'Muda só a publicação de um devocional ou texto do blog: marcar ou trocar o dia e a hora, publicar agora ou guardar como rascunho. As mensagens de WhatsApp marcadas para antes da nova data são adiadas; ao virar rascunho, são canceladas.',
    entrada: { tipo, id: slug, acao: z.enum(['agendar', 'publicar_agora', 'rascunho']).describe('Um texto que já está no site sai do ar até a nova data (agendar) ou de vez (rascunho): confirme com a pessoa antes'), quando: dataHora('Dia e hora da publicação, só com acao=agendar').optional() },
    executar: async (a, ctx) => {
      if (a.quando && a.acao !== 'agendar') throw new Error('Use "quando" só com acao=agendar.');
      const r = await mudarPublicacao(TIPOS[a.tipo], a.id, a.acao === 'publicar_agora' ? 'agora' : a.acao, a.quando ?? '');
      return { id: r.slug, endereco: `${ctx.origem}${TIPOS[a.tipo].url}${r.slug}/`, situacao: avisoSalvo(r, r.rascunho) };
    },
  }),
  ferramenta({
    nome: 'conteudo_excluir', titulo: 'Excluir devocional ou texto', tipo: 'exclusao', externo: true, descricao: 'Tira um texto do site. Para só esconder, use conteudo_salvar com rascunho=true.', entrada: { tipo, id: slug },
    confirmar: async (a) => `Vai excluir ${a.tipo === 'blog' ? 'o texto' : 'o devocional'} "${existe(await lerConteudo(TIPOS[a.tipo], a.id), 'Texto').dados.titulo}". O endereço para de funcionar.`,
    executar: async (a) => { existe(await lerConteudo(TIPOS[a.tipo], a.id), 'Texto'); return `Excluído. Já saiu do site; a página inicial atualiza em alguns minutos.${await excluirConteudo(TIPOS[a.tipo], a.id)}`; },
  }),
  ferramenta({
    nome: 'conteudo_ia', titulo: 'Assistente de IA do painel', tipo: 'escrita', externo: true, descricao: 'Usa a OpenAI configurada no painel (tem custo) para formatar o texto ou sugerir campos. Não salva nada. Normalmente você mesmo pode escrever; use só se a pessoa pedir a IA do painel.',
    entrada: { ...camposIA, alvo: z.enum(['tudo', 'texto', 'titulo', 'descricao', 'versiculo', 'oracao', 'pergunta', 'categoria']).default('tudo') },
    executar: async ({ alvo, ...campos }) => assistenteConteudo(campos as CamposConteudo, alvo),
  }),
  ferramenta({
    nome: 'conteudo_ia_mensagem', titulo: 'Sugerir mensagem de divulgação', tipo: 'escrita', externo: true, descricao: 'Usa a OpenAI do painel (tem custo) para sugerir a mensagem de WhatsApp de um texto. Não envia nada.', entrada: { ...camposIA, rascunho: opcional.texto('Mensagem já começada', 2000) },
    executar: async ({ rascunho, ...campos }) => ({ mensagem: await sugerirMensagem({ ...(campos as CamposConteudo), corpo: rascunho }) }),
  }),
  ferramenta({
    nome: 'biblia_ler', titulo: 'Ler a Bíblia', tipo: 'leitura', descricao: 'Texto da Bíblia do site (Almeida) em uma referência. Use sempre este texto ao citar versículos.', entrada: { referencia: texto('Ex.: João 3:16-18 ou Salmos 23', 60) },
    executar: async (a, ctx) => {
      const r = referencia(a.referencia), versos = (await livroPublicado(ctx, r.livro.slug)).capitulos[r.cap - 1], ini = r.vIni ?? 1, fim = Math.min(r.vFim ?? versos.length, versos.length);
      if (ini > versos.length || ini < 1 || fim < ini) throw new Error(`${r.livro.nome} ${r.cap} vai até o versículo ${versos.length}.`);
      return { referencia: formatarReferencia(r), versiculos: versos.slice(ini - 1, fim).map((t, i) => ({ v: ini + i, texto: t })), endereco: `${ctx.origem}${urlCapitulo(r.livro.slug, r.cap)}` };
    },
  }),
  ferramenta({
    nome: 'biblia_buscar', titulo: 'Buscar na Bíblia', tipo: 'leitura', descricao: 'Versículos que contêm todas as palavras, sem ligar para acentos.', entrada: { palavras: texto('Palavras', 100), livro: opcional.texto('Só neste livro', 40), limite: limite(20, 100) },
    executar: async (a, ctx) => {
      const alvo = semAcento(a.palavras).split(/\s+/).filter(Boolean);
      const base = a.livro ? [referencia(`${a.livro} 1`).livro].map((l) => ({ l, livro: livroPublicado(ctx, l.slug) })) : null;
      const lista = base ? [{ nome: base[0].l.nome, capitulos: (await base[0].livro).capitulos }] : await lerAsset<{ nome: string; capitulos: string[][] }[]>(ctx.url, '/dados/biblia.json');
      const achados: { referencia: string; texto: string }[] = [];
      let total = 0;
      for (const l of lista) l.capitulos.forEach((versos, c) => versos.forEach((t, v) => {
        const s = semAcento(t);
        if (alvo.every((p) => s.includes(p)) && ++total <= a.limite) achados.push({ referencia: `${l.nome} ${c + 1}:${v + 1}`, texto: t });
      }));
      return { total, versiculos: achados };
    },
  }),
  ferramenta({
    nome: 'biblia_correcoes_listar', titulo: 'Correções da Bíblia', tipo: 'leitura', externo: true, descricao: 'Versículos corrigidos pelo painel.', entrada: {},
    executar: async () => Object.entries((await lerCorrecoes()).correcoes).map(([k, t]) => { const [s, c, v] = k.split('/'); return { referencia: `${livros.find((l) => l.slug === s)?.nome ?? s} ${c}:${v}`, texto: t }; }),
  }),
  ferramenta({
    nome: 'biblia_corrigir', titulo: 'Corrigir versículo', tipo: 'escrita', externo: true, descricao: 'Corrige erro de digitação em um versículo ou, com voltar_original=true, desfaz a correção.',
    entrada: { referencia: texto('Um versículo, ex.: João 3:16', 60), texto: opcional.texto('Texto corrigido, completo', 2000), voltar_original: opcional.sim('Desfazer a correção') },
    confirmar: async (a, ctx) => {
      const { r, original, atual } = await versiculo(a.referencia, ctx), novo = a.voltar_original ? original : a.texto?.trim();
      if (!novo) throw new Error('Informe o texto corrigido ou use voltar_original=true.');
      return `Vai mudar ${formatarReferencia(r)} em todo o site.\nAgora: ${atual}\nNovo: ${novo}`;
    },
    executar: async (a, ctx) => {
      const { r, dados, original } = await versiculo(a.referencia, ctx), novo = a.voltar_original ? original : a.texto?.trim();
      if (!novo) throw new Error('Informe o texto corrigido ou use voltar_original=true.');
      return (await corrigirVersiculos(r.livro, r.cap, dados, new Map([[r.vIni!, novo]]))) ? `Versículo salvo. ${DEMORA}` : 'Nada mudou: o texto já era esse.';
    },
  }),
];

async function versiculo(t: string, ctx: Contexto) {
  const r = referencia(t);
  if (!r.vIni || r.vFim !== r.vIni) throw new Error('Informe um versículo só, ex.: João 3:16.');
  const dados = await livroPublicado(ctx, r.livro.slug), original = textoOriginal(dados, r.cap, r.vIni);
  if (original === undefined) throw new Error('Esse versículo não existe.');
  return { r, dados, original, atual: (await lerCorrecoes()).correcoes[`${r.livro.slug}/${r.cap}/${r.vIni}`] ?? original };
}
