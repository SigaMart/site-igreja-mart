// Encurtador de links: códigos curtos (/l/codigo/) que redirecionam e registram cada clique.
// Os mesmos links formam os botões da página de link bio (/links/) quando "bio" = 1.
import { banco, executar, um, utcParaBr } from './db';
import { origemDaVisita } from '../../pages/api/v';
import type { NomeIcone } from '../icones';

export type Link = {
  id: number; codigo: string; destino: string; titulo: string; icone: NomeIcone;
  bio: number; bio_ordem: number; ativo: number; criado_em: string;
};

/** Apresentação padrão do link bio (explica o nome da igreja). */
export const BIO_DESCRICAO = 'Ministério Apostólico Restauração do Templo. Somos um só corpo, templo do Espírito Santo, unidos para adorar a Deus e fazer a Sua vontade.';

/** Ícones que fazem sentido em botões de link. */
export const ICONES_LINK: [NomeIcone, string][] = [
  ['link', 'Link'], ['casa', 'Site'], ['calendario', 'Agenda'], ['maos', 'Oração'], ['sol', 'Devocional'],
  ['livro', 'Bíblia'], ['local', 'Endereço'], ['instagram', 'Instagram'], ['facebook', 'Facebook'],
  ['whatsapp', 'WhatsApp'], ['video', 'Vídeo'], ['musica', 'Música'], ['coracao', 'Coração'],
  ['chat', 'Conversa'], ['estrela', 'Destaque'], ['cruz', 'Cruz'], ['usuarios', 'Pessoas'], ['globo', 'Web'],
];

const ROBO = /bot|crawl|spider|slurp|bingpreview|facebookexternalhit|whatsapp|telegram|preview|headless|lighthouse|pingdom|monitor|curl|wget|python|axios|discord|skype|slack/i;
const RESERVADOS = new Set(['admin', 'api', 'l', 'links']);

/** Código digitado no painel: minúsculas, números e hífen. */
export const limparCodigo = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

export function codigoValido(c: string) {
  return /^[a-z0-9][a-z0-9-]{0,39}$/.test(c) && !RESERVADOS.has(c);
}

/** Código aleatório de 6 caracteres (sem letras que se confundem). */
export function gerarCodigo() {
  const letras = 'abcdefghjkmnpqrstuvwxyz23456789';
  return Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => letras[b % letras.length]).join('');
}

/** Destino aceito: endereço http(s) completo ou caminho do próprio site (começando com /). */
export function limparDestino(s: string) {
  const d = s.trim();
  if (d.startsWith('/') && !d.startsWith('//')) return d;
  const comProtocolo = /^[a-z][a-z0-9+.-]*:/i.test(d) ? d : `https://${d}`;
  try {
    const u = new URL(comProtocolo);
    if (!['http:', 'https:'].includes(u.protocol) || !u.hostname.includes('.')) return '';
    return u.href;
  } catch {
    return '';
  }
}

/** Aparelho, sistema e navegador a partir do User-Agent. */
export function lerAparelho(ua: string) {
  const dispositivo = /iPad|Tablet/i.test(ua) || (/Android/i.test(ua) && !/Mobi/i.test(ua)) ? 'Tablet' : /Mobi|Android|iPhone|iPod/i.test(ua) ? 'Celular' : 'Computador';
  const sistema = /iPhone|iPad|iPod/i.test(ua) ? 'iOS' : /Android/i.test(ua) ? 'Android' : /Windows/i.test(ua) ? 'Windows'
    : /CrOS/i.test(ua) ? 'ChromeOS' : /Mac OS X|Macintosh/i.test(ua) ? 'macOS' : /Linux/i.test(ua) ? 'Linux' : 'Outro';
  const navegador = /Instagram/i.test(ua) ? 'Instagram (app)' : /FBAN|FBAV|FB_IAB/i.test(ua) ? 'Facebook (app)'
    : /TikTok|musical_ly/i.test(ua) ? 'TikTok (app)' : /Edg\//i.test(ua) ? 'Edge' : /OPR\/|Opera/i.test(ua) ? 'Opera'
    : /SamsungBrowser/i.test(ua) ? 'Samsung Internet' : /Firefox|FxiOS/i.test(ua) ? 'Firefox'
    : /Chrome|CriOS/i.test(ua) ? 'Chrome' : /Safari/i.test(ua) ? 'Safari' : 'Outro';
  return { dispositivo, sistema, navegador };
}

type DadosCf = { country?: string; region?: string; city?: string; latitude?: string; longitude?: string; asOrganization?: string };

