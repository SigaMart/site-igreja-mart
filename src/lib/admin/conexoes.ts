// Conexões entre os membros: quem está ligado a quem, famílias e quem está mais afastado.
// Usa só o que está nos cadastros (família, amigos, relação com a igreja e interesses). Não mede presença nos cultos.
import { todos } from './db';
import { lerLista, nomeCompleto, TEM_FOTO, type Membro } from './membros';
import { idade, nomeParentesco } from '../membros';

export type Pessoa = Pick<Membro, 'id' | 'nome' | 'sobrenome' | 'telefone' | 'sexo' | 'estado_civil' | 'nascimento' | 'relacao' | 'bairro' | 'cidade' | 'como_conheceu' | 'quer_batizar' | 'batizado' | 'status' | 'pendente' | 'criado_em' | 'chefe_familia' | 'cargo'>
  & { tem_foto: number; interesses: string[]; idade: number | null };
/** ab: o que "b" é de "a" (ex.: "Mãe"); ba: o que "a" é de "b". */
export type Ligacao = { a: number; b: number; ab: string; ba: string; amigo: boolean };

export async function carregarConexoes() {
  const linhas = await todos<Omit<Pessoa, 'interesses' | 'idade'> & { interesses: string }>(
    `SELECT m.id, m.nome, m.sobrenome, m.telefone, m.sexo, m.estado_civil, m.nascimento, m.relacao, m.bairro, m.cidade, m.como_conheceu, m.quer_batizar, m.batizado,
      m.status, m.pendente, m.criado_em, m.chefe_familia, m.cargo, m.interesses, ${TEM_FOTO} tem_foto
     FROM membros m WHERE m.status != 'arquivado' ORDER BY m.nome COLLATE NOCASE, m.sobrenome COLLATE NOCASE`);
  const pessoas: Pessoa[] = linhas.map((m) => ({ ...m, interesses: lerLista(m.interesses), idade: idade(m.nascimento) }));
  const porId = new Map(pessoas.map((p) => [p.id, p]));

  // Cada ligação está gravada nos dois sentidos: aqui vira uma só
  const pares = new Map<string, Ligacao>();
  for (const v of await todos<{ membro_id: number; parente_id: number; parentesco: string }>('SELECT membro_id, parente_id, parentesco FROM membros_vinculos')) {
    const de = porId.get(v.membro_id), para = porId.get(v.parente_id);
    if (!de || !para || de === para) continue;
    const a = Math.min(de.id, para.id), b = Math.max(de.id, para.id), k = `${a}-${b}`;
    const l = pares.get(k) ?? { a, b, ab: '', ba: '', amigo: v.parentesco === 'Amigo(a)' };
    l[de.id === a ? 'ab' : 'ba'] = nomeParentesco(v.parentesco, para.sexo);
    pares.set(k, l);
  }
  const ligacoes = [...pares.values()];
  const grau = new Map(pessoas.map((p) => [p.id, 0]));
  for (const l of ligacoes) for (const x of [l.a, l.b]) grau.set(x, grau.get(x)! + 1);

  // Famílias: pessoas unidas por parentesco, direto ou através de um parente
  const raiz = new Map(pessoas.map((p) => [p.id, p.id]));
  const achar = (x: number): number => { while (raiz.get(x) !== x) { raiz.set(x, raiz.get(raiz.get(x)!)!); x = raiz.get(x)!; } return x; };
  for (const l of ligacoes) if (!l.amigo) raiz.set(achar(l.a), achar(l.b));
  const grupos = new Map<number, Pessoa[]>();
  for (const p of pessoas) { const r = achar(p.id); grupos.set(r, [...(grupos.get(r) ?? []), p]); }
  const familias = [...grupos].filter(([, g]) => g.length > 1).map(([r, g]) => ({
    pessoas: [...g].sort((x, y) => y.chefe_familia - x.chefe_familia || (y.idade ?? -1) - (x.idade ?? -1)),
    temChefe: g.some((p) => p.chefe_familia),
    amizades: ligacoes.filter((l) => l.amigo && (achar(l.a) === r) !== (achar(l.b) === r)).length,
  })).sort((x, y) => x.amizades - y.amizades || y.pessoas.length - x.pessoas.length);

  // Sinais de afastamento: os dois primeiros colocam a pessoa na lista, os outros só ajudam a entender
  const afastados = pessoas.map((p) => {
    const sinais: string[] = [];
    let peso = 0;
    if (!grau.get(p.id)) { sinais.push('Sem ligação com ninguém'); peso += 3; }
    if (p.relacao === 'Não frequenta') { sinais.push('Não frequenta'); peso += 2; }
    if (!peso) return null;
    if (p.relacao === 'Visitante') { sinais.push('Visitante'); peso += 1; }
    if (!p.interesses.length && (p.idade === null || p.idade >= 12)) { sinais.push('Nenhum interesse informado'); peso += 1; }
    return { pessoa: p, sinais, peso };
  }).filter((x) => x !== null).sort((x, y) => y.peso - x.peso);

  return { pessoas, ligacoes, grau, familias, afastados };
}

export const tituloFamilia = (g: Pessoa[]) => `${nomeCompleto(g[0])} e mais ${g.length - 1}`;

/** Quem faz aniversário de hoje (AAAA-MM-DD, em Brasília) até daqui a `dias`. */
export function aniversariantes(pessoas: Pessoa[], hoje: string, dias: number) {
  const ano = Number(hoje.slice(0, 4)), inicio = Date.parse(`${hoje}T00:00:00Z`);
  return pessoas.filter((p) => p.nascimento).map((p) => {
    const [a, m, d] = p.nascimento.split('-').map(Number);
    // 29 de fevereiro cai em 1º de março nos anos comuns
    let quando = Date.UTC(ano, m - 1, d);
    if (quando < inicio) quando = Date.UTC(ano + 1, m - 1, d);
    const data = new Date(quando);
    return { p, dias: Math.round((quando - inicio) / 86_400_000), faz: data.getUTCFullYear() - a, data: data.toISOString().slice(5, 10).split('-').reverse().join('/') };
  }).filter((x) => x.dias <= dias && x.faz > 0).sort((a, b) => a.dias - b.dias);
}
