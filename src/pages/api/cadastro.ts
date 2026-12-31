// Formulário público de cadastro (/cadastro/).
// GET: diz se o cadastro está aberto e entrega a senha do formulário. POST: grava.
// Cada etapa do formulário é gravada (parcial: true); a última conclui e devolve o convite do grupo.
// A resposta nunca conta se alguém já era cadastrado (evita que descubram quem frequenta a igreja).
import type { APIRoute } from 'astro';
import { executar, lerConfig, um } from '../../lib/admin/db';
import { receberFoto, registrarFormulario, validar } from '../../lib/admin/membros';
import { codificar, conferirSenha, conferirTurnstile, dentroDoLimite, gerarSenha, turnstile } from '../../lib/admin/protecao';
import { lerFoto, MAX_FAMILIARES, PARENTESCOS } from '../../lib/membros';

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
  if (texto.length > 450_000) return json({ erro: 'Cadastro grande demais.' }, 413);
  let c: Record<string, unknown>;
  try { c = JSON.parse(texto); } catch { return json({ erro: 'Formato inválido.' }, 400); }
  if (!c || typeof c !== 'object') return json({ erro: 'Formato inválido.' }, 400);
  // A foto só vem na etapa em que foi escolhida; o resto do cadastro é texto e tem que ser pequeno
  const { foto: fotoBruta, ...resto } = c;
  if (JSON.stringify(resto).length > 40_000) return json({ erro: 'Cadastro grande demais.' }, 413);
  const sucesso = async () => json({ ok: true, grupo: await lerConfig('cadastro_grupo') });
  if (c.site) return json({ ok: true, grupo: '' }); // campo escondido preenchido: robô (finge que deu certo)

  let nonce: string, titular, familiares, foto: string | undefined;
  try {
    nonce = await conferirSenha(String(c.senha ?? ''));
    if (c.termos !== true || c.verdade !== true) throw new Error('É preciso aceitar os termos para enviar o cadastro.');
    titular = validar((c.titular ?? {}) as Record<string, unknown>, true);
    const lista = Array.isArray(c.familiares) ? c.familiares : [];
    if (lista.length > MAX_FAMILIARES) throw new Error(`Inclua até ${MAX_FAMILIARES} pessoas por vez.`);
    familiares = lista.map((f: Record<string, unknown>) => {
      const parentesco = String(f?.parentesco ?? '');
      if (!Object.hasOwn(PARENTESCOS, parentesco)) throw new Error('Diga quem é cada pessoa para você.');
      return { ...validar(f, false), parentesco };
    });
    if (fotoBruta !== undefined) foto = fotoBruta === '' ? '' : lerFoto(fotoBruta);
  } catch (e) {
    return json({ erro: (e as Error).message }, 400);
  }

  const final = c.parcial !== true;
  type Envio = { membro_id: number | null; novo: number; concluido: number };
  const envio = await um<Envio>('SELECT membro_id, novo, concluido FROM membros_envios WHERE nonce = ?', nonce);
  // Última etapa repetida (internet caiu na resposta, toque duplo): já está gravado
  if (envio?.concluido) return sucesso();

  const ocupado = () => json({ erro: 'Ainda estamos salvando. Aguarde um instante e toque de novo.' }, 409);
  if (envio) {
    // Etapas seguintes: a verificação já foi feita na primeira. Uma gravação por vez, com um teto por formulário.
    const vez = await executar('UPDATE membros_envios SET ocupado = unixepoch(), vezes = vezes + 1 WHERE nonce = ? AND vezes < 60 AND (ocupado IS NULL OR ocupado < unixepoch() - 30)', nonce);
    if (!vez.meta.changes) return ocupado();
  } else {
    const ip = request.headers.get('cf-connecting-ip') ?? clientAddress ?? '';
    const ipHash = await codificar(`ip:${ip}`), telHash = await codificar(`tel:${titular.telefone}`);
    if (!(await dentroDoLimite(ipHash, telHash))) return json({ erro: 'Recebemos muitos cadastros agora. Tente de novo mais tarde.' }, 429);

    const ts = await turnstile();
    if (ts) {
      const humano = await conferirTurnstile(ts.secreta, String(c.turnstile ?? ''), ip).catch((e) => { console.error('turnstile', e); return false; });
      if (!humano) return json({ erro: 'A verificação de segurança não foi concluída. Aguarde ela carregar e tente de novo.' }, 403);
    }
    const reserva = await executar('INSERT OR IGNORE INTO membros_envios (nonce, ip_hash, tel_hash, ocupado) VALUES (?, ?, ?, unixepoch())', nonce, ipHash, telHash);
    if (!reserva.meta.changes) return ocupado();
  }

  try {
    const r = await registrarFormulario(titular, final ? familiares : [], c.avisos === true, envio?.membro_id ? { id: envio.membro_id, novo: !!envio.novo } : null, final);
    if (foto !== undefined) await receberFoto(r.id, r.novo, foto);
    await executar('UPDATE membros_envios SET membro_id = ?, novo = ?, concluido = ?, ocupado = NULL WHERE nonce = ?', r.id, r.novo ? 1 : 0, final ? 1 : 0, nonce);
  } catch (e) {
    console.error('cadastro', e);
    await executar(envio ? 'UPDATE membros_envios SET ocupado = NULL WHERE nonce = ?' : 'DELETE FROM membros_envios WHERE nonce = ?', nonce);
    return json({ erro: 'Não conseguimos gravar agora. Tente de novo em instantes.' }, 500);
  }
  if (!final) return json({ ok: true });
  await executar("DELETE FROM membros_envios WHERE criado_em < datetime('now', '-2 days')");
  return sucesso();
};
