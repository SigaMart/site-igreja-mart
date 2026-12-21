// Redes sociais: coleta de seguidores e publicações do Instagram e do Facebook pela API do ScrapeCreators.
// Cada requisição que dá certo custa 1 crédito; erros e a consulta de saldo não custam nada.
// O histórico de seguidores é montado aqui (um registro por dia): a API só informa o número do momento.
import { env } from 'cloudflare:workers';
import { banco, executar, gravarConfig, lerConfig, todos, um, utcParaBr } from './db';

const API = 'https://api.scrapecreators.com';

export type Rede = 'instagram' | 'facebook';
export const REDES: Record<Rede, { nome: string; cor: string }> = {
  instagram: { nome: 'Instagram', cor: '#db2777' },
  facebook: { nome: 'Facebook', cor: '#2563eb' },
};
export type TipoPost = 'foto' | 'carrossel' | 'reel' | 'video' | 'post';
export const TIPOS: Record<TipoPost, string> = { foto: 'Foto', carrossel: 'Carrossel', reel: 'Reel', video: 'Vídeo', post: 'Publicação' };

export type Perfil = {
  id: number; rede: Rede; usuario: string; proprio: number; nome: string | null; foto: string | null;
  seguidores: number | null; seguindo: number | null; publicacoes: number | null;
  bio: string | null; capa: string | null; alcance: string | null;
  cursor: string | null; historico: number; ocupado_em: string | null; atualizado_em: string | null; atualizado_dia: string | null; tentado_em: string | null; erro: string | null;
};
export type Post = {
  id: number; perfil_id: number; externo_id: string; url: string; legenda: string; tipo: TipoPost; publicado_em: string;
  curtidas: number | null; comentarios: number | null; visualizacoes: number | null; miniatura: string | null;
};
type PostColetado = Omit<Post, 'id' | 'perfil_id' | 'miniatura'> & { imagem: string | null };

// Páginas por atualização de rotina (Instagram: ~12 publicações por página; Facebook: 3)
const ROTINA = { instagram: 1, facebook: 2 } as const;
// O histórico é buscado em etapas curtas, para nenhuma chamada demorar demais nem passar do limite de acessos do Worker
const POR_ETAPA = { instagram: 3, facebook: 6 } as const;
/** Na primeira vez, busca as publicações dos últimos 3 meses. */
const DIAS_HISTORICO = 90;
/** Créditos gastos em uma atualização de rotina (perfil + páginas de publicações). */
export const custoRotina = (rede: Rede) => 1 + ROTINA[rede];

export const hojeBr = () => utcParaBr(new Date().toISOString()).slice(0, 10);
export const somarDias = (dia: string, n: number) => new Date(Date.parse(`${dia}T12:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

// ---------- Endereço do perfil
/** Aceita @usuario, usuario ou o link do perfil. */
export function lerUsuario(rede: Rede, texto: string) {
  let t = texto.trim();
  if (/^(https?:\/\/)?([\w-]+\.)*(instagram|facebook|fb)\.com\//i.test(t)) {
    const u = new URL(/^https?:/i.test(t) ? t : `https://${t}`);
    const dominio = /instagram\.com$/i.test(u.hostname) ? 'instagram' : 'facebook';
    if (dominio !== rede) throw new Error(`Esse link é do ${REDES[dominio].nome}. Escolha a rede certa.`);
    t = u.searchParams.get('id') ?? u.pathname.split('/').filter(Boolean)[0] ?? '';
  }
  t = t.replace(/^@/, '').replace(/\/+$/, '');
  if (rede === 'instagram') t = t.toLowerCase();
  if (!(rede === 'instagram' ? /^[a-z0-9._]{1,30}$/ : /^[\w.-]{2,80}$/).test(t)) throw new Error('Não reconheci o perfil. Use o @usuário ou o link da página.');
  return t;
}
export const linkPerfil = (p: Pick<Perfil, 'rede' | 'usuario'>) =>
  p.rede === 'instagram' ? `https://www.instagram.com/${p.usuario}/`
    : /^\d+$/.test(p.usuario) ? `https://www.facebook.com/profile.php?id=${p.usuario}` : `https://www.facebook.com/${p.usuario}/`;

// ---------- Chamadas à API
class ErroApi extends Error { constructor(msg: string, public status: number) { super(msg); } }

