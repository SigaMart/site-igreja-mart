// Stories do site: gravação (telas do painel e MCP) e limpeza do cache.
import { banco, executar } from './db';
import { lerAsset } from './midia';
import type { Slide, Story } from '../../scripts/stories/tipos';

/** Apaga o cache de /api/stories/ para as mudanças aparecerem na hora. */
export async function limparCacheStories(url: URL) {
  const cache = (globalThis as unknown as { caches?: { default: Cache } }).caches?.default;
  await cache?.delete(new Request(new URL('/api/stories/', url).href));
}

/** Cria (id 0) ou altera um story. `paginas` vazio = aparece em todo o site. */
export async function salvarStory(id: number, d: { titulo: string; slides: Slide[]; paginas: string[] }) {
  if (!d.titulo) throw new Error('Dê um nome ao story.');
  if (!Array.isArray(d.slides) || !d.slides.length) throw new Error('Adicione pelo menos uma tela.');
  // Capa (bolinha): a primeira foto do story; sem foto, a cor da primeira tela
  const capa = d.slides.find((s) => s.foto)?.foto || d.slides[0].fundo || '';
  // Uma página por linha (/cultos/, /devocionais/*)
  const paginas = [...new Set(d.paginas.map((p) => p.trim()).filter(Boolean)
    .map((p) => (p.startsWith('/') ? p : `/${p}`)).map((p) => (p.endsWith('/') || p.endsWith('*') ? p : `${p}/`)))].join('\n');
  if (id) await executar("UPDATE stories SET titulo = ?, capa = ?, slides = ?, paginas = ?, atualizado_em = datetime('now') WHERE id = ?", d.titulo, capa, JSON.stringify(d.slides), paginas, id);
  else id = Number((await executar('INSERT INTO stories (chave, titulo, capa, slides, paginas, ordem) VALUES (?, ?, ?, ?, ?, 999)', `s${Date.now().toString(36)}`, d.titulo, capa, JSON.stringify(d.slides), paginas)).meta.last_row_id);
  return id;
}

/** Traz para o painel os stories que já vêm com o site (os que já foram importados ficam como estão). */
export async function importarStoriesPadrao(url: URL) {
  const padrao = await lerAsset<Story[]>(url, '/dados/stories-padrao.json');
  const db = await banco();
  await db.batch(padrao.map((s, i) => db.prepare('INSERT OR IGNORE INTO stories (chave, titulo, capa, slides, ordem) VALUES (?,?,?,?,?)')
    .bind(s.id, s.titulo, s.capa, JSON.stringify(s.slides), i + 1)));
}
