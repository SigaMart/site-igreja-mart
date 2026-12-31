// Gravação dos calendários e dos seus itens (telas do painel e MCP).
import { brParaUtc, executar, todos } from './db';

export const STATUS_EVENTO = { planejado: 'Planejado', pronto: 'Pronto', publicado: 'Publicado / feito' } as const;
export type DadosEvento = { calendario_id: number; titulo: string; descricao: string; inicio: string; fim: string; status: string };

/** Cria (id 0) ou altera um item. Datas em horário de Brasília ("AAAA-MM-DDTHH:MM"). */
export async function salvarEvento(id: number, d: DadosEvento) {
  if (!d.titulo || !d.inicio) throw new Error('Preencha o título e a data.');
  const dados = [d.calendario_id, d.titulo, d.descricao, brParaUtc(d.inicio), d.fim ? brParaUtc(d.fim) : null, d.status || 'planejado'];
  if (id) await executar('UPDATE eventos SET calendario_id=?, titulo=?, descricao=?, inicio=?, fim=?, status=? WHERE id=?', ...dados, id);
  else id = Number((await executar('INSERT INTO eventos (calendario_id, titulo, descricao, inicio, fim, status) VALUES (?,?,?,?,?,?)', ...dados)).meta.last_row_id);
  return id;
}

/** Exclui o item e cancela os lembretes que ainda não saíram. */
export async function excluirEvento(id: number) {
  await executar("UPDATE envios SET status = 'cancelado' WHERE evento_id = ? AND status = 'agendado'", id);
  await executar('DELETE FROM eventos WHERE id = ?', id);
}

export async function salvarCalendario(id: number, nome: string, cor: string) {
  if (id) {
    await executar('UPDATE calendarios SET nome = ?, cor = ? WHERE id = ?', nome, cor || '#f97316', id);
    return id;
  }
  if (!cor) {
    // Cor sorteada (de preferência uma que ainda não está em uso); dá para trocar depois
    const PALETA = ['#2563eb', '#7c3aed', '#db2777', '#dc2626', '#ea580c', '#ca8a04', '#16a34a', '#0d9488', '#0891b2', '#4f46e5', '#c026d3', '#65a30d'];
    const usadas = new Set((await todos<{ cor: string }>('SELECT cor FROM calendarios')).map((c) => c.cor.toLowerCase()));
    const livres = PALETA.filter((c) => !usadas.has(c));
    const opcoes = livres.length ? livres : PALETA;
    cor = opcoes[Math.floor(Math.random() * opcoes.length)];
  }
  return Number((await executar('INSERT INTO calendarios (nome, cor, ordem) VALUES (?, ?, 99)', nome, cor)).meta.last_row_id);
}

export async function excluirCalendario(id: number) {
  await executar('DELETE FROM eventos WHERE calendario_id = ?', id);
  await executar('DELETE FROM calendarios WHERE id = ?', id);
}
