// Capa de um link (título, descrição e imagem), como o WhatsApp mostra.
import { env } from 'cloudflare:workers';
import { cartaoDoTexto, type TipoTexto } from '../ao-vivo';
import { urlPublica } from './fila';

export type Previa = { url: string; titulo: string; descricao: string; imagem: string; site: string };
const decodificar = (t: string) => t.replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const semWww = (h: string) => h.replace(/^www\./, '');

function lerPagina(html: string, link: string, final: string): Previa {
  const meta = (nome: string) => {
    const m = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${nome}["'][^>]*>`, 'i'))?.[0].match(/content=(?:"([^"]*)"|'([^']*)')/i);
    return decodificar((m?.[1] ?? m?.[2] ?? '').trim());
  };
  const imagem = meta('og:image') || meta('twitter:image');
  return {
    url: link, titulo: meta('og:title') || decodificar(html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.trim() ?? ''),
    descricao: meta('og:description') || meta('description'), imagem: imagem && new URL(imagem, final).href, site: semWww(new URL(final).hostname),
  };
}

/** Página do próprio site: lida por dentro, porque o site não consegue visitar o próprio endereço. Vale até para texto agendado. */
async function previaDoSite(link: string, alvo: URL, aqui: URL): Promise<Previa | null> {
  const caminho = alvo.pathname.replace(/\/?$/, '/'), site = semWww(alvo.hostname);
  const existe = (p: string) => env.ASSETS.fetch(new Request(new URL(p, aqui), { method: 'HEAD' })).then((r) => r.ok, () => false);
  const t = caminho.match(/^\/(blog|devocionais)\/([a-z0-9-]+)\/$/);
  const c = t && (await cartaoDoTexto(t[1] as TipoTexto, t[2], aqui));
  if (t && c) {
    const pronta = `/capas${caminho}capa.jpg`;
    return { url: link, titulo: c.titulo, descricao: c.descricao, imagem: (await existe(pronta)) ? pronta : c.capa?.src ?? `/capas/${t[1]}/capa.jpg`, site };
  }
  const r = await env.ASSETS.fetch(new URL(caminho, aqui)).catch(() => null);
  if (!r?.ok) return null;
  const p = lerPagina(await r.text(), link, alvo.href);
  // A imagem do próprio site abre pelo endereço em que o painel está
  if (p.imagem && semWww(new URL(p.imagem).hostname) === site) p.imagem = new URL(p.imagem).pathname;
  return { ...p, site };
}

export async function previaLink(link: string, aqui: URL): Promise<Previa> {
  const alvo = new URL(link);
  if ([aqui.hostname, new URL(await urlPublica()).hostname].map(semWww).includes(semWww(alvo.hostname))) {
    const p = await previaDoSite(link, alvo, aqui);
    if (p) return p;
  }
  const chave = `previa-link:${link.slice(0, 400)}`;
  const salvo = await env.MIDIA.get<Previa>(chave, 'json');
  if (salvo?.titulo || salvo?.imagem) return salvo;
  const r = await fetch(link, { headers: { 'User-Agent': 'WhatsApp/2.23 (link preview)', Accept: 'text/html' }, redirect: 'follow', signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`A página respondeu ${r.status}.`);
  const p = lerPagina((await r.text()).slice(0, 300_000), link, r.url || link);
  // Guarda 1 dia; sem título nem imagem não guarda, para tentar de novo
  if (p.titulo || p.imagem) await env.MIDIA.put(chave, JSON.stringify(p), { expirationTtl: 86400 });
  return p;
}
