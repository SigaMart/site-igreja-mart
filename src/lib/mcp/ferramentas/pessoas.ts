// Contatos, pedidos de oração e notificações do site.
import { z } from 'astro/zod';
import { executar, fmtDataHora, fmtSqlite, normalizarTelefone, todos, um, utcParaBr } from '../../admin/db';
import { importarContatos, limparEtiquetas, listaEtiquetas, salvarContato } from '../../admin/contatos';
import { criarAviso } from '../../admin/push';
import { dataHora, existe, ferramenta, id, limite, opcional, pular, texto } from '../tipos';

type Contato = { id: number; nome: string; telefone: string; email: string; tags: string; observacao: string; aceita_whatsapp: number; origem: string; criado_em: string };
type Pedido = { id: number; nome: string; status: string; anotacao: string | null; criado_em: string };
type Aviso = { id: number; titulo: string; status: string; agendado_para: string };
const contato = async (n: number) => existe(await um<Contato>('SELECT * FROM contatos WHERE id = ?', n), 'Contato');
const pedido = async (n: number) => existe(await um<Pedido>('SELECT * FROM pedidos_oracao WHERE id = ?', n), 'Pedido de oração');
const aviso = async (n: number) => existe(await um<Aviso>('SELECT * FROM push_envios WHERE id = ?', n), 'Notificação');
const semAcento = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export const PESSOAS = [
  ferramenta({
    nome: 'contatos_listar', titulo: 'Contatos', tipo: 'leitura', descricao: 'Contatos do painel (para mensagens de WhatsApp), com busca e etiqueta, e as etiquetas existentes.',
    entrada: { busca: opcional.texto('Nome, telefone ou e-mail', 80), etiqueta: opcional.texto('Só com esta etiqueta', 60), limite: limite(100, 500), pular },
    executar: async (a) => {
      const q = semAcento(a.busca ?? ''), num = q.replace(/\D/g, ''), tag = a.etiqueta?.trim().toLowerCase();
      const lista = (await todos<Contato>('SELECT id, nome, telefone, email, tags, observacao, aceita_whatsapp, origem FROM contatos ORDER BY nome COLLATE NOCASE'))
        .filter((c) => (!tag || (c.tags ?? '').split(',').includes(tag)) && (!q || semAcento(c.nome ?? '').includes(q) || (c.email ?? '').toLowerCase().includes(q) || (num.length >= 4 && c.telefone.includes(num))));
      return { total: lista.length, contatos: lista.slice(a.pular, a.pular + a.limite).map((c) => ({ ...c, aceita_whatsapp: !!c.aceita_whatsapp })), etiquetas: await listaEtiquetas() };
    },
  }),
  ferramenta({
    nome: 'contato_salvar', titulo: 'Criar ou alterar contato', tipo: 'escrita', descricao: 'Sem id cria; com id altera só os campos enviados.',
    entrada: { id: opcional.id('Contato a alterar'), nome: opcional.texto('Nome', 120), telefone: opcional.texto('Telefone com DDD', 30), email: opcional.texto('E-mail', 120), etiquetas: z.array(z.string().max(60)).max(30).optional().describe('Substitui todas as etiquetas'), observacao: opcional.texto('Observação', 2000), aceita_whatsapp: opcional.sim('Aceita receber mensagens (padrão: sim)') },
    executar: async (a) => {
      const c = a.id ? await contato(a.id) : null, nome = a.nome?.trim() || c?.nome;
      if (!nome) throw new Error('Informe o nome.');
      const tel = a.telefone !== undefined ? normalizarTelefone(a.telefone) : c?.telefone ?? '';
      if (a.telefone && tel.length < 12) throw new Error('Telefone incompleto. Use DDD e número.');
      const igual = tel && tel !== c?.telefone ? await um<{ id: number; nome: string }>('SELECT id, nome FROM contatos WHERE telefone = ? AND id != ?', tel, a.id ?? 0) : null;
      if (igual) throw new Error(`Esse telefone já é do contato ${igual.nome} (id ${igual.id}). Altere aquele cadastro.`);
      return { id: await salvarContato(a.id ?? 0, { nome, telefone: tel, email: a.email ?? c?.email ?? '', tags: a.etiquetas?.join(',') ?? c?.tags ?? '', observacao: a.observacao ?? c?.observacao ?? '', aceita_whatsapp: a.aceita_whatsapp ?? (c ? !!c.aceita_whatsapp : true) }) };
    },
  }),
  ferramenta({
    nome: 'contatos_importar', titulo: 'Importar contatos', tipo: 'escrita', descricao: 'Cria vários contatos de uma vez, pulando telefones incompletos ou já cadastrados.',
    entrada: { contatos: z.array(z.strictObject({ nome: z.string().trim().min(1).max(120), telefone: z.string().max(30), etiquetas: z.string().max(200).optional().describe('Separadas por vírgula') })).min(1).max(1000), etiquetas: opcional.texto('Etiquetas para todos, separadas por vírgula', 200) },
    executar: async (a) => { const n = await importarContatos(a.contatos.map((c) => ({ nome: c.nome, telefone: c.telefone, tags: c.etiquetas })), limparEtiquetas(a.etiquetas ?? '')); return { importados: n, pulados: a.contatos.length - n }; },
  }),
  ferramenta({
    nome: 'contato_excluir', titulo: 'Excluir contato', tipo: 'exclusao', descricao: 'Exclui um contato. O cadastro de membro, se houver, continua.', entrada: { id: id('do contato') },
    confirmar: async (a) => `Vai excluir o contato ${(await contato(a.id)).nome}. Não dá para desfazer.`,
    executar: async (a) => { await contato(a.id); await executar('DELETE FROM contatos WHERE id = ?', a.id); return 'Contato excluído.'; },
  }),
  ferramenta({
    nome: 'oracao_listar', titulo: 'Pedidos de oração', tipo: 'leitura', descricao: 'Pedidos de oração recebidos pelo site, dos mais novos para os mais antigos. São íntimos: não divulgue.',
    entrada: { status: z.enum(['novo', 'orando', 'respondido']).optional(), limite: limite(30, 200), pular },
    executar: async (a) => (await todos<Pedido & { quer_contato: number }>(`SELECT * FROM pedidos_oracao ${a.status ? 'WHERE status = ?' : ''} ORDER BY id DESC LIMIT ? OFFSET ?`, ...(a.status ? [a.status] : []), a.limite, a.pular))
      .map((p) => ({ ...p, quer_contato: !!p.quer_contato, criado_em: fmtSqlite(p.criado_em) })),
  }),
  ferramenta({
    nome: 'oracao_atualizar', titulo: 'Atualizar pedido de oração', tipo: 'escrita', descricao: 'Muda a situação e/ou a anotação da equipe.',
    entrada: { id: id('do pedido'), status: z.enum(['novo', 'orando', 'respondido']).optional(), anotacao: opcional.texto('Anotação interna', 4000) },
    executar: async (a) => { const p = await pedido(a.id); await executar('UPDATE pedidos_oracao SET status = ?, anotacao = ? WHERE id = ?', a.status ?? p.status, a.anotacao ?? p.anotacao ?? '', a.id); return 'Pedido atualizado.'; },
  }),
  ferramenta({
    nome: 'oracao_excluir', titulo: 'Excluir pedido de oração', tipo: 'exclusao', descricao: 'Exclui um pedido de oração.', entrada: { id: id('do pedido') },
    confirmar: async (a) => { const p = await pedido(a.id); return `Vai excluir o pedido de oração de ${p.nome || 'pessoa sem nome'}, recebido em ${fmtSqlite(p.criado_em)}. Não dá para desfazer.`; },
    executar: async (a) => { await pedido(a.id); await executar('DELETE FROM pedidos_oracao WHERE id = ?', a.id); return 'Pedido excluído.'; },
  }),
  ferramenta({
    nome: 'notificacoes_listar', titulo: 'Notificações do site', tipo: 'leitura', descricao: 'Avisos enviados e agendados para quem ativou as notificações do site, e quantos inscritos há por aparelho.', entrada: { limite: limite(30, 100) },
    executar: async (a) => ({
      inscritos: await todos("SELECT COALESCE(dispositivo, 'Outro') aparelho, COUNT(*) pessoas FROM push_inscricoes GROUP BY 1 ORDER BY pessoas DESC"),
      avisos: (await todos<Aviso>("SELECT id, titulo, corpo, url, agendado_para, status, total, enviados, erros, expiradas FROM push_envios ORDER BY CASE WHEN status IN ('agendado','enviando') THEN 0 ELSE 1 END, agendado_para DESC LIMIT ?", a.limite)).map((v) => ({ ...v, agendado_para: utcParaBr(v.agendado_para) })),
    }),
  }),
  ferramenta({
    nome: 'notificacao_criar', titulo: 'Enviar notificação', tipo: 'exclusao', externo: true, descricao: 'Manda um aviso ao celular ou computador de todos que ativaram as notificações do site, na hora ou agendado.',
    entrada: { titulo: texto('Título', 80), mensagem: texto('Mensagem', 300), abrir: opcional.texto('Página que abre ao tocar, ex.: /cultos/ (padrão: a inicial)', 1000), quando: dataHora('Quando enviar; sem isso, sai agora').optional() },
    confirmar: async (a) => `Vai notificar ${(await um<{ n: number }>('SELECT COUNT(*) n FROM push_inscricoes'))!.n} aparelho(s) ${a.quando ? `em ${a.quando.replace('T', ' às ')}` : 'agora'}:\n${a.titulo}\n${a.mensagem}\nAbre: ${a.abrir || '/'}`,
    executar: async (a) => { const r = await criarAviso({ titulo: a.titulo, corpo: a.mensagem, url: a.abrir?.trim() ?? '', agendadoPara: a.quando ?? '' }); return { id: r.id, sai_em: fmtDataHora(r.quando) }; },
  }),
  ferramenta({
    nome: 'notificacao_cancelar', titulo: 'Cancelar notificação', tipo: 'escrita', descricao: 'Cancela um aviso agendado que ainda não saiu.', entrada: { id: id('do aviso') },
    executar: async (a) => {
      await aviso(a.id);
      if (!(await executar("UPDATE push_envios SET status = 'cancelado' WHERE id = ? AND status = 'agendado'", a.id)).meta.changes) throw new Error('Este aviso não está mais agendado.');
      return 'Aviso cancelado.';
    },
  }),
  ferramenta({
    nome: 'notificacao_excluir', titulo: 'Excluir notificação', tipo: 'exclusao', descricao: 'Tira um aviso do histórico. Se estava agendado, não sai mais.', entrada: { id: id('do aviso') },
    confirmar: async (a) => { const v = await aviso(a.id); return `Vai excluir o aviso "${v.titulo}" (${v.status}).`; },
    executar: async (a) => { if (!(await executar("DELETE FROM push_envios WHERE id = ? AND status != 'enviando'", a.id)).meta.changes) throw new Error('Este aviso não existe ou está saindo agora.'); return 'Aviso excluído.'; },
  }),
];
