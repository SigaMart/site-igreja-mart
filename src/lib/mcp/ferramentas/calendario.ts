// Calendários e seus itens. Os lembretes são envios de WhatsApp ligados ao item (whatsapp_envio_salvar com evento_id).
import { z } from 'astro/zod';
import { brParaUtc, todos, um, utcParaBr } from '../../admin/db';
import { excluirCalendario, excluirEvento, salvarCalendario, salvarEvento } from '../../admin/calendario';
import { hojeBr, somarDias } from '../../admin/redes';
import { dataHora, dia, existe, ferramenta, id, opcional } from '../tipos';

type Evento = { id: number; calendario_id: number; titulo: string; descricao: string | null; inicio: string; fim: string | null; status: string };
const status = z.enum(['planejado', 'pronto', 'publicado']);
const formatar = (e: Evento) => ({ ...e, inicio: utcParaBr(e.inicio), fim: e.fim && utcParaBr(e.fim) });
const abrir = async (n: number) => existe(await um<Evento>('SELECT id, calendario_id, titulo, descricao, inicio, fim, status FROM eventos WHERE id = ?', n), 'Item do calendário');

export const CALENDARIO = [
  ferramenta({
    nome: 'calendarios_listar', titulo: 'Calendários', tipo: 'leitura', descricao: 'Lista os calendários (WhatsApp, Instagram, Dia a Dia…) com a cor e o número de itens.', entrada: {},
    executar: () => todos('SELECT c.id, c.nome, c.cor, (SELECT COUNT(*) FROM eventos e WHERE e.calendario_id = c.id) itens FROM calendarios c ORDER BY c.ordem, c.nome'),
  }),
  ferramenta({
    nome: 'calendario_salvar', titulo: 'Criar ou alterar calendário', tipo: 'escrita', descricao: 'Sem id cria; com id altera o nome e/ou a cor.',
    entrada: { id: opcional.id('Calendário a alterar'), nome: opcional.texto('Nome', 60), cor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().describe('Cor, ex.: #2563eb') },
    executar: async (a) => {
      const c = a.id ? existe(await um<{ nome: string; cor: string }>('SELECT nome, cor FROM calendarios WHERE id = ?', a.id), 'Calendário') : null;
      const nome = a.nome?.trim() || c?.nome;
      if (!nome) throw new Error('Informe o nome do calendário.');
      return { id: await salvarCalendario(a.id ?? 0, nome, a.cor ?? c?.cor ?? '') };
    },
  }),
  ferramenta({
    nome: 'calendario_excluir', titulo: 'Excluir calendário', tipo: 'exclusao', descricao: 'Exclui um calendário e todos os itens dele.', entrada: { id: id('do calendário') },
    confirmar: async (a) => {
      const c = existe(await um<{ nome: string; n: number }>('SELECT nome, (SELECT COUNT(*) FROM eventos WHERE calendario_id = c.id) n FROM calendarios c WHERE id = ?', a.id), 'Calendário');
      return `Vai excluir o calendário "${c.nome}" e os ${c.n} item(ns) dele. Não dá para desfazer.`;
    },
    executar: async (a) => { await excluirCalendario(a.id); return 'Calendário excluído.'; },
  }),
  ferramenta({
    nome: 'eventos_listar', titulo: 'Itens do calendário', tipo: 'leitura', descricao: 'Itens (posts, eventos, tarefas) de um período. Sem datas: de hoje até daqui a 30 dias. Traz também o link para salvar o período em PDF.',
    entrada: { de: dia('Primeiro dia').optional(), ate: dia('Último dia').optional(), calendario_id: opcional.id('Só deste calendário'), busca: opcional.texto('Trecho do título ou da descrição', 100) },
    executar: async (a, ctx) => {
      const de = a.de ?? hojeBr(), ate = a.ate ?? somarDias(de, 30), cond = ['e.inicio >= ?', 'e.inicio < ?'], p: unknown[] = [brParaUtc(`${de}T00:00`), brParaUtc(`${somarDias(ate, 1)}T00:00`)];
      if (a.calendario_id) { cond.push('e.calendario_id = ?'); p.push(a.calendario_id); }
      if (a.busca) { cond.push('(e.titulo LIKE ? OR e.descricao LIKE ?)'); p.push(`%${a.busca}%`, `%${a.busca}%`); }
      const itens = await todos<Evento & { calendario: string; lembretes: number }>(
        `SELECT e.id, e.calendario_id, c.nome calendario, e.titulo, e.descricao, e.inicio, e.fim, e.status, (SELECT COUNT(*) FROM envios v WHERE v.evento_id = e.id) lembretes
         FROM eventos e LEFT JOIN calendarios c ON c.id = e.calendario_id WHERE ${cond.join(' AND ')} ORDER BY e.inicio LIMIT 300`, ...p);
      return { de, ate, itens: itens.map(formatar), pdf: `${ctx.origem}/admin/calendario/pdf/?de=${de.slice(0, 7)}&ate=${ate.slice(0, 7)}${a.calendario_id ? `&cal=${a.calendario_id}` : ''}` };
    },
  }),
  ferramenta({
    nome: 'evento_ver', titulo: 'Abrir item do calendário', tipo: 'leitura', descricao: 'Detalhes de um item e os lembretes de WhatsApp ligados a ele.', entrada: { id: id('do item') },
    executar: async (a) => ({
      ...formatar(await abrir(a.id)),
      lembretes: (await todos<{ agendado_para: string }>('SELECT id, titulo, status, agendado_para, total, enviados, erros FROM envios WHERE evento_id = ? ORDER BY agendado_para', a.id)).map((l) => ({ ...l, agendado_para: utcParaBr(l.agendado_para) })),
    }),
  }),
  ferramenta({
    nome: 'evento_salvar', titulo: 'Criar ou alterar item do calendário', tipo: 'escrita',
    descricao: 'Sem id cria (precisa de calendario_id, titulo e inicio); com id altera só os campos enviados. Para lembrar pessoas por WhatsApp, crie depois um envio com whatsapp_envio_salvar e evento_id.',
    entrada: { id: opcional.id('Item a alterar'), calendario_id: opcional.id('Calendário'), titulo: opcional.texto('Título', 200), descricao: opcional.texto('Descrição', 4000), inicio: dataHora('Começo').optional(), fim: z.union([dataHora('Fim'), z.literal('')]).optional().describe('Fim (AAAA-MM-DDTHH:MM, Brasília); vazio tira'), status: status.optional() },
    executar: async (a) => {
      const e = a.id ? formatar(await abrir(a.id)) : null, calendario_id = a.calendario_id ?? e?.calendario_id;
      if (!calendario_id) throw new Error('Informe o calendário (veja calendarios_listar).');
      existe(await um('SELECT 1 FROM calendarios WHERE id = ?', calendario_id), 'Calendário');
      const inicio = a.inicio ?? e?.inicio ?? '', fim = a.fim ?? e?.fim ?? '';
      if (fim && fim < inicio) throw new Error('O fim está antes do começo.');
      const novo = await salvarEvento(a.id ?? 0, { calendario_id, titulo: a.titulo?.trim() || e?.titulo || '', descricao: a.descricao ?? e?.descricao ?? '', inicio, fim, status: a.status ?? e?.status ?? '' });
      return formatar(await abrir(novo));
    },
  }),
  ferramenta({
    nome: 'evento_excluir', titulo: 'Excluir item do calendário', tipo: 'exclusao', descricao: 'Exclui um item e cancela os lembretes dele que ainda não saíram.', entrada: { id: id('do item') },
    confirmar: async (a) => { const e = await abrir(a.id); return `Vai excluir "${e.titulo}" (${utcParaBr(e.inicio).replace('T', ' ')}) e cancelar os lembretes que ainda não saíram.`; },
    executar: async (a) => { await excluirEvento(a.id); return 'Item excluído.'; },
  }),
];
