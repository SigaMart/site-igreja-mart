// Dados e cores dos gráficos do dashboard.
export type Item = { nome: string; n: number };
export const SEM_RESPOSTA = 'Não informado';

/** Cores conferidas para daltonismo e contraste com o branco. A cor segue a posição da opção na lista, não a quantidade. */
export const CORES = ['#dd6d00', '#2a78d6', '#1a9c74', '#8b5cc9', '#d6457f'];
export const CINZA = '#cfc6bf';
export const corDe = (opcoes: readonly string[], nome: string) => { const i = opcoes.indexOf(nome); return i < 0 ? CINZA : CORES[i % CORES.length]; };

export const porcento = (n: number, total: number) => (n && n / total < 0.01 ? 'menos de 1%' : `${Math.round((n / Math.max(1, total)) * 100)}%`);

/** Reparte `partes` quadradinhos na proporção dos itens, sem sobrar nem faltar (maiores restos). */
export function repartir(itens: Item[], partes: number) {
  const total = itens.reduce((s, x) => s + x.n, 0) || 1;
  const exato = itens.map((x) => (x.n / total) * partes), r = exato.map(Math.floor);
  let falta = partes - r.reduce((s, x) => s + x, 0);
  for (const i of exato.map((_, i) => i).sort((a, b) => (exato[b] - r[b]) - (exato[a] - r[a]))) if (falta-- > 0) r[i]++;
  return r;
}
