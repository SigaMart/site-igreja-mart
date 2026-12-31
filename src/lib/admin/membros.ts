// Cadastro de membros no banco: gravação sem duplicar, parentes, junção de cadastros e aviso ao módulo de Contatos.
import { banco, todos, um, executar, normalizarTelefone } from './db';
import {
  CAMPOS, NOMES_CAMPOS, OPCOES, PARENTESCOS, MAX_INTERESSES, TERMOS_VERSAO,
  compararNomes, lerNascimento, limpar, nomeParentesco, telefoneValido, type Campo, type Dados,
} from '../membros';

export type Membro = Record<Campo, string> & {
  id: number; interesses: string; anotacao: string; status: 'novo' | 'confirmado' | 'arquivado'; origem: string;
  aceita_avisos: number; chefe_familia: number; cargo: string; termos_versao: string | null; termos_em: string | null; pendente: string | null; criado_em: string; atualizado_em: string;
};
export type Parente = { id: number; nome: string; sobrenome: string; parentesco: string; status: string };

export const STATUS = {
  novo: ['Novo', 'bg-laranja-50 text-laranja-700'],
  confirmado: ['Confirmado', 'bg-green-50 text-green-700'],
  arquivado: ['Arquivado', 'bg-tinta/5 text-tinta-suave'],
} as const;

export const nomeCompleto = (m: { nome: string; sobrenome: string }) => `${m.nome} ${m.sobrenome}`.trim();
export const lerLista = (s: string | null): string[] => { try { const l = JSON.parse(s || '[]'); return Array.isArray(l) ? l : []; } catch { return []; } };
export const lerPendente = (s: string | null): Partial<Record<Campo | 'interesses' | 'aceita_avisos' | 'foto', string>> => { try { return JSON.parse(s || '{}') ?? {}; } catch { return {}; } };