/** Grava um clique (chamado depois do redirecionamento, sem atrasar quem clicou). */
export async function registrarClique(link: Pick<Link, 'id'>, request: Request, ipCliente: string) {
  const ua = request.headers.get('user-agent') ?? '';
  if (!ua || ROBO.test(ua)) return;
  const url = new URL(request.url);
  const referencia = request.headers.get('referer') ?? '';
  let origem: string;
  try {
    const r = referencia ? new URL(referencia) : null;
    origem = r && r.hostname === url.hostname && r.pathname.startsWith('/links') ? 'Link bio'
      : origemDaVisita(url.searchParams.get('utm_source') ?? url.searchParams.get('o') ?? '', referencia, ua, url.hostname);
  } catch {
    origem = 'Direto';
  }
  const ip = request.headers.get('cf-connecting-ip') ?? ipCliente ?? '';
  const cf = (request as Request & { cf?: DadosCf }).cf;
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${ip}|${ua}`));
  const visitante = Array.from(new Uint8Array(hash).slice(0, 8), (b) => b.toString(16).padStart(2, '0')).join('');
  const br = utcParaBr(new Date().toISOString());
  const { dispositivo, sistema, navegador } = lerAparelho(ua);
  const num = (v?: string) => (v && !Number.isNaN(Number(v)) ? Number(v) : null);

  await executar(
    `INSERT INTO cliques (link_id, dia, hora, ip, visitante, pais, regiao, cidade, latitude, longitude, provedor, dispositivo, sistema, navegador, origem, referencia, idioma, user_agent)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    link.id, br.slice(0, 10), Number(br.slice(11, 13)), ip || null, visitante,
    cf?.country ?? null, cf?.region ?? null, cf?.city ?? null, num(cf?.latitude), num(cf?.longitude), cf?.asOrganization?.slice(0, 80) ?? null,
    dispositivo, sistema, navegador, origem, referencia.slice(0, 300) || null,
    (request.headers.get('accept-language') ?? '').split(',')[0].slice(0, 20) || null, ua.slice(0, 400),
  );
}

/** Nome do país a partir do código (BR -> Brasil). */
const nomesPais = new Intl.DisplayNames(['pt-BR'], { type: 'region' });
export const nomePais = (c?: string | null) => {
  if (!c || c === 'XX' || c === 'T1') return 'Desconhecido';
  try { return nomesPais.of(c) ?? c; } catch { return c; }
};

// ---------- Gravação (usada pelas telas do painel e pelo MCP)
async function codigoLivre() {
  let codigo: string;
  do codigo = gerarCodigo(); while (await um('SELECT 1 FROM links WHERE codigo = ?', codigo));
  return codigo;
}

export type DadosLink = { codigo: string; destino: string; titulo: string; icone: string; bio: boolean; ativo: boolean };

/** Cria (id 0) ou altera um link curto. Código vazio = sorteado. */
export async function salvarLink(id: number, d: DadosLink) {
  const destino = limparDestino(d.destino);
  if (!destino) throw new Error('Endereço de destino inválido. Use um link completo (https://...) ou um caminho do site (/cultos/).');
  let codigo = limparCodigo(d.codigo);
  if (codigo && !codigoValido(codigo)) throw new Error('Esse código não pode ser usado. Escolha outro.');
  if (!codigo) codigo = await codigoLivre();
  if (await um('SELECT id FROM links WHERE codigo = ? AND id != ?', codigo, id)) throw new Error(`O código "${codigo}" já está em uso por outro link.`);
  const titulo = d.titulo || destino.replace(/^https?:\/\/(www\.)?/, '').slice(0, 60);
  const dados = [codigo, destino, titulo, d.icone || 'link', d.bio ? 1 : 0, d.ativo ? 1 : 0];
  if (id) await executar('UPDATE links SET codigo=?, destino=?, titulo=?, icone=?, bio=?, ativo=? WHERE id=?', ...dados, id);
  else id = Number((await executar('INSERT INTO links (codigo, destino, titulo, icone, bio, ativo, bio_ordem) VALUES (?,?,?,?,?,?, (SELECT COALESCE(MAX(bio_ordem), 0) + 1 FROM links))', ...dados)).meta.last_row_id);
  return { id, codigo };
}

export async function excluirLink(id: number) {
  const db = await banco();
  await db.batch([db.prepare('DELETE FROM cliques WHERE link_id = ?').bind(id), db.prepare('DELETE FROM links WHERE id = ?').bind(id)]);
}

/** Botão novo no fim do link bio (com um link curto próprio, para contar os toques). */
export async function adicionarBotao(entrada: { destino: string; titulo: string; icone: string }) {
  const destino = limparDestino(entrada.destino);
  if (!destino || !entrada.titulo) throw new Error('Preencha o texto do botão e um endereço válido.');
  const codigo = await codigoLivre();
  const r = await executar('INSERT INTO links (codigo, destino, titulo, icone, bio, bio_ordem) VALUES (?,?,?,?,1,(SELECT COALESCE(MAX(bio_ordem), 0) + 1 FROM links WHERE bio = 1))',
    codigo, destino, entrada.titulo, entrada.icone || 'link');
  return { id: Number(r.meta.last_row_id), codigo };
}
