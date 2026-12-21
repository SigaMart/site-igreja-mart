// Cálculos das métricas das redes sociais (crescimento, engajamento e rankings), a partir do que já foi coletado.
import { todos, utcParaBr } from './db';
import { hojeBr, somarDias, TIPOS, type Perfil, type Post, type Rede } from './redes';

export type PostMetrica = Post & { rede: Rede; dia: string; hora: number; semana: number; interacoes: number; taxa: number | null };
export type Ponto = { dia: string; seguidores: number };

export const SEMANA = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
export const fmt = (n: number) => n.toLocaleString('pt-BR');
/** 9.870 · 12,9 mil · 1,2 mi */
export const curto = (n: number) => (Math.abs(n) < 10_000 ? fmt(Math.round(n)) : n.toLocaleString('pt-BR', { notation: 'compact', maximumFractionDigits: 1 }));
export const pct = (n: number, casas = 1) => `${n.toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas })}%`;
export const sinal = (n: number) => (n > 0 ? `+${fmt(n)}` : n < 0 ? `−${fmt(-n)}` : '0');
export const diaMes = (d: string) => d.slice(5).split('-').reverse().join('/');
export const dataCheia = (d: string) => d.split('-').reverse().join('/');
const media = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null);
export const somar = <T>(v: T[], f: (x: T) => number | null) => v.reduce((a, x) => a + (f(x) ?? 0), 0);

export async function carregar(dias: number) {
  const hoje = hojeBr();
  const desde = somarDias(hoje, -(dias - 1));
  const antes = somarDias(desde, -dias);
  const perfis = await todos<Perfil>('SELECT * FROM redes_perfis ORDER BY proprio DESC, rede DESC, id');
  const porId = new Map(perfis.map((p) => [p.id, p]));
  // Um dia de folga na busca (o banco guarda em UTC); o corte exato é feito no dia de Brasília
  const brutos = await todos<Post>('SELECT * FROM redes_posts WHERE publicado_em >= ? ORDER BY publicado_em DESC', `${somarDias(antes, -1)}T00:00:00.000Z`);
  const posts = brutos.filter((b) => porId.has(b.perfil_id)).map((b): PostMetrica => {
    const p = porId.get(b.perfil_id)!, local = utcParaBr(b.publicado_em);
    const interacoes = (b.curtidas ?? 0) + (b.comentarios ?? 0);
    return {
      ...b, rede: p.rede, dia: local.slice(0, 10), hora: Number(local.slice(11, 13)), semana: new Date(`${local.slice(0, 10)}T12:00:00Z`).getUTCDay(),
      interacoes, taxa: p.seguidores ? (interacoes / p.seguidores) * 100 : null,
    };
  });
  const historico = new Map<number, Ponto[]>();
  for (const h of await todos<{ perfil_id: number } & Ponto>('SELECT perfil_id, dia, seguidores FROM redes_historico ORDER BY dia')) {
    historico.set(h.perfil_id, [...(historico.get(h.perfil_id) ?? []), h]);
  }
  const primeiroPost = new Map((await todos<{ perfil_id: number; em: string; n: number }>('SELECT perfil_id, MIN(publicado_em) em, COUNT(*) n FROM redes_posts GROUP BY perfil_id'))
    .map((x) => [x.perfil_id, utcParaBr(x.em).slice(0, 10)]));
  return {
    hoje, desde, antes, perfis, historico,
    atuais: posts.filter((p) => p.dia >= desde),
    anteriores: posts.filter((p) => p.dia >= antes && p.dia < desde),
    /** As publicações coletadas deste perfil alcançam essa data? (sem mais páginas = histórico completo) */
    cobre: (p: Perfil, dia: string) => !!p.historico && (!p.cursor || (primeiroPost.get(p.id) ?? '9999') <= dia),
    primeiroPost,
  };
}

/** Seguidores no período: ponto de partida = último registro até o início (ou o primeiro que existir). */
export function crescimento(pontos: Ponto[] = [], desde: string) {
  const anteriores = pontos.filter((p) => p.dia <= desde), dentro = pontos.filter((p) => p.dia > desde);
  const inicio = anteriores.at(-1) ?? dentro[0], fim = pontos.at(-1);
  const serie = inicio && anteriores.length ? [inicio, ...dentro] : dentro;
  if (!inicio || !fim || inicio.dia === fim.dia) return { serie, ganho: null, perc: null, base: inicio?.dia ?? null };
  const ganho = fim.seguidores - inicio.seguidores;
  return { serie, ganho, perc: inicio.seguidores ? (ganho / inicio.seguidores) * 100 : null, base: inicio.dia };
}

