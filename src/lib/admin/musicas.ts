// Estúdio de músicas: gravação dos áudios brutos e dos trechos (tela do painel e MCP).
import { executar, um } from './db';
import { apagarMidia, guardarMidia } from './midia';

export type Audio = { id: number; titulo: string; artista: string | null; chave: string; mime: string; duracao: number };

/** A lista do site fica 1 minuto em cache: limpa para a mudança aparecer na hora. */
export async function limparCacheMusicas(url: URL) {
  await (globalThis as unknown as { caches?: { default: Cache } }).caches?.default.delete(new URL('/api/musicas/', url).href).catch(() => {});
}

export async function guardarAudio(arq: File, d: { titulo: string; artista: string; duracao: number }) {
  if (!arq.type.startsWith('audio/')) throw new Error('O arquivo precisa ser de áudio (MP3 ou M4A).');
  const m = await guardarMidia(arq);
  const titulo = d.titulo || arq.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
  const r = await executar('INSERT INTO audios (titulo, artista, chave, mime, duracao) VALUES (?, ?, ?, ?, ?)', titulo, d.artista, m.chave, m.mime, d.duracao);
  return Number(r.meta.last_row_id);
}

export async function salvarAudio(id: number, titulo: string, artista: string) {
  await executar('UPDATE audios SET titulo = ?, artista = ? WHERE id = ?', titulo || 'Sem título', artista, id);
  await executar('UPDATE musicas SET artista = ? WHERE audio_id = ?', artista, id);
}

/** Exclui o áudio, os trechos dele e o arquivo. */
export async function excluirAudio(id: number) {
  const a = await um<Audio>('SELECT * FROM audios WHERE id = ?', id);
  await executar('DELETE FROM musicas WHERE audio_id = ?', id);
  await executar('DELETE FROM audios WHERE id = ?', id);
  await apagarMidia(a?.chave);
}

/** Cria (id 0) ou altera um trecho. Início e fim em segundos; fim 0 = até o final. */
export async function salvarTrecho(id: number, audioId: number, d: { titulo: string; inicio: number; fim: number; ativo: boolean }) {
  const fim = d.fim && d.fim <= d.inicio ? 0 : d.fim;
  if (id) {
    await executar('UPDATE musicas SET titulo = ?, inicio = ?, fim = ?, ativo = ? WHERE id = ?', d.titulo || 'Sem título', d.inicio, fim, d.ativo ? 1 : 0, id);
    return id;
  }
  const a = await um<Audio>('SELECT * FROM audios WHERE id = ?', audioId);
  if (!a) throw new Error('Áudio não encontrado.');
  return Number((await executar('INSERT INTO musicas (audio_id, titulo, artista, chave, mime, inicio, fim, ativo, ordem) VALUES (?, ?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(ordem), 0) + 1 FROM musicas))',
    a.id, d.titulo || a.titulo, a.artista ?? '', a.chave, a.mime, d.inicio, fim, d.ativo ? 1 : 0)).meta.last_row_id);
}
