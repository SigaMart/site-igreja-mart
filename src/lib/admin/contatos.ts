import { banco, executar, normalizarTelefone, todos } from './db';

/** "Jovens, louvor ,  " -> "jovens,louvor" */
export const limparEtiquetas = (s: string) =>
  [...new Set(s.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean))].join(',');

/** Todas as etiquetas usadas, com quantas pessoas têm cada uma. */
export async function listaEtiquetas() {
  const linhas = await todos<{ tags: string }>("SELECT tags FROM contatos WHERE tags != ''");
  const conta = new Map<string, number>();
  for (const l of linhas) for (const t of l.tags.split(',')) if (t) conta.set(t, (conta.get(t) ?? 0) + 1);
  return [...conta].map(([nome, n]) => ({ nome, n })).sort((a, b) => a.nome.localeCompare(b.nome));
}

/** Contatos que aceitam mensagens, filtrados por etiquetas (vazio = todos). */
export async function contatosPorEtiquetas(etiquetas: string[]) {
  const todosC = await todos<{ id: number; nome: string; telefone: string; tags: string }>(
    "SELECT id, nome, telefone, tags FROM contatos WHERE aceita_whatsapp = 1 AND telefone != ''");
  if (!etiquetas.length) return todosC;
  return todosC.filter((c) => c.tags.split(',').some((t) => etiquetas.includes(t)));
}

// ---------- Gravação (usada pela tela de Contatos e pelo MCP)
export type DadosContato = { nome: string; telefone: string; email: string; tags: string; observacao: string; aceita_whatsapp: boolean };

export async function salvarContato(id: number, d: DadosContato) {
  const dados = [d.nome, normalizarTelefone(d.telefone), d.email, limparEtiquetas(d.tags), d.observacao, d.aceita_whatsapp ? 1 : 0];
  if (id) await executar('UPDATE contatos SET nome=?, telefone=?, email=?, tags=?, observacao=?, aceita_whatsapp=? WHERE id=?', ...dados, id);
  else id = Number((await executar('INSERT INTO contatos (nome, telefone, email, tags, observacao, aceita_whatsapp) VALUES (?,?,?,?,?,?)', ...dados)).meta.last_row_id);
  return id;
}

/** Importa em lote, pulando quem está sem nome, com telefone incompleto ou já cadastrado. Devolve quantos entraram. */
export async function importarContatos(pessoas: { nome: string; telefone: string; tags?: string }[], etiquetasExtras = '') {
  const extras = limparEtiquetas(etiquetasExtras);
  const db = await banco();
  const existentes = new Set((await todos<{ telefone: string }>('SELECT telefone FROM contatos')).map((c) => c.telefone));
  const novos: D1PreparedStatement[] = [];
  for (const p of pessoas) {
    const telefone = normalizarTelefone(p.telefone);
    if (!p.nome || telefone.length < 12 || existentes.has(telefone)) continue;
    existentes.add(telefone);
    novos.push(db.prepare("INSERT INTO contatos (nome, telefone, tags, origem) VALUES (?, ?, ?, 'importação')").bind(p.nome, telefone, limparEtiquetas([p.tags, extras].filter(Boolean).join(','))));
  }
  for (let i = 0; i < novos.length; i += 50) await db.batch(novos.slice(i, i + 50));
  return novos.length;
}
