// Correções de versículos (src/data/biblia-correcoes.json no GitHub): leitura e gravação para a tela da Bíblia e o MCP.
import type { Livro } from '../referencia';
import { gravar, ler } from './github';

const ARQUIVO = 'src/data/biblia-correcoes.json';
/** Conteúdo de /dados/biblia/<livro>.json: textos do último build e os originais do que já estava corrigido. */
export type LivroPublicado = { capitulos: string[][]; originais: Record<string, string> };

export async function lerCorrecoes(): Promise<{ correcoes: Record<string, string>; sha?: string }> {
  const arq = await ler(ARQUIVO);
  return arq ? { correcoes: JSON.parse(arq.texto), sha: arq.sha } : { correcoes: {} };
}

/** Texto do versículo antes de qualquer correção. */
export const textoOriginal = (d: LivroPublicado, cap: number, v: number) => d.originais[`${cap}/${v}`] ?? d.capitulos[cap - 1][v - 1];

/** Grava os textos informados (versículo -> texto). Voltar ao texto original desfaz a correção. Devolve quantos mudaram. */
export async function corrigirVersiculos(livro: Livro, cap: number, dados: LivroPublicado, novos: Map<number, string>) {
  const { correcoes, sha } = await lerCorrecoes();
  let mudou = 0;
  for (const [v, texto] of novos) {
    const novo = texto.replace(/\s+/g, ' ').trim();
    const original = textoOriginal(dados, cap, v);
    if (!novo || original === undefined) continue;
    const k = `${livro.slug}/${cap}/${v}`;
    if (novo === (correcoes[k] ?? original)) continue;
    mudou++;
    if (novo === original) delete correcoes[k];
    else correcoes[k] = novo;
  }
  if (mudou) {
    const ordenado = Object.fromEntries(Object.entries(correcoes).sort(([a], [b]) => a.localeCompare(b, 'pt', { numeric: true })));
    await gravar(ARQUIVO, JSON.stringify(ordenado, null, 2) + '\n', `Painel: corrige ${livro.nome} ${cap} (${mudou} versículo${mudou > 1 ? 's' : ''})`, sha);
  }
  return mudou;
}
