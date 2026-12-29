// Formulário público de cadastro (/cadastro/).
// GET: diz se o cadastro está aberto e entrega a senha do formulário. POST: grava.
// A resposta nunca conta se alguém já era cadastrado (evita que descubram quem frequenta a igreja).
import type { APIRoute } from 'astro';
import { executar, lerConfig, um } from '../../lib/admin/db';
import { registrarFormulario, validar } from '../../lib/admin/membros';
import { codificar, conferirSenha, conferirTurnstile, dentroDoLimite, gerarSenha, turnstile } from '../../lib/admin/protecao';
import { MAX_FAMILIARES, PARENTESCOS } from '../../lib/membros';

export const prerender = false;

const json = (dados: object, status = 200) => Response.json(dados, { status, headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });
const aberto = async () => (await lerConfig('cadastro_aberto', '1')) === '1';

export const GET: APIRoute = async () => {
  if (!(await aberto())) return json({ aberto: false });
  return json({ aberto: true, senha: await gerarSenha(), turnstile: (await turnstile())?.site ?? '' });
};

export const POST: APIRoute = async ({ request, clientAddress }) => {
  // Só JSON: um formulário de outro site não consegue enviar este tipo sem a permissão do navegador
  if (!request.headers.get('content-type')?.startsWith('application/json')) return json({ erro: 'Formato inválido.' }, 415);
  if (!(await aberto())) return json({ erro: 'O cadastro está fechado no momento.' }, 403);

  const texto = await request.text();
  if (texto.length > 40_000) return json({ erro: 'Cadastro grande demais.' }, 413);
  let c: Record<string, unknown>;
  try { c = JSON.parse(texto); } catch { return json({ erro: 'Formato inválido.' }, 400); }
  if (!c || typeof c !== 'object') return json({ erro: 'Formato inválido.' }, 400);
  const sucesso = async () => json({ ok: true, grupo: await lerConfig('cadastro_grupo') });
  if (c.site) return json({ ok: true, grupo: '' }); // campo escondido preenchido: robô (finge que deu certo)

  let nonce: string, titular, familiares;
  try {
    nonce = await conferirSenha(String(c.senha ?? ''));
    if (c.termos !== true || c.verdade !== true) throw new Error('É preciso aceitar os termos para enviar o cadastro.');
    titular = validar((c.titular ?? {}) as Record<string, unknown>, true);
    const lista = Array.isArray(c.familiares) ? c.familiares : [];
    if (lista.length > MAX_FAMILIARES) throw new Error(`Cadastre até ${MAX_FAMILIARES} familiares por vez.`);
    familiares = lista.map((f: Record<string, unknown>) => {
      const parentesco = String(f?.parentesco ?? '');
      if (!Object.hasOwn(PARENTESCOS, parentesco)) throw new Error('Escolha o parentesco de cada familiar.');
      return { ...validar(f, false), parentesco };
    });
  } catch (e) {
    return json({ erro: (e as Error).message }, 400);
  }

  // Mesmo envio repetido (internet caiu na resposta, toque duplo): já está gravado
  if (await um('SELECT 1 FROM membros_envios WHERE nonce = ?', nonce)) return sucesso();

  const ip = request.headers.get('cf-connecting-ip') ?? clientAddress ?? '';
  const ipHash = await codificar(`ip:${ip}`), telHash = await codificar(`tel:${titular.telefone}`);
  if (!(await dentroDoLimite(ipHash, telHash))) return json({ erro: 'Recebemos muitos cadastros agora. Tente de novo mais tarde.' }, 429);

  const ts = await turnstile();
  if (ts) {
    const humano = await conferirTurnstile(ts.secreta, String(c.turnstile ?? ''), ip).catch((e) => { console.error('turnstile', e); return false; });
    if (!humano) return json({ erro: 'A verificação de segurança não foi concluída. Aguarde ela carregar e tente de novo.', verificar: true }, 403);
  }

  const reserva = await executar('INSERT OR IGNORE INTO membros_envios (nonce, ip_hash, tel_hash) VALUES (?, ?, ?)', nonce, ipHash, telHash);
  if (!reserva.meta.changes) return sucesso();
  try {
    await registrarFormulario(titular, familiares, c.avisos === true);
  } catch (e) {
    console.error('cadastro', e);
    await executar('DELETE FROM membros_envios WHERE nonce = ?', nonce);
    return json({ erro: 'Não conseguimos gravar agora. Tente de novo em instantes.', verificar: true }, 500);
  }
  await executar("DELETE FROM membros_envios WHERE criado_em < datetime('now', '-2 days')");
  return sucesso();
};
