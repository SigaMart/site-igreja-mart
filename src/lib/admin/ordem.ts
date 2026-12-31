// Ordenação das listas do painel (stories, trechos de música e botões do link bio).
import { banco, todos } from './db';

const LISTAS = {
  stories: ['SELECT id FROM stories ORDER BY ordem, id', 'UPDATE stories SET ordem = ? WHERE id = ?'],
  musicas: ['SELECT id FROM musicas ORDER BY ordem, id', 'UPDATE musicas SET ordem = ? WHERE id = ?'],
  bio: ['SELECT id FROM links WHERE bio = 1 ORDER BY bio_ordem, id', 'UPDATE links SET bio_ordem = ? WHERE id = ?'],
} as const;
export type Lista = keyof typeof LISTAS;

const atuais = async (lista: Lista) => (await todos<{ id: number }>(LISTAS[lista][0])).map((x) => x.id);

/** Coloca os ids informados primeiro, nessa ordem; os que não foram citados continuam depois. */
export async function ordenar(lista: Lista, ids: number[]) {
  const tem = await atuais(lista);
  const nova = [...new Set([...ids.filter((id) => tem.includes(id)), ...tem])];
  if (!nova.length) return nova;
  const db = await banco();
  await db.batch(nova.map((id, i) => db.prepare(LISTAS[lista][1]).bind(i + 1, id)));
  return nova;
}

/** Troca um item com o vizinho de cima (-1) ou de baixo (1). */
export async function mover(lista: Lista, id: number, passo: -1 | 1) {
  const ids = await atuais(lista), i = ids.indexOf(id), j = i + passo;
  if (i >= 0 && j >= 0 && j < ids.length) [ids[i], ids[j]] = [ids[j], ids[i]];
  await ordenar(lista, ids);
}
