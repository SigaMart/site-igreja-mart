// Login do MCP: OAuth 2.1 com o usuário e a senha do painel.
//
// 1. O assistente (Claude, ChatGPT…) descobre os endereços em /.well-known/oauth-* e se identifica: ou se registra em
//    /oauth/registrar (DCR), ou o próprio client_id é o endereço https de um documento com os dados dele (CIMD).
// 2. A pessoa abre /admin/autorizar/, entra com o login do painel e escolhe acesso total ou só consulta.
// 3. O assistente troca o código (com PKCE) por um token de 1 hora, renovado em /oauth/token.
//
// Códigos e tokens ficam no banco só como hash. Excluir o usuário ou trocar a senha encerra as conexões dele.
import { banco, executar, todos, um } from '../admin/db';

export type Escopo = 'painel' | 'painel:leitura';
export const ESCOPOS: Escopo[] = ['painel', 'painel:leitura'];
export type Acesso = { usuario: { id: number; nome: string; email: string }; escopo: Escopo; cliente: string };
export type Cliente = { id: string; nome: string; redirects: string[] };

const MIN = 60_000, HORA = 60 * MIN, DIA = 24 * HORA;
const VALE_CODIGO = 5 * MIN, VALE_ACESSO = HORA, VALE_RENOVACAO = 90 * DIA;
/** Tempo em que o token de renovação anterior ainda é aceito (a resposta pode ter se perdido no caminho). */
const FOLGA = MIN;
const REGISTROS_POR_HORA = 100;

// ---------- Tabelas
// Ficam fora de MIGRACOES (db.ts) de propósito: são independentes do resto do painel e só interessam ao MCP.
const TABELAS = [
  'CREATE TABLE IF NOT EXISTS mcp_clientes (id TEXT PRIMARY KEY, nome TEXT NOT NULL, redirects TEXT NOT NULL, criado_em INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS mcp_codigos (hash TEXT PRIMARY KEY, cliente_id TEXT NOT NULL, cliente_nome TEXT NOT NULL, usuario_id INTEGER NOT NULL, redirect TEXT NOT NULL, desafio TEXT NOT NULL, recurso TEXT NOT NULL, escopo TEXT NOT NULL, expira INTEGER NOT NULL)',
  `CREATE TABLE IF NOT EXISTS mcp_conexoes (id INTEGER PRIMARY KEY AUTOINCREMENT, usuario_id INTEGER NOT NULL, cliente_id TEXT NOT NULL, cliente_nome TEXT NOT NULL, recurso TEXT NOT NULL, escopo TEXT NOT NULL,
    acesso TEXT NOT NULL UNIQUE, acesso_expira INTEGER NOT NULL, renovacao TEXT NOT NULL UNIQUE, renovacao_expira INTEGER NOT NULL, anterior TEXT, renovado_em INTEGER NOT NULL, criado_em TEXT DEFAULT (datetime('now')), usado_em TEXT)`,
  "CREATE TABLE IF NOT EXISTS mcp_registro (id INTEGER PRIMARY KEY, quem TEXT NOT NULL, cliente TEXT NOT NULL, ferramenta TEXT NOT NULL, alvo TEXT NOT NULL DEFAULT '', ok INTEGER NOT NULL, criado_em TEXT DEFAULT (datetime('now')))",
];
let pronto = false;
async function preparar() {
  const db = await banco();
  if (!pronto) {
    await db.batch(TABELAS.map((t) => db.prepare(t)));
    pronto = true;
  }
  return db;
}

// ---------- Utilidades
const b64url = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const sha256 = async (s: string) => b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
const sortear = () => b64url(crypto.getRandomValues(new Uint8Array(32)));
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/;

/** Origem do painel para quem está de fora (sempre https, menos no computador de quem desenvolve). */
export const origemPublica = (url: URL) => (LOCAL.test(url.hostname) ? url.origin : `https://${url.host}`);
export const recursoMcp = (url: URL) => `${origemPublica(url)}/mcp`;