export const taxaMedia = (posts: PostMetrica[]) => media(posts.flatMap((p) => (p.taxa === null ? [] : [p.taxa])));

/** Colunas do gráfico de interações: por dia (até 30 dias), por semana (90) ou por mês (12 meses). */
export function faixas(posts: PostMetrica[], desde: string, hoje: string, dias: number) {
  const lista: { ini: string; fim: string; rotulo: string; titulo: string }[] = [];
  if (dias <= 30) for (let d = desde; d <= hoje; d = somarDias(d, 1)) lista.push({ ini: d, fim: d, rotulo: diaMes(d), titulo: dataCheia(d) });
  else if (dias <= 90) for (let f = hoje; f >= desde; f = somarDias(f, -7)) {
    const i = somarDias(f, -6) < desde ? desde : somarDias(f, -6);
    lista.unshift({ ini: i, fim: f, rotulo: diaMes(i), titulo: `${diaMes(i)} a ${diaMes(f)}` });
  } else for (let m = desde.slice(0, 7); m <= hoje.slice(0, 7); m = somarDias(`${m}-28`, 7).slice(0, 7)) {
    const nome = new Date(`${m}-15T12:00:00Z`).toLocaleDateString('pt-BR', { month: 'short', timeZone: 'UTC' }).replace('.', '');
    lista.push({ ini: `${m}-01`, fim: `${m}-31`, rotulo: nome, titulo: `${nome}/${m.slice(0, 4)}` });
  }
  return lista.map((f) => {
    const p = posts.filter((x) => x.dia >= f.ini && x.dia <= f.fim);
    const da = (r: Rede) => somar(p.filter((x) => x.rede === r), (x) => x.interacoes);
    return { ...f, instagram: da('instagram'), facebook: da('facebook'), posts: p.length };
  });
}

export const CRITERIOS = {
  interacoes: { nome: 'Interações', unidade: 'interações', valor: (p: PostMetrica) => p.interacoes as number | null },
  taxa: { nome: 'Taxa de engajamento', unidade: 'de engajamento', valor: (p: PostMetrica) => p.taxa },
  curtidas: { nome: 'Curtidas', unidade: 'curtidas', valor: (p: PostMetrica) => p.curtidas },
  comentarios: { nome: 'Comentários', unidade: 'comentários', valor: (p: PostMetrica) => p.comentarios },
  visualizacoes: { nome: 'Visualizações', unidade: 'visualizações', valor: (p: PostMetrica) => p.visualizacoes },
} as const;
export type Criterio = keyof typeof CRITERIOS;
export const valorTexto = (c: Criterio, v: number) => (c === 'taxa' ? pct(v, 2) : curto(v));

/** Publicações da maior para a menor; quem não tem o número (ex.: foto não tem visualização) fica de fora. */
export const ranquear = (posts: PostMetrica[], c: Criterio) =>
  posts.filter((p) => CRITERIOS[c].valor(p) !== null).sort((a, b) => CRITERIOS[c].valor(b)! - CRITERIOS[c].valor(a)! || b.interacoes - a.interacoes);

/** Média de interações por publicação em cada grupo (formato, dia da semana, horário, hashtag). */
function agrupar(posts: PostMetrica[], chaves: (p: PostMetrica) => string[]) {
  const g = new Map<string, number[]>();
  for (const p of posts) for (const k of new Set(chaves(p))) g.set(k, [...(g.get(k) ?? []), p.interacoes]);
  return [...g].map(([nome, v]) => ({ nome, media: media(v)!, posts: v.length })).sort((a, b) => b.media - a.media);
}
export const porFormato = (posts: PostMetrica[]) => agrupar(posts, (p) => [TIPOS[p.tipo] ?? 'Publicação']);
export const porSemana = (posts: PostMetrica[]) => agrupar(posts, (p) => [SEMANA[p.semana]]);
export const porHorario = (posts: PostMetrica[]) => agrupar(posts, (p) => {
  const i = Math.floor(p.hora / 3) * 3;
  return [`${i}h às ${i + 3}h`];
});
/** Só hashtags usadas em 2 publicações ou mais: com uma só, a média é a da própria publicação. */
export const porHashtag = (posts: PostMetrica[]) =>
  agrupar(posts, (p) => (p.legenda.match(/#[\p{L}\p{N}_]+/gu) ?? []).map((h) => h.toLowerCase())).filter((h) => h.posts > 1).slice(0, 8);
