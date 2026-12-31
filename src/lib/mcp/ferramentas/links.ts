// Encurtador de links e página de link bio.
import { z } from 'astro/zod';
import { executar, fmtSqlite, gravarConfig, lerConfig, todos, um } from '../../admin/db';
import { adicionarBotao, BIO_DESCRICAO, excluirLink, ICONES_LINK, nomePais, salvarLink, type Link } from '../../admin/links';
import { ordenar } from '../../admin/ordem';
import { hojeBr, somarDias } from '../../admin/redes';
import { existe, ferramenta, id, limite, opcional, texto } from '../tipos';

const icone = z.enum(ICONES_LINK.map(([k]) => k) as [string, ...string[]]).optional().describe('Ícone do botão');
const abrir = async (n: number) => existe(await um<Link>('SELECT * FROM links WHERE id = ?', n), 'Link');

export const LINKS = [
  ferramenta({
    nome: 'link_bio_ver', titulo: 'Ver o link bio', tipo: 'leitura', descricao: 'Textos e botões da página /bio/ (a do Instagram), na ordem, com os toques de cada um.', entrada: {},
    executar: async (_, ctx) => ({
      endereco: `${ctx.origem}/bio/`, descricao: await lerConfig('bio_descricao', BIO_DESCRICAO), destaque: await lerConfig('bio_destaque'),
      botoes: await todos('SELECT l.id, l.titulo, l.destino, l.icone, l.ativo, l.codigo, COUNT(c.id) toques FROM links l LEFT JOIN cliques c ON c.link_id = l.id WHERE l.bio = 1 GROUP BY l.id ORDER BY l.bio_ordem, l.id'),
    }),
  }),
  ferramenta({
    nome: 'link_bio_textos', titulo: 'Textos do link bio', tipo: 'escrita', descricao: 'Altera a apresentação e/ou o aviso em destaque da página /bio/. Destaque vazio tira o aviso.',
    entrada: { descricao: opcional.texto('Apresentação', 600), destaque: opcional.texto('Aviso em destaque', 300) },
    executar: async (a) => {
      if (a.descricao !== undefined) await gravarConfig('bio_descricao', a.descricao.trim());
      if (a.destaque !== undefined) await gravarConfig('bio_destaque', a.destaque.trim());
      return 'Textos salvos.';
    },
  }),
  ferramenta({
    nome: 'link_bio_botao_adicionar', titulo: 'Novo botão no link bio', tipo: 'escrita', descricao: 'Cria um botão no fim da página /bio/. Para colocar um link curto que já existe, use link_salvar com no_link_bio=true. Para mudar um botão, use link_salvar.',
    entrada: { titulo: texto('Texto do botão', 80), destino: texto('Link completo (https://…) ou caminho do site (/cultos/)', 2000), icone },
    executar: async (a) => adicionarBotao({ titulo: a.titulo, destino: a.destino, icone: a.icone ?? 'link' }),
  }),
  ferramenta({
    nome: 'link_bio_ordenar', titulo: 'Ordenar os botões do link bio', tipo: 'escrita', descricao: 'Define a ordem dos botões. Os que não forem citados ficam depois.',
    entrada: { ids: z.array(z.number().int().positive()).min(1).max(100).describe('Ids na ordem desejada') },
    executar: async (a) => ({ ordem: await ordenar('bio', a.ids) }),
  }),
  ferramenta({
    nome: 'link_bio_botao_tirar', titulo: 'Tirar botão do link bio', tipo: 'escrita', descricao: 'Retira o botão da página /bio/. O link curto continua funcionando.', entrada: { id: id('do link') },
    executar: async (a) => { await abrir(a.id); await executar('UPDATE links SET bio = 0 WHERE id = ?', a.id); return 'Botão retirado.'; },
  }),
  ferramenta({
    nome: 'links_listar', titulo: 'Links curtos', tipo: 'leitura', descricao: 'Links do encurtador com o total de cliques e os dos últimos 7 dias.', entrada: { busca: opcional.texto('Título, código ou destino', 100), limite: limite(100, 500) },
    executar: async (a, ctx) => {
      const b = `%${a.busca ?? ''}%`;
      return (await todos<Link>(`SELECT l.id, l.codigo, l.titulo, l.destino, l.icone, l.bio, l.ativo, COUNT(c.id) cliques, COUNT(DISTINCT c.visitante) pessoas, SUM(CASE WHEN c.dia >= ? THEN 1 ELSE 0 END) cliques_7_dias
        FROM links l LEFT JOIN cliques c ON c.link_id = l.id WHERE l.titulo LIKE ? OR l.codigo LIKE ? OR l.destino LIKE ? GROUP BY l.id ORDER BY l.id DESC LIMIT ?`, somarDias(hojeBr(), -6), b, b, b, a.limite))
        .map((l) => ({ ...l, link: `${ctx.origem}/l/${l.codigo}/` }));
    },
  }),
  ferramenta({
    nome: 'link_metricas', titulo: 'Métricas de um link', tipo: 'leitura', descricao: 'Cliques de um link por dia, hora, origem, cidade, país e aparelho. Com ultimos_cliques, lista os mais recentes (com IP e local aproximado).',
    entrada: { id: id('do link'), dias: z.number().int().min(0).max(3650).default(30).describe('Dias do período; 0 = tudo'), ultimos_cliques: z.number().int().min(0).max(100).default(0) },
    executar: async (a, ctx) => {
      const l = await abrir(a.id), desde = a.dias ? somarDias(hojeBr(), -(a.dias - 1)) : '0000', onde = 'link_id = ? AND dia >= ?';
      const grupo = (campo: string) => todos<{ nome: string; cliques: number }>(`SELECT COALESCE(${campo}, 'Desconhecido') nome, COUNT(*) cliques FROM cliques WHERE ${onde} GROUP BY nome ORDER BY cliques DESC LIMIT 10`, a.id, desde);
      return {
        link: `${ctx.origem}/l/${l.codigo}/`, titulo: l.titulo, destino: l.destino, planilha: `${ctx.origem}/admin/links/ver/?id=${l.id}&dias=${a.dias}&formato=csv`,
        totais: await um(`SELECT COUNT(*) cliques, COUNT(DISTINCT visitante) pessoas FROM cliques WHERE ${onde}`, a.id, desde),
        por_dia: await todos(`SELECT dia, COUNT(*) cliques FROM cliques WHERE ${onde} GROUP BY dia ORDER BY dia DESC LIMIT 366`, a.id, desde),
        por_hora: await todos(`SELECT hora, COUNT(*) cliques FROM cliques WHERE ${onde} GROUP BY hora ORDER BY hora`, a.id, desde),
        origens: await grupo('origem'), cidades: await grupo('cidade'), paises: (await grupo('pais')).map((p) => ({ ...p, nome: nomePais(p.nome === 'Desconhecido' ? null : p.nome) })),
        aparelhos: await grupo('dispositivo'), sistemas: await grupo('sistema'), navegadores: await grupo('navegador'), provedores: await grupo('provedor'),
        ...(a.ultimos_cliques && { ultimos: (await todos<{ criado_em: string }>(`SELECT criado_em, ip, cidade, regiao, pais, provedor, dispositivo, sistema, navegador, origem, referencia FROM cliques WHERE ${onde} ORDER BY id DESC LIMIT ?`, a.id, desde, a.ultimos_cliques)).map((c) => ({ ...c, criado_em: fmtSqlite(c.criado_em) })) }),
      };
    },
  }),
  ferramenta({
    nome: 'link_salvar', titulo: 'Criar ou alterar link curto', tipo: 'escrita', descricao: 'Sem id cria um link /l/codigo/ (código vazio = sorteado); com id altera só os campos enviados.',
    entrada: { id: opcional.id('Link a alterar'), destino: opcional.texto('Link completo (https://…) ou caminho do site (/cultos/)', 2000), codigo: opcional.texto('Código: letras minúsculas, números e hífen', 40), titulo: opcional.texto('Título', 80), icone, no_link_bio: opcional.sim('Mostrar como botão na página /bio/'), ativo: opcional.sim('Link funcionando') },
    executar: async (a, ctx) => {
      const l = a.id ? await abrir(a.id) : null;
      const r = await salvarLink(a.id ?? 0, { codigo: a.codigo ?? l?.codigo ?? '', destino: a.destino ?? l?.destino ?? '', titulo: a.titulo?.trim() || l?.titulo || '', icone: a.icone ?? l?.icone ?? 'link', bio: a.no_link_bio ?? !!l?.bio, ativo: a.ativo ?? (l ? !!l.ativo : true) });
      return { ...r, link: `${ctx.origem}/l/${r.codigo}/` };
    },
  }),
  ferramenta({
    nome: 'link_excluir', titulo: 'Excluir link curto', tipo: 'exclusao', descricao: 'Exclui o link e todas as métricas dele. Quem abrir o endereço não chega mais ao destino.', entrada: { id: id('do link') },
    confirmar: async (a) => { const l = await abrir(a.id); return `Vai excluir o link "${l.titulo}" (/l/${l.codigo}/) e os cliques registrados. Não dá para desfazer.`; },
    executar: async (a) => { await excluirLink(a.id); return 'Link e cliques excluídos.'; },
  }),
];