async function chamar(caminho: string, params: Record<string, string> = {}, chave?: string): Promise<any> {
  chave ??= await lerConfig('redes_scrape_chave');
  if (!chave) throw new ErroApi('Cadastre a API key do ScrapeCreators em Configurações → Redes sociais.', 401);
  const url = `${API}${caminho}?${new URLSearchParams(params)}`;
  for (let tentativa = 0; ; tentativa++) {
    const r = await fetch(url, { headers: { 'x-api-key': chave }, signal: AbortSignal.timeout(90_000) }).catch(() => null);
    const d: any = await r?.json().catch(() => null);
    if (typeof d?.credits_remaining === 'number') await gravarConfig('redes_creditos', String(d.credits_remaining));
    if (r?.ok && d && d.success !== false && !(Number(d.errorStatus) >= 400)) return d;
    const status = r?.ok ? Number(d?.errorStatus) || 502 : r?.status ?? 0;
    // Falhas passageiras não são cobradas: tenta mais uma vez
    if ((status === 500 || status === 503) && tentativa === 0) { await new Promise((ok) => setTimeout(ok, 1500)); continue; }
    const msg = status === 401 ? 'A API key do ScrapeCreators é inválida.'
      : status === 402 ? 'Os créditos do ScrapeCreators acabaram.'
      : status === 404 ? 'Perfil não encontrado. Confira o usuário e se o perfil é público.'
      : status === 403 ? 'A rede social não liberou o acesso a este perfil (privado ou com restrição de idade).'
      : status === 0 ? 'O ScrapeCreators não respondeu. Tente de novo em alguns minutos.'
      : `O ScrapeCreators devolveu um erro (${status})${d?.message ? `: ${String(d.message).slice(0, 120)}` : ''}.`;
    throw new ErroApi(msg, status);
  }
}

/** Saldo de créditos (consulta gratuita). Com `chave`, testa uma chave antes de salvar. */
export async function consultarSaldo(chave?: string): Promise<number> {
  const d = await chamar('/v1/account/credit-balance', {}, chave);
  const n = Number(d.creditCount);
  if (!Number.isFinite(n)) throw new Error('O ScrapeCreators não informou o saldo.');
  await gravarConfig('redes_creditos', String(n));
  return n;
}

// Contagem ausente ou oculta (o Instagram usa -1 quando as curtidas estão escondidas) vira nulo, nunca zero
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : null);
const texto = (v: unknown) => (typeof v === 'string' ? v : '');

async function buscarPerfil(p: Perfil) {
  if (p.rede === 'instagram') {
    const u = (await chamar('/v1/instagram/profile', { handle: p.usuario })).data?.user;
    if (!u) throw new Error('Perfil não encontrado. Confira o usuário e se o perfil é público.');
    return {
      nome: texto(u.full_name) || p.usuario, imagem: texto(u.profile_pic_url_hd) || texto(u.profile_pic_url),
      bio: texto(u.biography), capa: null,
      seguidores: num(u.edge_followed_by?.count), seguindo: num(u.edge_follow?.count), publicacoes: num(u.edge_owner_to_timeline_media?.count),
    };
  }
  const d = await chamar('/v1/facebook/profile', { url: linkPerfil(p) });
  return {
    nome: texto(d.name) || p.usuario, imagem: texto(d.profilePicLarge) || texto(d.profilePicMedium) || texto(d.profilePicSmall),
    bio: texto(d.pageIntro), capa: texto(d.coverPhoto?.photo?.image?.uri) || null,
    seguidores: num(d.followerCount), seguindo: null, publicacoes: null,
  };
}

function postInstagram(i: any): PostColetado | null {
  const id = texto(i.id) || String(i.pk ?? ''), quando = num(i.taken_at);
  if (!id || !quando) return null;
  // Menor versão que ainda fica nítida nos cartões
  const versoes: { url: string; width: number }[] = (i.image_versions2?.candidates ?? i.carousel_media?.[0]?.image_versions2?.candidates ?? []).filter((c: any) => c?.url);
  const imagem = versoes.filter((c) => c.width >= 480).sort((a, b) => a.width - b.width)[0]?.url ?? versoes[0]?.url ?? (texto(i.display_uri) || null);
  const video = i.media_type === 2;
  return {
    externo_id: id, url: texto(i.url) || `https://www.instagram.com/p/${i.code}/`, legenda: texto(i.caption?.text),
    tipo: i.product_type === 'clips' ? 'reel' : video ? 'video' : i.media_type === 8 ? 'carrossel' : 'foto',
    publicado_em: new Date(quando * 1000).toISOString(),
    curtidas: num(i.like_count), comentarios: num(i.comment_count),
    visualizacoes: video ? num(i.play_count) ?? num(i.ig_play_count) ?? num(i.view_count) : null, imagem,
  };
}

