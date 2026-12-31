// Ações da ficha de um membro, usadas pela tela (admin/membros/ficha) e pelo MCP.
import { executar, um } from './db';
import {
  detectarDuplicados, historico, inserir, lerPendente, levarParaContatos, validar, type Membro,
} from './membros';
import { CAMPOS, CARGO_MAX, NOMES_CAMPOS, limpar, type Campo } from '../membros';

export type DadosFicha = Record<Campo, string> & { interesses: string[]; anotacao: string; aceita_avisos: boolean };

export async function salvarFicha(id: number, bruto: DadosFicha, quem: string) {
  const d = validar(bruto, false), avisos = bruto.aceita_avisos ? 1 : 0, anotacao = bruto.anotacao.slice(0, 4000);
  if (id) {
    const m = await um<Membro>('SELECT * FROM membros WHERE id = ?', id);
    if (!m) throw new Error('Cadastro não encontrado.');
    await executar(`UPDATE membros SET ${NOMES_CAMPOS.map((c) => `${c} = ?`).join(', ')}, interesses = ?, anotacao = ?, aceita_avisos = ?, atualizado_em = datetime('now') WHERE id = ?`,
      ...NOMES_CAMPOS.map((c) => d[c]), JSON.stringify(d.interesses), anotacao, avisos, id);
    const mudou = NOMES_CAMPOS.filter((c) => m[c] !== d[c]).map((c) => CAMPOS[c][0]);
    if (mudou.length) await historico(id, quem, `Alterou: ${mudou.join(', ')}.`);
    // Deixou de aceitar avisos: vale também para os envios de WhatsApp
    if (m.aceita_avisos && !avisos && m.telefone) await executar('UPDATE contatos SET aceita_whatsapp = 0 WHERE telefone = ?', m.telefone);
  } else {
    id = await inserir(d, { origem: 'painel', status: 'confirmado', avisos, anotacao });
    await historico(id, quem, 'Cadastrou pelo painel.');
  }
  await levarParaContatos(id);
  await detectarDuplicados(id);
  return id;
}

export async function mudarSituacao(id: number, status: 'novo' | 'confirmado' | 'arquivado', quem: string) {
  await executar("UPDATE membros SET status = ?, atualizado_em = datetime('now') WHERE id = ?", status, id);
  await historico(id, quem, status === 'confirmado' ? 'Confirmou o cadastro.' : status === 'arquivado' ? 'Arquivou o cadastro.' : 'Reativou o cadastro.');
  await levarParaContatos(id);
  if (status === 'novo') await detectarDuplicados(id);
}

export async function marcarChefe(id: number, sim: boolean, quem: string) {
  await executar("UPDATE membros SET chefe_familia = ?, atualizado_em = datetime('now') WHERE id = ?", sim ? 1 : 0, id);
  await historico(id, quem, sim ? 'Marcou como chefe de família.' : 'Desmarcou como chefe de família.');
}

/** Cargo na igreja ('' tira o cargo). Devolve o cargo gravado. */
export async function definirCargo(m: Membro, novo: string, quem: string) {
  const cargo = limpar(novo, CARGO_MAX);
  if (cargo === m.cargo) return cargo;
  await executar("UPDATE membros SET cargo = ?, atualizado_em = datetime('now') WHERE id = ?", cargo, m.id);
  await historico(m.id, quem, cargo ? `Definiu o cargo: ${cargo}.${m.cargo ? ` Antes: ${m.cargo}.` : ''}` : `Removeu o cargo: ${m.cargo}.`);
  return cargo;
}

const rotulo = (c: string) => CAMPOS[c as Campo]?.[0] ?? (c === 'interesses' ? 'Interesses' : c === 'foto' ? 'Foto' : 'Receber avisos');

/** Aprova os campos escolhidos dos dados novos (o resto é descartado) ou, com a lista vazia, descarta tudo. */
export async function resolverPendente(m: Membro, campos: string[], quem: string) {
  const pend = lerPendente(m.pendente) as Record<string, string>;
  const escolhidos = campos.filter((c) => Object.hasOwn(pend, c) && (Object.hasOwn(CAMPOS, c) || ['interesses', 'aceita_avisos', 'foto'].includes(c)));
  // Pediu para aprovar algo que não está mais pendente (outra pessoa já resolveu): não descarta o resto por engano
  if (campos.length && !escolhidos.length) throw new Error('Esses dados já foram resolvidos. Abra a ficha de novo.');
  const colunas = escolhidos.filter((c) => c !== 'foto');
  if (escolhidos.includes('foto')) await executar("UPDATE membros_fotos SET foto = COALESCE(nova, foto), atualizado_em = datetime('now') WHERE membro_id = ?", m.id);
  await executar('UPDATE membros_fotos SET nova = NULL WHERE membro_id = ?', m.id);
  await executar(`UPDATE membros SET ${colunas.map((c) => `${c} = ?, `).join('')}pendente = NULL, atualizado_em = datetime('now') WHERE id = ?`,
    ...colunas.map((c) => (c === 'aceita_avisos' ? 1 : pend[c])), m.id);
  await historico(m.id, quem, escolhidos.length ? `Aprovou: ${escolhidos.map(rotulo).join(', ')}.` : 'Descartou os dados novos.');
  if (!escolhidos.length) return escolhidos;
  await levarParaContatos(m.id);
  await detectarDuplicados(m.id);
  return escolhidos;
}