const json = (dados: unknown, status = 200, extra: Record<string, string> = {}) => Response.json(dados, {
  status, headers: { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*', 'X-Robots-Tag': 'noindex', ...extra },
});
const falha = (error: string, error_description: string, status = 400) => json({ error, error_description }, status);

// ---------- Descoberta
export function metadadosRecurso(url: URL) {
  return json({
    resource: recursoMcp(url), authorization_servers: [origemPublica(url)], scopes_supported: ESCOPOS,
    bearer_methods_supported: ['header'], resource_name: 'Painel da Igreja MART',
  });
}
export function metadadosServidor(url: URL) {
  const o = origemPublica(url);
  return json({
    issuer: o, authorization_endpoint: `${o}/admin/autorizar/`, token_endpoint: `${o}/oauth/token`,
    registration_endpoint: `${o}/oauth/registrar`, revocation_endpoint: `${o}/oauth/revogar`,
    response_types_supported: ['code'], response_modes_supported: ['query'], grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'], revocation_endpoint_auth_methods_supported: ['none'],
    scopes_supported: ESCOPOS, client_id_metadata_document_supported: true, authorization_response_iss_parameter_supported: true,
  });
}

// ---------- Clientes (os assistentes)
/** Para onde o código pode ser enviado: https, o próprio computador da pessoa ou o esquema de um aplicativo instalado. */
function redirectValido(r: unknown): r is string {
  if (typeof r !== 'string' || r.length > 500) return false;
  let u: URL;
  try { u = new URL(r); } catch { return false; }
  if (u.hash || u.username || u.password) return false;
  if (u.protocol === 'https:') return true;
  if (u.protocol === 'http:') return LOCAL.test(u.hostname);
  return !/^(javascript|data|vbscript|file|blob|about|view-source|ws|wss|ftp|intent):$/.test(u.protocol) && /^[a-z][a-z0-9+.-]*:$/.test(u.protocol);
}
/** Igual ao registrado. No próprio computador a porta muda a cada vez (RFC 8252). */
export function redirectConfere(registrados: string[], pedido: string) {
  if (!redirectValido(pedido)) return false;
  if (registrados.includes(pedido)) return true;
  const p = new URL(pedido);
  if (p.protocol !== 'http:') return false;
  return registrados.some((r) => { const u = new URL(r); return u.protocol === 'http:' && u.hostname === p.hostname && u.pathname === p.pathname && u.search === p.search; });
}
const limparNome = (v: unknown) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ').trim().slice(0, 80) : '') || 'Assistente sem nome';

async function registrar(request: Request) {
  const texto = await request.text();
  if (texto.length > 20_000) return falha('invalid_client_metadata', 'Registro grande demais.');
  let d: { client_name?: unknown; redirect_uris?: unknown };
  try { d = JSON.parse(texto); } catch { return falha('invalid_client_metadata', 'JSON inválido.'); }
  const redirects = Array.isArray(d?.redirect_uris) ? d.redirect_uris : [];
  if (!redirects.length || redirects.length > 10 || !redirects.every(redirectValido)) return falha('invalid_redirect_uri', 'Informe de 1 a 10 redirect_uris válidos.');
  const db = await preparar(), agora = Date.now();
  // Registros antigos que ninguém usa mais saem; e há um teto por hora, porque este endereço é aberto
  await db.prepare('DELETE FROM mcp_clientes WHERE criado_em < ? AND id NOT IN (SELECT cliente_id FROM mcp_conexoes)').bind(agora - 90 * DIA).run();
  const n = await um<{ n: number }>('SELECT COUNT(*) n FROM mcp_clientes WHERE criado_em > ?', agora - HORA);
  if (n!.n >= REGISTROS_POR_HORA) return falha('temporarily_unavailable', 'Muitos registros agora. Tente mais tarde.', 429);
  const c = { id: crypto.randomUUID(), nome: limparNome(d.client_name) };
  await executar('INSERT INTO mcp_clientes (id, nome, redirects, criado_em) VALUES (?, ?, ?, ?)', c.id, c.nome, JSON.stringify(redirects), agora);
  return json({
    client_id: c.id, client_id_issued_at: Math.floor(agora / 1000), client_name: c.nome, redirect_uris: redirects,
    grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none',
  }, 201);
}

/** Procura o cliente: registrado aqui ou, se o client_id for um endereço https, no documento publicado por ele. */
export async function buscarCliente(id: string): Promise<Cliente | null> {
  await preparar();
  if (!id.startsWith('https://')) {
    const c = await um<{ id: string; nome: string; redirects: string }>('SELECT id, nome, redirects FROM mcp_clientes WHERE id = ?', id);
    return c && { ...c, redirects: JSON.parse(c.redirects) };
  }
  try {
    const u = new URL(id);
    if (id.length > 500 || u.pathname === '/' || u.hash || u.username || u.password) return null;
    const r = await fetch(u, { headers: { Accept: 'application/json' }, redirect: 'manual', signal: AbortSignal.timeout(8000) });
    if (!r.ok || Number(r.headers.get('content-length') ?? 0) > 50_000) return null;
    const texto = await r.text();
    if (texto.length > 50_000) return null;
    const d = JSON.parse(texto) as { client_id?: string; client_name?: string; redirect_uris?: unknown[] };
    if (d.client_id !== id || !Array.isArray(d.redirect_uris)) return null;
    // O nome é declarado pelo próprio assistente: o endereço junto mostra de quem é o documento
    return { id, nome: `${limparNome(d.client_name)} (${u.hostname})`, redirects: d.redirect_uris.filter(redirectValido) };
  } catch { return null; }
}

// ---------- Autorização (tela /admin/autorizar/)
export type Pedido = { cliente: Cliente; redirect: string; desafio: string; recurso: string; escopo: Escopo; state: string };

/** Endereço de volta para o assistente, com o resultado. */
export function enderecoVolta(redirect: string, state: string, url: URL, dados: Record<string, string>) {
  const u = new URL(redirect);
  for (const [k, v] of Object.entries({ ...dados, ...(state && { state }), iss: origemPublica(url) })) u.searchParams.set(k, v);
  return u.href;
}

/** Confere o pedido. `erro`: mostrar na tela (não dá para confiar no endereço de volta). `volta`: devolver o erro ao assistente. */
export async function lerPedido(url: URL): Promise<{ pedido: Pedido } | { erro: string } | { volta: string }> {
  const q = url.searchParams, t = (k: string) => q.get(k) ?? '';
  const cliente = t('client_id') ? await buscarCliente(t('client_id')) : null;
  if (!cliente) return { erro: 'Não reconhecemos o assistente que pediu acesso. Remova a conexão no assistente e adicione de novo.' };
  const redirect = t('redirect_uri') || (cliente.redirects.length === 1 ? cliente.redirects[0] : '');
  if (!redirectConfere(cliente.redirects, redirect)) return { erro: 'O endereço de retorno não é o que o assistente registrou. Por segurança, o acesso não foi liberado.' };
  const recusar = (error: string, error_description: string) => ({ volta: enderecoVolta(redirect, t('state'), url, { error, error_description }) });
  if (t('response_type') !== 'code') return recusar('unsupported_response_type', 'Use response_type=code.');
  if (t('code_challenge_method') !== 'S256' || !/^[\w-]{43}$/.test(t('code_challenge'))) return recusar('invalid_request', 'PKCE com S256 obrigatorio.');
  const recurso = recursoMcp(url);
  if (t('resource') && t('resource').replace(/\/+$/, '') !== recurso) return recusar('invalid_target', 'Recurso desconhecido.');
  const pedidos = t('scope').split(/\s+/);
  const escopo: Escopo = pedidos.includes('painel:leitura') && !pedidos.includes('painel') ? 'painel:leitura' : 'painel';
  return { pedido: { cliente, redirect, desafio: t('code_challenge'), recurso, escopo, state: t('state') } };
}

export async function criarCodigo(p: Pedido, usuarioId: number, escopo: Escopo) {
  const db = await preparar(), codigo = sortear(), agora = Date.now();
  await db.batch([
    db.prepare('DELETE FROM mcp_codigos WHERE expira < ?').bind(agora),
    db.prepare('DELETE FROM mcp_conexoes WHERE renovacao_expira < ?').bind(agora),
    db.prepare("DELETE FROM mcp_registro WHERE criado_em < datetime('now', '-180 days')"),
    db.prepare('INSERT INTO mcp_codigos (hash, cliente_id, cliente_nome, usuario_id, redirect, desafio, recurso, escopo, expira) VALUES (?,?,?,?,?,?,?,?,?)')
      .bind(await sha256(codigo), p.cliente.id, p.cliente.nome, usuarioId, p.redirect, p.desafio, p.recurso, escopo, agora + VALE_CODIGO),
  ]);
  return codigo;
}

// ---------- Tokens
async function novosTokens() {
  const acesso = `mart_at_${sortear()}`, renovacao = `mart_rt_${sortear()}`;
  return { acesso, renovacao, hashAcesso: await sha256(acesso), hashRenovacao: await sha256(renovacao) };
}
const entregar = (t: { acesso: string; renovacao: string }, escopo: string) =>
  json({ access_token: t.acesso, token_type: 'Bearer', expires_in: VALE_ACESSO / 1000, refresh_token: t.renovacao, scope: escopo });

async function token(request: Request) {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/x-www-form-urlencoded')) return falha('invalid_request', 'Envie como application/x-www-form-urlencoded.');
  const f = new URLSearchParams(await request.text()), t = (k: string) => f.get(k) ?? '';
  const db = await preparar(), agora = Date.now();

  if (t('grant_type') === 'authorization_code') {
    // Apagar ao ler: cada código vale uma vez só, mesmo com dois pedidos ao mesmo tempo
    const c = await db.prepare('DELETE FROM mcp_codigos WHERE hash = ? RETURNING *').bind(await sha256(t('code')))
      .first<{ cliente_id: string; cliente_nome: string; usuario_id: number; redirect: string; desafio: string; recurso: string; escopo: string; expira: number }>();
    if (!c || c.expira < agora || c.cliente_id !== t('client_id') || (t('redirect_uri') && t('redirect_uri') !== c.redirect)
      || !/^[\w.~-]{43,128}$/.test(t('code_verifier')) || (await sha256(t('code_verifier'))) !== c.desafio) return falha('invalid_grant', 'Codigo invalido ou vencido.');
    if (t('resource') && t('resource').replace(/\/+$/, '') !== c.recurso) return falha('invalid_target', 'Recurso desconhecido.');
    const n = await novosTokens();
    await executar('INSERT INTO mcp_conexoes (usuario_id, cliente_id, cliente_nome, recurso, escopo, acesso, acesso_expira, renovacao, renovacao_expira, renovado_em) VALUES (?,?,?,?,?,?,?,?,?,?)',
      c.usuario_id, c.cliente_id, c.cliente_nome, c.recurso, c.escopo, n.hashAcesso, agora + VALE_ACESSO, n.hashRenovacao, agora + VALE_RENOVACAO, agora);
    return entregar(n, c.escopo);
  }

  if (t('grant_type') === 'refresh_token') {
    const hash = await sha256(t('refresh_token'));
    const c = await um<{ id: number; cliente_id: string; escopo: string; renovacao: string; renovacao_expira: number; renovado_em: number }>(
      'SELECT c.id, c.cliente_id, c.escopo, c.renovacao, c.renovacao_expira, c.renovado_em FROM mcp_conexoes c JOIN usuarios u ON u.id = c.usuario_id WHERE c.renovacao = ? OR c.anterior = ?', hash, hash);
    if (!c || c.renovacao_expira < agora || c.cliente_id !== t('client_id')) return falha('invalid_grant', 'Conexao encerrada. Entre de novo.');
    if (c.renovacao !== hash && c.renovado_em < agora - FOLGA) {
      // Um token já trocado apareceu de novo: pode ter sido copiado, então a conexão inteira cai
      await encerrarConexao(c.id);
      return falha('invalid_grant', 'Conexao encerrada por seguranca. Entre de novo.');
    }
    const n = await novosTokens();
    const r = await executar('UPDATE mcp_conexoes SET acesso = ?, acesso_expira = ?, anterior = renovacao, renovacao = ?, renovacao_expira = ?, renovado_em = ? WHERE id = ? AND renovacao = ?',
      n.hashAcesso, agora + VALE_ACESSO, n.hashRenovacao, agora + VALE_RENOVACAO, agora, c.id, c.renovacao);
    if (!r.meta.changes) return falha('temporarily_unavailable', 'Renovacao em andamento. Tente de novo.', 503);
    return entregar(n, c.escopo);
  }
  return falha('unsupported_grant_type', 'Use authorization_code ou refresh_token.');
}

async function revogar(request: Request) {
  const hash = await sha256(new URLSearchParams(await request.text()).get('token') ?? '');
  await preparar();
  await executar('DELETE FROM mcp_conexoes WHERE acesso = ? OR renovacao = ?', hash, hash);
  return json({});
}

/** Quem está chamando o /mcp (null = sem token, vencido, encerrado ou feito para outro endereço). */
export async function autenticar(request: Request, url: URL): Promise<Acesso | null> {
  const tk = request.headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!tk) return null;
  await preparar();
  const c = await um<{ id: number; escopo: Escopo; cliente_nome: string; usuario_id: number; nome: string; email: string; usado: number }>(
    `SELECT c.id, c.escopo, c.cliente_nome, u.id usuario_id, u.nome, u.email, COALESCE(c.usado_em > datetime('now', '-5 minutes'), 0) usado
     FROM mcp_conexoes c JOIN usuarios u ON u.id = c.usuario_id WHERE c.acesso = ? AND c.acesso_expira > ? AND c.recurso = ?`, await sha256(tk), Date.now(), recursoMcp(url));
  if (!c) return null;
  if (!c.usado) await executar("UPDATE mcp_conexoes SET usado_em = datetime('now') WHERE id = ?", c.id);
  return { usuario: { id: c.usuario_id, nome: c.nome, email: c.email }, escopo: c.escopo, cliente: c.cliente_nome };
}