/** A documentação não diz em que campo vem a foto dos posts do Facebook: procura o primeiro link de imagem. */
function acharImagem(o: any, nivel = 0): string | null {
  if (!o || typeof o !== 'object' || nivel > 4) return null;
  for (const [k, v] of Object.entries(o)) {
    if (/author|comment|actor|profile/i.test(k)) continue;
    if (typeof v === 'string') {
      if (/^https:\/\/[^/]*fbcdn\.net\//.test(v) && (/image|photo|thumb|picture|uri|src/i.test(k) || /\.(jpe?g|png|webp)(\?|$)/i.test(v))) return v;
    } else {
      const achou = acharImagem(v, nivel + 1);
      if (achou) return achou;
    }
  }
  return null;
}

function postFacebook(i: any): PostColetado | null {
  const id = String(i.id ?? ''), quando = Date.parse(texto(i.parent_publication_time)) / 1000 || num(i.publishTime);
  if (!id || !quando) return null;
  const url = texto(i.permalink) || texto(i.url);
  const video = !!(i.videoDetails?.sdUrl || i.videoDetails?.hdUrl || i.videoDetails?.thumbnailUrl);
  const imagem = texto(i.videoDetails?.thumbnailUrl) || acharImagem(i);
  return {
    externo_id: id, url, legenda: texto(i.text),
    tipo: /\/reel\//.test(url) ? 'reel' : video || /\/videos?\//.test(url) ? 'video' : imagem ? 'foto' : 'post',
    publicado_em: new Date(quando * 1000).toISOString(),
    curtidas: num(i.reactionCount), comentarios: num(i.commentCount), visualizacoes: num(i.videoViewCount), imagem,
  };
}

type Pagina = { posts: PostColetado[]; proximo: string | null; alcance: string | null };
const ultimoDia = (posts: PostColetado[]) => (posts.length ? utcParaBr(posts.at(-1)!.publicado_em).slice(0, 10) : null);

async function buscarPosts(p: Perfil, cursor: string | null, alvo: string): Promise<Pagina> {
  if (p.rede === 'instagram') {
    const d = await chamar('/v2/instagram/user/posts', { handle: p.usuario, ...(cursor && { next_max_id: cursor }) });
    const posts: PostColetado[] = (d.items ?? []).map(postInstagram).filter(Boolean);
    // As fixadas vêm primeiro, então a última da página diz até onde a busca chegou
    return { posts, proximo: d.more_available ? texto(d.next_max_id) || null : null, alcance: ultimoDia(posts) };
  }
  if (cursor && /^(reels|fotos):/.test(cursor)) return buscarFacebookReserva(p, cursor, alvo);
  const d = await chamar('/v1/facebook/profile/posts', { url: linkPerfil(p), ...(cursor && { cursor }) });
  const posts: PostColetado[] = (d.posts ?? []).map(postFacebook).filter(Boolean);
  // Alguns perfis (que não são Páginas) não listam as publicações: usa os reels e as fotos
  if (!posts.length && !cursor) return buscarFacebookReserva(p, 'reels:', alvo);
  return { posts, proximo: posts.length ? texto(d.cursor) || null : null, alcance: ultimoDia(posts) };
}

/**
 * Caminho reserva do Facebook: lista os reels e depois as fotos, e abre cada um para ter data, curtidas e comentários
 * (1 crédito por item). O cursor guarda a fase e a página: "reels:{...}" ou "fotos:{...}".
 */
async function buscarFacebookReserva(p: Perfil, cursor: string, alvo: string): Promise<Pagina> {
  const reels = cursor.startsWith('reels:'), resto = cursor.slice(6);
  const lista = await chamar(`/v1/facebook/profile/${reels ? 'reels' : 'photos'}`, { url: linkPerfil(p), ...(resto && JSON.parse(resto)) });
  const itens: any[] = ((reels ? lista.reels : lista.photos) ?? []).filter((i: any) => texto(i.url)).slice(0, 10);
  const vistos = new Map<string, PostColetado>();
  for (let i = 0; i < itens.length; i += 5) {
    await Promise.all(itens.slice(i, i + 5).map(async (item) => {
      const d = await chamar('/v1/facebook/post', { url: item.url }).catch((e) => {
        if (e instanceof ErroApi && [401, 402].includes(e.status)) throw e;
        return {} as any;
      });
      const quando = Date.parse(texto(d.creation_time) || texto(item.creation_time)), id = texto(d.post_id) || texto(item.post_id) || texto(item.photo_id);
      if (!quando || !id) return;
      vistos.set(id, {
        externo_id: id, url: item.url, legenda: texto(d.description) || texto(item.description), tipo: reels ? 'reel' : 'foto',
        publicado_em: new Date(quando).toISOString(), curtidas: num(d.like_count), comentarios: num(d.comment_count),
        visualizacoes: reels ? num(item.view_count) ?? num(d.view_count) : null,
        imagem: texto(item.thumbnail) || texto(d.video?.thumbnail) || texto(item.viewer_image?.uri) || texto(d.image_url) || null,
      });
    }));
  }
  const posts = [...vistos.values()].sort((a, b) => b.publicado_em.localeCompare(a.publicado_em));
  const dia = ultimoDia(posts);
  const mais = lista.cursor && lista.next_page_id ? JSON.stringify({ cursor: lista.cursor, next_page_id: lista.next_page_id }) : null;
  if (reels) return { posts, proximo: mais && dia && dia > alvo ? `reels:${mais}` : 'fotos:', alcance: null };
  return { posts, proximo: mais ? `fotos:${mais}` : null, alcance: dia };
}

// ---------- Imagens: os links das redes vencem em poucos dias e não abrem em outros sites, então guardamos uma cópia
async function copiarImagem(url: string | null) {
  if (!url || !/^https:\/\//.test(url)) return null;
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(20_000) });
    const mime = (r.headers.get('content-type') ?? '').split(';')[0].trim();
    if (!r.ok || !/^image\/(jpeg|png|webp|avif)$/.test(mime)) return null;
    const dados = await r.arrayBuffer();
    if (!dados.byteLength || dados.byteLength > 3 * 1024 * 1024) return null;
    const chave = crypto.randomUUID().replace(/-/g, '');
    await env.MIDIA.put(chave, dados, { metadata: { mime, nome: 'rede-social' } });
    return chave;
  } catch { return null; }
}

