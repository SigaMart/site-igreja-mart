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
  cursor: string | null; historico: number; atualizado_em: string | null; atualizado_dia: string | null; tentado_em: string | null; erro: string | null;
};
export type Post = {
  id: number; perfil_id: number; externo_id: string; url: string; legenda: string; tipo: TipoPost; publicado_em: string;
  curtidas: number | null; comentarios: number | null; visualizacoes: number | null; miniatura: string | null;
};
type PostColetado = Omit<Post, 'id' | 'perfil_id' | 'miniatura'> & { imagem: string | null };

// Quantas páginas de publicações buscar (Instagram: ~12 por página; Facebook: 3 por página)
const PAGINAS = {
  rotina: { instagram: 1, facebook: 2 },
  historico: { instagram: 3, facebook: 6 },
} as const;
/** Créditos gastos em uma atualização de rotina (perfil + páginas de publicações). */
export const custoRotina = (rede: Rede) => 1 + PAGINAS.rotina[rede];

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
    const r = await fetch(url, { headers: { 'x-api-key': chave }, signal: AbortSignal.timeout(60_000) }).catch(() => null);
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
      seguidores: num(u.edge_followed_by?.count), seguindo: num(u.edge_follow?.count), publicacoes: num(u.edge_owner_to_timeline_media?.count),
    };
  }
  const d = await chamar('/v1/facebook/profile', { url: linkPerfil(p) });
  return {
    nome: texto(d.name) || p.usuario, imagem: texto(d.profilePicLarge) || texto(d.profilePicMedium) || texto(d.profilePicSmall),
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
  const id = String(i.id ?? ''), quando = num(i.publishTime);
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

async function buscarPosts(p: Perfil, cursor: string | null): Promise<{ posts: PostColetado[]; proximo: string | null }> {
  if (p.rede === 'instagram') {
    const d = await chamar('/v2/instagram/user/posts', { handle: p.usuario, ...(cursor && { next_max_id: cursor }) });
    return { posts: (d.items ?? []).map(postInstagram).filter(Boolean), proximo: d.more_available ? texto(d.next_max_id) || null : null };
  }
  const d = await chamar('/v1/facebook/profile/posts', { url: linkPerfil(p), ...(cursor && { cursor }) });
  const posts = d.posts ?? [];
  return { posts: posts.map(postFacebook).filter(Boolean), proximo: posts.length ? texto(d.cursor) || null : null };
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
/**
 * Atualiza um perfil. Na primeira vez já busca um histórico maior de publicações;
 * com `antigas`, continua o histórico de onde parou (sem repetir as páginas já pagas).
 */
export async function atualizarPerfil(id: number, antigas = false) {
  const agora = new Date().toISOString();
  // Trava: dois cliques (ou o clique junto com o agendador) não gastam créditos em dobro
  const trava = await executar('UPDATE redes_perfis SET ocupado_em = ?, tentado_em = ? WHERE id = ? AND (ocupado_em IS NULL OR ocupado_em < ?)',
    agora, agora, id, new Date(Date.now() - 5 * 60_000).toISOString());
  if (!trava.meta.changes) throw new Error('Este perfil já está sendo atualizado. Aguarde um instante.');
  try {
    const p = (await um<Perfil>('SELECT * FROM redes_perfis WHERE id = ?', id))!;
    if (antigas) {
      if (!p.cursor) return;
      await percorrer(p, p.cursor, PAGINAS.historico[p.rede], true);
      return;
    }
    const d = await buscarPerfil(p);
    const hoje = hojeBr();
    // A foto de perfil é renovada a cada semana
    const foto = !p.foto || !p.atualizado_dia || new Date(`${hoje}T12:00:00Z`).getUTCDay() === 1 ? await copiarImagem(d.imagem) : null;
    if (foto && p.foto) await env.MIDIA.delete(p.foto);
    await executar(`UPDATE redes_perfis SET nome = ?, foto = COALESCE(?, foto), seguidores = COALESCE(?, seguidores), seguindo = COALESCE(?, seguindo),
      publicacoes = COALESCE(?, publicacoes) WHERE id = ?`, d.nome, foto, d.seguidores, d.seguindo, d.publicacoes, id);
    if (d.seguidores !== null) {
      await executar('INSERT INTO redes_historico (perfil_id, dia, seguidores) VALUES (?, ?, ?) ON CONFLICT(perfil_id, dia) DO UPDATE SET seguidores = excluded.seguidores', id, hoje, d.seguidores);
    }
    const primeira = !p.historico;
    await percorrer(p, null, PAGINAS[primeira ? 'historico' : 'rotina'][p.rede], primeira);
    await executar('UPDATE redes_perfis SET atualizado_em = ?, atualizado_dia = ?, erro = NULL WHERE id = ?', new Date().toISOString(), hoje, id);
  } catch (e) {
    await executar('UPDATE redes_perfis SET erro = ? WHERE id = ?', String(e instanceof Error ? e.message : e).slice(0, 200), id);
    throw e;
  } finally {
    await executar('UPDATE redes_perfis SET ocupado_em = NULL WHERE id = ?', id);
  }
}

async function percorrer(p: Perfil, cursor: string | null, paginas: number, guardarCursor: boolean) {
  for (let i = 0; i < paginas; i++) {
    const r = await buscarPosts(p, cursor);
    await salvarPosts(p, r.posts);
    if (guardarCursor) await executar('UPDATE redes_perfis SET cursor = ?, historico = 1 WHERE id = ?', r.proximo, p.id);
    if (!r.proximo || r.proximo === cursor) break;
    cursor = r.proximo;
  }
}

export const FREQUENCIAS = { diaria: 'Todos os dias', semanal: 'Uma vez por semana', manual: 'Só quando eu clicar em Atualizar' } as const;

/** Chamado pelo agendador a cada minuto: a partir das 6h, atualiza um perfil por vez. */
export async function atualizarRedesAutomatico() {
  if (Number(utcParaBr(new Date().toISOString()).slice(11, 13)) < 6) return;
  const freq = await lerConfig('redes_frequencia', 'diaria');
  if (freq === 'manual' || !(await lerConfig('redes_scrape_chave'))) return;
  // Se der erro, só tenta de novo depois de 6 horas
  const p = await um<{ id: number }>(
    `SELECT id FROM redes_perfis WHERE (atualizado_dia IS NULL OR atualizado_dia <= ?) AND (tentado_em IS NULL OR tentado_em < ?) ORDER BY proprio DESC, id LIMIT 1`,
    somarDias(hojeBr(), freq === 'semanal' ? -7 : -1), new Date(Date.now() - 6 * 3600_000).toISOString());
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
  const midias = await todos<{ c: string }>('SELECT miniatura c FROM redes_posts WHERE perfil_id = ? AND miniatura IS NOT NULL UNION SELECT foto FROM redes_perfis WHERE id = ? AND foto IS NOT NULL', id, id);
  const db = await banco();
  await db.batch(['DELETE FROM redes_posts WHERE perfil_id = ?', 'DELETE FROM redes_historico WHERE perfil_id = ?', 'DELETE FROM redes_perfis WHERE id = ?'].map((s) => db.prepare(s).bind(id)));
  await Promise.all(midias.map((m) => env.MIDIA.delete(m.c)));
}