export const TEM_FOTO = "EXISTS (SELECT 1 FROM membros_fotos f WHERE f.membro_id = m.id AND f.foto != '')";
const NOME_VALIDO = /^\p{L}[\p{L}\p{M}\s'’.-]*$/u;

/** Confere e limpa os campos recebidos. Lança Error com uma mensagem para a pessoa quando algo está errado. */
export function validar(bruto: Record<string, unknown>, exigirTelefone: boolean): Dados {
  const d = Object.fromEntries(NOMES_CAMPOS.map((c) => [c, limpar(bruto[c], CAMPOS[c][1])])) as unknown as Dados;
  if (d.nome.length < 2 || !NOME_VALIDO.test(d.nome)) throw new Error('Confira o primeiro nome.');
  if (d.sobrenome.length < 2 || !NOME_VALIDO.test(d.sobrenome)) throw new Error(`Confira o último nome de ${d.nome}.`);
  const digitado = d.telefone;
  d.telefone = normalizarTelefone(digitado);
  if (d.telefone ? !telefoneValido(d.telefone, digitado) : exigirTelefone) throw new Error(`Confira o telefone de ${d.nome}, com DDD.`);
  if (d.email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(d.email)) throw new Error(`Confira o e-mail de ${d.nome}.`);
  d.email = d.email.toLowerCase();
  if (d.nascimento && !(d.nascimento = lerNascimento(d.nascimento))) throw new Error(`Confira a data de nascimento de ${d.nome}.`);
  for (const [c, lista] of Object.entries(OPCOES)) if (!(lista as readonly string[]).includes(d[c as Campo])) d[c as Campo] = '';
  if (d.batizado !== 'Não') d.quer_batizar = '';
  const vistos = new Set<string>();
  d.interesses = (Array.isArray(bruto.interesses) ? bruto.interesses : []).slice(0, 100).map((x) => limpar(x, 60))
    .filter((x) => x && !vistos.has(x.toLowerCase()) && vistos.add(x.toLowerCase())).slice(0, MAX_INTERESSES);
  return d;
}

// ---------- Reconhecer quem já está cadastrado

type Resumo = Pick<Membro, 'id' | 'nome' | 'sobrenome' | 'telefone' | 'email' | 'nascimento'>;

async function carregarBase() {
  const pessoas = await todos<Resumo>("SELECT id, nome, sobrenome, telefone, email, nascimento FROM membros WHERE status != 'arquivado'");
  const vinculos = new Map<number, Set<number>>(), parentes = new Map<number, Set<number>>();
  for (const v of await todos<{ membro_id: number; parente_id: number; parentesco: string }>('SELECT membro_id, parente_id, parentesco FROM membros_vinculos')) {
    for (const mapa of v.parentesco === 'Amigo(a)' ? [vinculos] : [vinculos, parentes]) {
      if (!mapa.has(v.membro_id)) mapa.set(v.membro_id, new Set());
      mapa.get(v.membro_id)!.add(v.parente_id);
    }
  }
  /** Pessoas ligadas e os parentes dos parentes (mãe e filho ligados pelo pai, por exemplo). A família de um amigo não conta. */
  const familia = (id: number) => {
    const f = new Set(vinculos.get(id));
    for (const p of parentes.get(id) ?? []) for (const q of parentes.get(p) ?? []) f.add(q);
    f.delete(id);
    return f;
  };
  return { pessoas, familia };
}
type Base = Awaited<ReturnType<typeof carregarBase>>;

const divergem = (a: string, b: string) => !!a && !!b && a !== b;
const coincidem = (a: string, b: string) => !!a && a === b;

/**
 * Procura a pessoa entre os cadastrados. Só reconhece com o nome batendo E mais uma confirmação
 * (telefone, e-mail, nascimento ou família em comum): nome igual sozinho pode ser outra pessoa.
 */
function reconhecer(base: Base, d: Dados, usados: Set<number>, daFamilia: (p: Resumo) => boolean) {
  return base.pessoas.find((p) => !usados.has(p.id) && compararNomes(nomeCompleto(p), nomeCompleto(d)) === 'mesmo'
    && !divergem(p.nascimento, d.nascimento)
    && (coincidem(p.telefone, d.telefone) || coincidem(p.email, d.email) || coincidem(p.nascimento, d.nascimento) || daFamilia(p)));
}

/** Compara uma pessoa com todas as outras e anota os pares que a equipe precisa conferir. */
export async function detectarDuplicados(id: number, base?: Base) {
  const b = base ?? (await carregarBase());
  const eu = b.pessoas.find((p) => p.id === id);
  if (!eu) return;
  const familia = b.familia(id);
  const db = await banco();
  const novos: D1PreparedStatement[] = [];
  for (const p of b.pessoas) {
    if (p.id === id || familia.has(p.id)) continue;
    const nomes = compararNomes(nomeCompleto(p), nomeCompleto(eu));
    const tel = coincidem(p.telefone, eu.telefone), mail = coincidem(p.email, eu.email), nasc = coincidem(p.nascimento, eu.nascimento);
    let motivo = '';
    if (nomes === 'mesmo') motivo = divergem(p.nascimento, eu.nascimento) ? 'Mesmo nome, nascimentos diferentes' : 'Mesmo nome';
    else if (nomes === 'parecido' && (tel || mail || nasc)) motivo = `Nome parecido e mesmo ${tel ? 'telefone' : mail ? 'e-mail' : 'nascimento'}`;
    else if (tel || mail) motivo = `Mesmo ${tel ? 'telefone' : 'e-mail'}: podem ser da mesma família`;
    if (motivo) novos.push(db.prepare('INSERT OR IGNORE INTO membros_duplicados (a_id, b_id, motivo) VALUES (?, ?, ?)').bind(Math.min(p.id, id), Math.max(p.id, id), motivo));
  }
  for (let i = 0; i < novos.length; i += 50) await db.batch(novos.slice(i, i + 50));
}

// ---------- Gravação

export const historico = (membroId: number, quem: string, texto: string) =>
  executar('INSERT INTO membros_historico (membro_id, quem, texto) VALUES (?, ?, ?)', membroId, quem, texto);

export async function inserir(d: Dados, extra: { origem: string; status?: string; avisos?: number; termos?: boolean; anotacao?: string }) {
  const r = await executar(
    `INSERT INTO membros (${NOMES_CAMPOS.join(', ')}, interesses, origem, status, aceita_avisos, anotacao, termos_versao, termos_em)
     VALUES (${NOMES_CAMPOS.map(() => '?').join(', ')}, ?, ?, ?, ?, ?, ?, ?)`,
    ...NOMES_CAMPOS.map((c) => d[c]), JSON.stringify(d.interesses), extra.origem, extra.status ?? 'novo', extra.avisos ?? 0, extra.anotacao ?? '',
    extra.termos ? TERMOS_VERSAO : null, extra.termos ? new Date().toISOString() : null);
  return Number(r.meta.last_row_id);
}

/** Liga duas pessoas nos dois sentidos: "parente" é [parentesco] de "membro". */
export async function vincular(membroId: number, parenteId: number, parentesco: string) {
  if (membroId === parenteId || !PARENTESCOS[parentesco]) return;
  const db = await banco();
  const sql = 'INSERT INTO membros_vinculos (membro_id, parente_id, parentesco) VALUES (?, ?, ?) ON CONFLICT(membro_id, parente_id) DO UPDATE SET parentesco = excluded.parentesco';
  await db.batch([
    db.prepare(sql).bind(membroId, parenteId, parentesco),
    db.prepare(sql).bind(parenteId, membroId, PARENTESCOS[parentesco]),
  ]);
}

/**
 * Completa um cadastro que já existia com o que chegou pelo formulário, sem nunca apagar nem trocar nada sozinho:
 * o formulário é aberto, então o que diverge (ou qualquer mudança em cadastro já confirmado) espera a equipe aprovar.
 */
async function completar(id: number, d: Dados, quem: string, opc: { avisos?: number; termos?: boolean; continuacao?: boolean }) {
  const m = (await um<Membro>('SELECT * FROM membros WHERE id = ?', id))!;
  const direto: Record<string, string | number> = {};
  const pendente = lerPendente(m.pendente);
  const espera: string[] = [];
  const mudar = (c: Campo | 'interesses' | 'aceita_avisos', valor: string, vazio: boolean, rotulo: string) => {
    if (vazio && m.status === 'novo') direto[c] = c === 'aceita_avisos' ? 1 : valor;
    else if (pendente[c] !== valor) { pendente[c] = valor; espera.push(rotulo); }
  };
  for (const c of NOMES_CAMPOS) {
    if (!d[c] || d[c] === m[c]) continue;
    // Nome mais curto que o já gravado não é novidade ("Rafael Barros" x "Rafael Ananias Barros")
    if (c === 'nome' || c === 'sobrenome') { if (nomeCompleto(d).length <= nomeCompleto(m).length) continue; }
    mudar(c, d[c], !m[c], CAMPOS[c][0]);
  }
  const antes = lerLista(m.interesses);
  const novos = d.interesses.filter((x) => !antes.some((y) => y.toLowerCase() === x.toLowerCase()));
  if (novos.length) mudar('interesses', JSON.stringify([...antes, ...novos]), true, 'Interesses');
  if (opc.avisos && !m.aceita_avisos) mudar('aceita_avisos', '1', true, 'Receber avisos');
  if (opc.termos) { direto.termos_versao = TERMOS_VERSAO; direto.termos_em = new Date().toISOString(); }

  const colunas = Object.keys(direto);
  await executar(`UPDATE membros SET ${colunas.map((c) => `${c} = ?, `).join('')}pendente = ?, atualizado_em = datetime('now') WHERE id = ?`,
    ...Object.values(direto), Object.keys(pendente).length ? JSON.stringify(pendente) : null, id);
  const feitos = colunas.filter((c) => !c.startsWith('termos')).map((c) => (c in CAMPOS ? CAMPOS[c as Campo][0] : c === 'interesses' ? 'Interesses' : 'Receber avisos'));
  // Etapa seguinte do mesmo formulário, sem novidade: não enche o histórico
  if (opc.continuacao && !feitos.length && !espera.length) return;
  await historico(id, quem, [
    feitos.length ? `Completou: ${feitos.join(', ')}.` : '',
    espera.length ? `Aguardando aprovação: ${espera.join(', ')}.` : '',
  ].filter(Boolean).join(' ') || 'Enviou o cadastro de novo, sem novidades.');
}

/** A pessoa voltou e corrigiu o que ela mesma acabou de enviar: vale o que está no formulário agora. */
async function regravar(id: number, d: Dados, avisos: boolean) {
  await executar(`UPDATE membros SET ${NOMES_CAMPOS.map((c) => `${c} = ?`).join(', ')}, interesses = ?, aceita_avisos = ?, atualizado_em = datetime('now') WHERE id = ? AND status = 'novo'`,
    ...NOMES_CAMPOS.map((c) => d[c]), JSON.stringify(d.interesses), avisos ? 1 : 0, id);
  // Os avisos de duplicado são refeitos com os dados corrigidos
  await executar("DELETE FROM membros_duplicados WHERE status = 'aberto' AND (a_id = ? OR b_id = ?)", id, id);
}

/**
 * Foto que veio do formulário ('' = a pessoa tirou a foto que tinha escolhido).
 * Como os outros dados: preenche o que está vazio em cadastro novo; o resto espera a equipe aprovar.
 */
export async function receberFoto(id: number, criadoAgora: boolean, foto: string) {
  const m = await um<{ status: string; pendente: string | null; foto: string | null }>('SELECT m.status, m.pendente, f.foto FROM membros m LEFT JOIN membros_fotos f ON f.membro_id = m.id WHERE m.id = ?', id);
  if (!m) return;
  const direto = m.status === 'novo' && (criadoAgora || !m.foto);
  if (!foto) { if (direto && criadoAgora) await executar('DELETE FROM membros_fotos WHERE membro_id = ?', id); return; }
  if (direto) return gravarFoto(id, foto);
  await executar('INSERT INTO membros_fotos (membro_id, nova) VALUES (?, ?) ON CONFLICT(membro_id) DO UPDATE SET nova = excluded.nova', id, foto);
  await executar('UPDATE membros SET pendente = ? WHERE id = ?', JSON.stringify({ ...lerPendente(m.pendente), foto: '1' }), id);
  await historico(id, 'Formulário (a própria pessoa)', 'Aguardando aprovação: Foto.');
}
export async function gravarFoto(id: number, foto: string) {
  await executar("INSERT INTO membros_fotos (membro_id, foto) VALUES (?, ?) ON CONFLICT(membro_id) DO UPDATE SET foto = excluded.foto, atualizado_em = datetime('now')", id, foto);
}

/** Descarta o cadastro criado há pouco pelo formulário quando se descobre que a pessoa já tinha outro. */
async function trocarPor(id: number, existente: number) {
  await executar('UPDATE OR IGNORE membros_vinculos SET membro_id = ? WHERE membro_id = ? AND parente_id != ?', existente, id, existente);
  await executar('UPDATE OR IGNORE membros_vinculos SET parente_id = ? WHERE parente_id = ? AND membro_id != ?', existente, id, existente);
  const f = await um<{ foto: string }>('SELECT foto FROM membros_fotos WHERE membro_id = ?', id);
  if (f?.foto) await receberFoto(existente, false, f.foto);
  await excluirMembro(id);
}

/** Cadastro que este formulário já está preenchendo. "novo": foi o próprio formulário que criou. */
export type EmAndamento = { id: number; novo: boolean };

/**
 * Grava uma etapa do formulário público, aproveitando cadastros que já existem.
 * Cada etapa traz tudo o que foi preenchido até ali; os familiares só entram na última (final).
 */
export async function registrarFormulario(titular: Dados, familiares: (Dados & { parentesco: string })[], avisos: boolean, anterior: EmAndamento | null, final: boolean): Promise<EmAndamento> {
  const base = await carregarBase();
  const porId = new Map(base.pessoas.map((p) => [p.id, p]));
  const usados = new Set<number>();
  // Excluído, arquivado ou juntado pela equipe no meio do preenchimento: procura de novo
  const atual = anterior && porId.has(anterior.id) ? anterior : null;
  const opc = { avisos: avisos ? 1 : 0, termos: true, continuacao: !!atual };

  // O filho já cadastrado pelo pai é reconhecido se o filho também informar o pai (ou vice-versa)
  const parenteEmComum = (p: Resumo) => [...base.familia(p.id)].some((x) => {
    const parente = porId.get(x);
    return !!parente && familiares.some((f) => compararNomes(nomeCompleto(parente), nomeCompleto(f)) === 'mesmo' && !divergem(parente.nascimento, f.nascimento));
  });
  const meu = atual?.novo && (await um<{ status: string }>('SELECT status FROM membros WHERE id = ?', atual.id))?.status === 'novo';
  if (atual) usados.add(atual.id);
  // O e-mail e a família só chegam nas etapas seguintes e podem revelar um cadastro que já existia
  const achado = !atual || meu ? reconhecer(base, titular, usados, parenteEmComum) : undefined;
  let id: number, novo = false;
  if (achado) {
    id = achado.id;
    await completar(id, titular, 'Formulário (a própria pessoa)', opc);
    if (atual) await trocarPor(atual.id, id);
  } else if (atual) {
    id = atual.id; novo = atual.novo;
    if (meu) await regravar(id, titular, avisos);
    else await completar(id, titular, 'Formulário (a própria pessoa)', opc);
  } else {
    id = await inserir(titular, { origem: 'formulário', avisos: avisos ? 1 : 0, termos: true });
    novo = true;
    await historico(id, 'Formulário', 'Cadastro iniciado pela própria pessoa.');
  }
  if (final) await historico(id, 'Formulário', 'Cadastro concluído: a pessoa passou por todas as etapas.');
  usados.add(id);

  const familia = base.familia(id);
  const tocados = [id];
  for (const f of familiares) {
    const existe = reconhecer(base, f, usados, (p) => familia.has(p.id));
    let fid: number;
    if (existe) {
      fid = existe.id;
      await completar(fid, f, `Formulário de ${nomeCompleto(titular)}`, {});
    } else {
      fid = await inserir(f, { origem: 'familiar' });
      await historico(fid, 'Formulário', `Cadastrado por ${nomeCompleto(titular)} (${f.parentesco}).`);
    }
    usados.add(fid);
    // Um vínculo que já existe não é trocado pelo formulário
    if (!(await um('SELECT 1 FROM membros_vinculos WHERE membro_id = ? AND parente_id = ?', id, fid))) await vincular(id, fid, f.parentesco);
    tocados.push(fid);
  }
  const depois = await carregarBase();
  for (const t of tocados) await detectarDuplicados(t, depois);
  return { id, novo };
}

/** Junta dois cadastros da mesma pessoa: fica o "manter", completado com o que só o outro tinha. */
export async function juntar(manter: number, remover: number, quem: string) {
  if (manter === remover) return false;
  const a = await um<Membro>('SELECT * FROM membros WHERE id = ?', manter);
  const b = await um<Membro>('SELECT * FROM membros WHERE id = ?', remover);
  if (!a || !b) return false;
  const interesses = [...lerLista(a.interesses)];
  for (const x of lerLista(b.interesses)) if (!interesses.some((y) => y.toLowerCase() === x.toLowerCase())) interesses.push(x);
  // O que era diferente não se perde: fica no histórico
  const diferentes = NOMES_CAMPOS.filter((c) => a[c] && b[c] && a[c] !== b[c]).map((c) => `${CAMPOS[c][0]}: ${b[c]}`);
  if (a.cargo && b.cargo && a.cargo !== b.cargo) diferentes.push(`Cargo: ${b.cargo}`);
  const pendB = lerPendente(b.pendente);
  // A foto à espera de aprovação só vai junto se o cadastro que fica não tiver foto própria
  if (await um('SELECT 1 FROM membros_fotos WHERE membro_id = ?', manter)) delete pendB.foto;
  const pendente = { ...pendB, ...lerPendente(a.pendente) };
  const db = await banco();
  await db.batch([
    db.prepare(`UPDATE membros SET ${NOMES_CAMPOS.map((c) => `${c} = ?`).join(', ')}, interesses = ?, anotacao = ?, status = ?, aceita_avisos = ?, chefe_familia = ?, cargo = ?, termos_versao = ?, termos_em = ?, pendente = ?, atualizado_em = datetime('now') WHERE id = ?`)
      .bind(...NOMES_CAMPOS.map((c) => a[c] || b[c]), JSON.stringify(interesses), [a.anotacao, b.anotacao].filter(Boolean).join('\n'),
        a.status === 'confirmado' || b.status === 'confirmado' ? 'confirmado' : a.status, a.aceita_avisos || b.aceita_avisos ? 1 : 0, a.chefe_familia || b.chefe_familia ? 1 : 0, a.cargo || b.cargo,
        a.termos_versao ?? b.termos_versao, a.termos_em ?? b.termos_em, Object.keys(pendente).length ? JSON.stringify(pendente) : null, manter),
    db.prepare('UPDATE OR IGNORE membros_vinculos SET membro_id = ? WHERE membro_id = ?').bind(manter, remover),
    db.prepare('UPDATE OR IGNORE membros_vinculos SET parente_id = ? WHERE parente_id = ?').bind(manter, remover),
    db.prepare('DELETE FROM membros_vinculos WHERE membro_id = ? OR parente_id = ? OR membro_id = parente_id').bind(remover, remover),
    db.prepare('UPDATE membros_historico SET membro_id = ? WHERE membro_id = ?').bind(manter, remover),
    db.prepare('DELETE FROM membros_duplicados WHERE a_id = ? OR b_id = ?').bind(remover, remover),
    db.prepare('UPDATE OR IGNORE membros_fotos SET membro_id = ? WHERE membro_id = ?').bind(manter, remover),
    db.prepare("UPDATE membros_fotos SET foto = COALESCE((SELECT foto FROM membros_fotos WHERE membro_id = ?), '') WHERE membro_id = ? AND foto = ''").bind(remover, manter),
    db.prepare('DELETE FROM membros_fotos WHERE membro_id = ?').bind(remover),
    db.prepare('DELETE FROM membros WHERE id = ?').bind(remover),
    db.prepare('INSERT INTO membros_historico (membro_id, quem, texto) VALUES (?, ?, ?)').bind(manter, quem,
      `Juntou com outro cadastro de ${nomeCompleto(b)}.${diferentes.length ? ` Dados diferentes que estavam no outro: ${diferentes.join('; ')}.` : ''}`),
  ]);
  await detectarDuplicados(manter);
  return true;
}

export async function excluirMembro(id: number) {
  const db = await banco();
  await db.batch([
    db.prepare('DELETE FROM membros_vinculos WHERE membro_id = ? OR parente_id = ?').bind(id, id),
    db.prepare('DELETE FROM membros_duplicados WHERE a_id = ? OR b_id = ?').bind(id, id),
    db.prepare('DELETE FROM membros_historico WHERE membro_id = ?').bind(id),
    db.prepare('DELETE FROM membros_fotos WHERE membro_id = ?').bind(id),
    db.prepare('DELETE FROM membros WHERE id = ?').bind(id),
  ]);
}

export const parentesDe = async (id: number) => (await todos<Parente & { sexo: string; tem_foto: number }>(
  `SELECT m.id, m.nome, m.sobrenome, m.status, m.sexo, v.parentesco, ${TEM_FOTO} tem_foto FROM membros_vinculos v JOIN membros m ON m.id = v.parente_id WHERE v.membro_id = ? ORDER BY m.nome`, id))
  .map((p) => ({ ...p, parentesco: nomeParentesco(p.parentesco, p.sexo) }));

/** Pares em aberto, sem contar os que têm alguém arquivado. */
export const SQL_DUPLICADOS = `FROM membros_duplicados d JOIN membros a ON a.id = d.a_id JOIN membros b ON b.id = d.b_id
  WHERE d.status = 'aberto' AND a.status != 'arquivado' AND b.status != 'arquivado'`;

/**
 * Membro confirmado que aceita avisos entra em Contatos com a etiqueta "membros" (para os envios de WhatsApp).
 * Se o contato já existia, só ganha a etiqueta: quem pediu para não receber continua sem receber.
 */
export async function levarParaContatos(id: number) {
  const m = await um<Membro>("SELECT * FROM membros WHERE id = ? AND status = 'confirmado' AND aceita_avisos = 1 AND telefone != ''", id);
  if (!m) return;
  const c = await um<{ id: number; tags: string }>('SELECT id, tags FROM contatos WHERE telefone = ?', m.telefone);
  if (!c) await executar("INSERT INTO contatos (nome, telefone, email, tags, origem) VALUES (?, ?, ?, 'membros', 'cadastro')", nomeCompleto(m), m.telefone, m.email);
  else if (!(c.tags ?? '').split(',').includes('membros')) await executar('UPDATE contatos SET tags = ? WHERE id = ?', [c.tags, 'membros'].filter(Boolean).join(','), c.id);
}

/** Lista do painel e da planilha, conforme os filtros da página (status, q, relacao, cargo, interesse). */
export async function filtrarMembros(p: URLSearchParams, limite = 500) {
  const status = p.get('status') ?? '', q = p.get('q')?.trim() ?? '', relacao = p.get('relacao') ?? '', interesse = p.get('interesse') ?? '', cargo = p.get('cargo') ?? '';
  const cond: string[] = [], params: unknown[] = [];
  if (status === 'pendente') cond.push("m.pendente IS NOT NULL AND m.status != 'arquivado'");
  else if (status === 'chefe') cond.push("m.chefe_familia = 1 AND m.status != 'arquivado'");
  else if (Object.hasOwn(STATUS, status)) { cond.push('m.status = ?'); params.push(status); }
  else cond.push("m.status != 'arquivado'");
  if (relacao) { cond.push('m.relacao = ?'); params.push(relacao); }
  if (cargo === '*') cond.push("m.cargo != ''");
  else if (cargo) { cond.push('m.cargo = ?'); params.push(cargo); }
  if (interesse) { cond.push('EXISTS (SELECT 1 FROM json_each(m.interesses) WHERE value = ?)'); params.push(interesse); }
  let lista = await todos<Membro & { familia: number; tem_foto: number }>(
    `SELECT m.*, (SELECT COUNT(*) FROM membros_vinculos v WHERE v.membro_id = m.id AND v.parentesco != 'Amigo(a)') familia, ${TEM_FOTO} tem_foto FROM membros m WHERE ${cond.join(' AND ')} ORDER BY m.nome COLLATE NOCASE, m.sobrenome COLLATE NOCASE`, ...params);
  // A busca é feita aqui para ignorar acentos ("Jose" encontra "José"), o que o banco não faz
  if (q) {
    const simples = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const alvo = simples(q), num = q.replace(/\D/g, '');
    lista = lista.filter((m) => simples(nomeCompleto(m)).includes(alvo) || m.email.includes(alvo) || (num.length >= 4 && m.telefone.includes(num)));
  }
  return lista.slice(0, limite);
}