async function salvarPosts(p: Perfil, posts: PostColetado[]) {
  if (!posts.length) return;
  const db = await banco();
  await db.batch(posts.map((x) => db.prepare(
    `INSERT INTO redes_posts (perfil_id, externo_id, url, legenda, tipo, publicado_em, curtidas, comentarios, visualizacoes) VALUES (?,?,?,?,?,?,?,?,?)
     ON CONFLICT(perfil_id, externo_id) DO UPDATE SET url = excluded.url, legenda = excluded.legenda, tipo = excluded.tipo, publicado_em = excluded.publicado_em,
       curtidas = COALESCE(excluded.curtidas, curtidas), comentarios = COALESCE(excluded.comentarios, comentarios),
       visualizacoes = COALESCE(excluded.visualizacoes, visualizacoes)`,
  ).bind(p.id, x.externo_id, x.url, x.legenda, x.tipo, x.publicado_em, x.curtidas, x.comentarios, x.visualizacoes)));
  const semFoto = new Set((await todos<{ externo_id: string }>(
    `SELECT externo_id FROM redes_posts WHERE perfil_id = ? AND miniatura IS NULL AND externo_id IN (${posts.map(() => '?').join(',')})`,
    p.id, ...posts.map((x) => x.externo_id))).map((x) => x.externo_id));
  await Promise.all(posts.filter((x) => x.imagem && semFoto.has(x.externo_id)).map(async (x) => {
    const chave = await copiarImagem(x.imagem);
    if (chave) await executar('UPDATE redes_posts SET miniatura = ? WHERE perfil_id = ? AND externo_id = ?', chave, p.id, x.externo_id);
  }));
}

