// Cadastro do canal de WhatsApp (Configurações e MCP). Por enquanto, um canal só.
import { executar, um } from './db';
import { criarInstancia, type Canal } from './whatsapp';

export type DadosCanal = { nome: string; provedor: string; url: string; apikey: string; instancia: string; usuario: string; senha: string };

/** Cria (id 0) ou altera o canal. Apikey e senha em branco mantêm o valor atual. Devolve um aviso, se houver. */
export async function salvarCanal(id: number, d: DadosCanal) {
  if (!id && (await um('SELECT id FROM canais LIMIT 1'))) throw new Error('Já existe um canal. Edite o atual ou exclua-o antes de cadastrar outro.');
  if (!d.nome || !d.url) throw new Error('Preencha o nome e o endereço do servidor.');
  const atual = id ? await um<Canal>('SELECT * FROM canais WHERE id = ?', id) : null;
  const dados = [d.nome, d.provedor, d.url, d.apikey || atual?.apikey || null, d.instancia || null, d.usuario || null, d.senha || atual?.senha || null];
  if (id) await executar('UPDATE canais SET nome=?, provedor=?, url=?, apikey=?, instancia=?, usuario=?, senha=? WHERE id=?', ...dados, id);
  else id = Number((await executar('INSERT INTO canais (nome, provedor, url, apikey, instancia, usuario, senha) VALUES (?,?,?,?,?,?,?)', ...dados)).meta.last_row_id);
  const canal = await um<Canal>('SELECT * FROM canais WHERE id = ?', id);
  if (canal?.provedor === 'evolution' && canal.instancia) {
    try { await criarInstancia(canal); } catch (e) { return ` (não consegui criar a instância: ${String(e).slice(0, 120)})`; }
  }
  return '';
}