// ---------- Conexões (aba Assistentes, em Configurações)
export type Conexao = { id: number; cliente_nome: string; escopo: Escopo; criado_em: string; usado_em: string | null; usuario: string };
export async function listarConexoes() {
  await preparar();
  return todos<Conexao>('SELECT c.id, c.cliente_nome, c.escopo, c.criado_em, c.usado_em, u.nome usuario FROM mcp_conexoes c JOIN usuarios u ON u.id = c.usuario_id WHERE c.renovacao_expira > ? ORDER BY c.id DESC', Date.now());
}
export async function encerrarConexao(id: number) {
  await preparar();
  await executar('DELETE FROM mcp_conexoes WHERE id = ?', id);
}
/** Todas as conexões de um usuário (e os códigos ainda não usados). */
export async function encerrarConexoes(usuarioId: number) {
  const db = await preparar();
  await db.batch(['mcp_conexoes', 'mcp_codigos'].map((t) => db.prepare(`DELETE FROM ${t} WHERE usuario_id = ?`).bind(usuarioId)));
}

export async function registrarAcao(a: Acesso, ferramenta: string, alvo: string, ok: boolean) {
  await executar('INSERT INTO mcp_registro (quem, cliente, ferramenta, alvo, ok) VALUES (?, ?, ?, ?, ?)', a.usuario.nome, a.cliente, ferramenta, alvo, ok ? 1 : 0);
}
export async function ultimasAcoes() {
  await preparar();
  return todos<{ quem: string; ferramenta: string; alvo: string; ok: number; criado_em: string }>('SELECT quem, ferramenta, alvo, ok, criado_em FROM mcp_registro ORDER BY id DESC LIMIT 30');
}

// ---------- Rotas (chamadas pelo worker.ts, antes do Astro)
/** Atende /.well-known/oauth-* e /oauth/*. Devolve null quando o endereço não é daqui. */
export async function atenderOauth(request: Request, url: URL): Promise<Response | null> {
  const p = url.pathname.replace(/\/+$/, '');
  const doRecurso = p === '/.well-known/oauth-protected-resource' || p === '/.well-known/oauth-protected-resource/mcp';
  const doServidor = p === '/.well-known/oauth-authorization-server' || p === '/.well-known/openid-configuration';
  const acao = ({ '/oauth/registrar': registrar, '/oauth/token': token, '/oauth/revogar': revogar } as Record<string, (r: Request) => Promise<Response>>)[p];
  if (!doRecurso && !doServidor && !acao) return null;
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization, MCP-Protocol-Version', 'Access-Control-Max-Age': '86400' } });
  }
  if (doRecurso || doServidor) return request.method === 'GET' ? (doRecurso ? metadadosRecurso(url) : metadadosServidor(url)) : falha('invalid_request', 'Use GET.', 405);
  if (request.method !== 'POST') return falha('invalid_request', 'Use POST.', 405);
  return acao(request);
}