// ---------- Coleta
const INTERROMPIDA = 'A última busca foi interrompida antes de terminar. Clique em Atualizar agora para continuar.';
/** Está sendo atualizado neste momento? (a trava vence em 5 minutos, para o caso de a busca ter sido cortada) */
export const ocupado = (p: Pick<Perfil, 'ocupado_em'>) => !!p.ocupado_em && Date.parse(p.ocupado_em) > Date.now() - 5 * 60_000;

/**
 * Atualiza um perfil, em etapas: devolve true quando ainda falta histórico (é só chamar de novo).
 * Na primeira vez busca os últimos 3 meses; depois, só as publicações recentes.
 * Com `antigas`, busca mais uma etapa além do que já existe, sem repetir as páginas já pagas.
 */
export async function atualizarPerfil(id: number, antigas = false): Promise<boolean> {
  const agora = new Date().toISOString();
  // Trava: dois cliques (ou o clique junto com o agendador) não gastam créditos em dobro.
  // O aviso de interrupção já fica gravado e sai no fim: se o Worker for cortado no meio, ninguém fica sem saber.
  const trava = await executar('UPDATE redes_perfis SET ocupado_em = ?, tentado_em = ?, erro = ? WHERE id = ? AND (ocupado_em IS NULL OR ocupado_em < ?)',
    agora, agora, INTERROMPIDA, id, new Date(Date.now() - 5 * 60_000).toISOString());
  if (!trava.meta.changes) throw new Error('Este perfil já está sendo atualizado. Aguarde um instante.');
  let erro: string | null = null;
  try {
    const p = (await um<Perfil>('SELECT * FROM redes_perfis WHERE id = ?', id))!;
    const hoje = hojeBr();
    if (antigas) {
      if (p.cursor) await percorrer(p, p.cursor, POR_ETAPA[p.rede], '0000', true);
      return false;
    }
    // Continuando o histórico: os seguidores de hoje já foram registrados, não precisa pagar de novo
    const continuando = !p.historico && p.cursor && (await um('SELECT 1 FROM redes_historico WHERE perfil_id = ? AND dia = ?', id, hoje));
    if (!continuando) await atualizarDados(p, hoje);
    if (p.historico) await percorrer(p, null, ROTINA[p.rede], hoje, false);
    else if (!(await percorrer(p, p.cursor, POR_ETAPA[p.rede], somarDias(hoje, -DIAS_HISTORICO), true))) return true;
    if (!(await um('SELECT 1 FROM redes_posts WHERE perfil_id = ? LIMIT 1', id))) {
      throw new Error(`O ${REDES[p.rede].nome} não mostrou nenhuma publicação deste perfil para quem não está logado.`);
    }
    await executar('UPDATE redes_perfis SET historico = 1, atualizado_em = ?, atualizado_dia = ? WHERE id = ?', new Date().toISOString(), hoje, id);
    return false;
  } catch (e) {
    erro = String(e instanceof Error ? e.message : e).slice(0, 200);
    throw e;
  } finally {
    await executar('UPDATE redes_perfis SET ocupado_em = NULL, erro = ? WHERE id = ?', erro, id);
  }
}

/** Nome, fotos e seguidores do dia. */
async function atualizarDados(p: Perfil, hoje: string) {
  const d = await buscarPerfil(p);
  // As fotos são renovadas uma vez por semana
  const renovar = !p.atualizado_dia || new Date(`${hoje}T12:00:00Z`).getUTCDay() === 1;
  const [foto, capa] = await Promise.all([!p.foto || renovar ? copiarImagem(d.imagem) : null, !p.capa || renovar ? copiarImagem(d.capa) : null]);
  await executar(`UPDATE redes_perfis SET nome = ?, bio = ?, foto = COALESCE(?, foto), capa = COALESCE(?, capa), seguidores = COALESCE(?, seguidores),
    seguindo = COALESCE(?, seguindo), publicacoes = COALESCE(?, publicacoes) WHERE id = ?`, d.nome, d.bio, foto, capa, d.seguidores, d.seguindo, d.publicacoes, p.id);
  if (foto && p.foto) await env.MIDIA.delete(p.foto);
  if (capa && p.capa) await env.MIDIA.delete(p.capa);
  if (d.seguidores !== null) {
    await executar('INSERT INTO redes_historico (perfil_id, dia, seguidores) VALUES (?, ?, ?) ON CONFLICT(perfil_id, dia) DO UPDATE SET seguidores = excluded.seguidores', p.id, hoje, d.seguidores);
  }
}

