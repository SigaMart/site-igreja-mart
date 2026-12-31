// Nome dos grupos nas conversas. O provedor muitas vezes manda só "Group 1203…" na lista de conversas,
// então o nome vem da lista de grupos, guardada no KV (o WhatsApp limita quantas vezes dá para pedir).
import { env } from 'cloudflare:workers';
import { todos } from './db';
import { conversas, grupos, type Canal, type Conversa } from './whatsapp';

type Guardado = { em: number; nomes: Record<string, string> };
const HORA = 3600_000;
const semNome = (nome: string | null | undefined, jid: string) => !nome || nome === jid || /^(group|grupo)?\s*[\d-]{8,}(@g\.us)?$/i.test(nome.trim());

async function nomesDosGrupos(c: Canal, precisa: string[]): Promise<Record<string, string>> {
  const chave = `wa-grupos:${c.id}`;
  const salvo = await env.MIDIA.get<Guardado>(chave, 'json').catch(() => null), idade = Date.now() - (salvo?.em ?? 0);
  // Pede de novo a cada hora, ou antes se apareceu um grupo novo
  if (salvo && (idade < 5 * 60_000 || (idade < HORA && precisa.every((j) => salvo.nomes[j])))) return salvo.nomes;
  const lista = await grupos(c).catch((e) => { console.error('nomes dos grupos', e); return []; });
  const nomes = { ...salvo?.nomes, ...Object.fromEntries(lista.filter((g) => !semNome(g.nome, g.id)).map((g) => [g.id, g.nome])) };
  await env.MIDIA.put(chave, JSON.stringify({ em: Date.now(), nomes } satisfies Guardado)).catch(() => {});
  return nomes;
}

/** Conversas com o nome certo dos grupos. A busca também acha grupos pelo nome. */
export async function conversasComNomes(c: Canal, busca = '', offset = 0): Promise<{ lista: Conversa[]; total: number }> {
  const r = await conversas(c, busca, offset), jids = r.lista.filter((x) => x.grupo).map((x) => x.jid);
  if (!jids.length && !busca) return r;
  const nomes = await nomesDosGrupos(c, jids);
  const faltam = jids.filter((j) => !nomes[j]);
  if (faltam.length) {
    // Grupo que o provedor não listou: usa o nome de um envio já feito para ele
    const usados = await todos<{ destino: string; nome: string }>(`SELECT destino, MAX(nome) nome FROM envio_destinos WHERE destino IN (${faltam.map(() => '?').join(',')}) AND nome IS NOT NULL GROUP BY destino`, ...faltam);
    for (const u of usados) if (!semNome(u.nome, u.destino)) nomes[u.destino] = u.nome;
  }
  const lista = r.lista.map((x) => !x.grupo ? x : { ...x, nome: nomes[x.jid] ?? (semNome(x.nome, x.jid) ? 'Grupo sem nome' : x.nome) });
  if (busca && !offset) {
    const simples = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(), q = simples(busca);
    for (const [jid, nome] of Object.entries(nomes)) if (simples(nome).includes(q) && !lista.some((x) => x.jid === jid)) { lista.push({ jid, nome, quando: null, grupo: true }); r.total++; }
  }
  return { lista, total: r.total };
}