/** Busca páginas até chegar ao dia `alvo` ou acabar. Devolve false se parou antes, pelo limite da etapa. */
async function percorrer(p: Perfil, cursor: string | null, paginas: number, alvo: string, guardar: boolean) {
  const inicio = Date.now();
  // A partir de 20 s, encerra a etapa e continua na próxima. A página reserva abre item por item, então pesa mais.
  for (let peso = 0; peso < paginas && Date.now() - inicio < 20_000;) {
    const r = await buscarPosts(p, cursor, alvo);
    await salvarPosts(p, r.posts);
    if (guardar) await executar('UPDATE redes_perfis SET cursor = ?, alcance = COALESCE(?, alcance) WHERE id = ?', r.proximo, r.alcance, p.id);
    if (!r.proximo || r.proximo === cursor || (r.alcance && r.alcance <= alvo)) return true;
    cursor = r.proximo;
    peso += guardar && /^(reels|fotos):/.test(cursor) ? 3 : 1;
  }
  return false;
}

export const FREQUENCIAS = { diaria: 'Todos os dias', semanal: 'Uma vez por semana', manual: 'Só quando eu clicar em Atualizar' } as const;

/** Chamado pelo agendador a cada minuto: a partir das 6h, atualiza um perfil por vez. */
export async function atualizarRedesAutomatico() {
  if (Number(utcParaBr(new Date().toISOString()).slice(11, 13)) < 6) return;
  const freq = await lerConfig('redes_frequencia', 'diaria');
  if (freq === 'manual' || !(await lerConfig('redes_scrape_chave'))) return;
  // Histórico incompleto continua no minuto seguinte. Se foi cortado no meio, retoma em 15 minutos;
  // se deu erro, só tenta de novo depois de 6 horas
  const p = await um<{ id: number }>(
    `SELECT id FROM redes_perfis WHERE (atualizado_dia IS NULL OR atualizado_dia <= ?) AND (ocupado_em IS NULL OR ocupado_em < ?)
       AND (tentado_em IS NULL OR tentado_em < ? OR (historico = 0 AND (erro IS NULL OR (erro = ? AND tentado_em < ?)))) ORDER BY proprio DESC, id LIMIT 1`,
    somarDias(hojeBr(), freq === 'semanal' ? -7 : -1), new Date(Date.now() - 5 * 60_000).toISOString(), new Date(Date.now() - 6 * 3600_000).toISOString(),
    INTERROMPIDA, new Date(Date.now() - 15 * 60_000).toISOString());
  if (p) await atualizarPerfil(p.id);
}

// ---------- Cadastro
/** Um perfil da igreja por rede; os demais entram só para comparação nos rankings. */
export async function adicionarPerfil(rede: Rede, entrada: string, proprio: boolean) {
  const usuario = lerUsuario(rede, entrada);
  const db = await banco();
  await db.batch([
    ...(proprio ? [db.prepare('UPDATE redes_perfis SET proprio = 0 WHERE rede = ?').bind(rede)] : []),
    db.prepare(`INSERT INTO redes_perfis (rede, usuario, proprio) VALUES (?, ?, ?) ON CONFLICT(rede, usuario) DO UPDATE SET proprio = excluded.proprio`).bind(rede, usuario, proprio ? 1 : 0),
  ]);
}

export async function excluirPerfil(id: number) {
  const midias = await todos<{ c: string }>('SELECT miniatura c FROM redes_posts WHERE perfil_id = ? AND miniatura IS NOT NULL UNION SELECT foto FROM redes_perfis WHERE id = ? AND foto IS NOT NULL UNION SELECT capa FROM redes_perfis WHERE id = ? AND capa IS NOT NULL', id, id, id);
  const db = await banco();
  await db.batch(['DELETE FROM redes_posts WHERE perfil_id = ?', 'DELETE FROM redes_historico WHERE perfil_id = ?', 'DELETE FROM redes_perfis WHERE id = ?'].map((s) => db.prepare(s).bind(id)));
  await Promise.all(midias.map((m) => env.MIDIA.delete(m.c)));
}
