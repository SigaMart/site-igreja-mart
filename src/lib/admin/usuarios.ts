// Usuários do painel (Configurações e MCP). Excluir a pessoa ou trocar a senha encerra as conexões MCP dela.
import { conferirSenha, gerarHash } from './auth';
import { executar, um } from './db';
import { encerrarConexoes } from '../mcp/oauth';

export async function criarUsuario(nome: string, email: string, senha: string) {
  if (!nome || !email) throw new Error('Preencha o nome e o e-mail.');
  if (senha.length < 8) throw new Error('A senha precisa ter pelo menos 8 caracteres.');
  email = email.toLowerCase();
  if (await um('SELECT 1 FROM usuarios WHERE email = ?', email)) throw new Error('Já existe um usuário com esse e-mail.');
  return Number((await executar('INSERT INTO usuarios (nome, email, senha) VALUES (?, ?, ?)', nome, email, await gerarHash(senha))).meta.last_row_id);
}

export async function excluirUsuario(id: number, eu: number) {
  if (id === eu) throw new Error('Você não pode excluir o seu próprio usuário.');
  await encerrarConexoes(id);
  await executar('DELETE FROM usuarios WHERE id = ?', id);
}

export async function trocarSenha(eu: number, atual: string, nova: string) {
  const u = await um<{ senha: string }>('SELECT senha FROM usuarios WHERE id = ?', eu);
  if (!u || !(await conferirSenha(atual, u.senha))) throw new Error('Senha atual incorreta.');
  if (nova.length < 8) throw new Error('A nova senha precisa ter pelo menos 8 caracteres.');
  await executar('UPDATE usuarios SET senha = ? WHERE id = ?', await gerarHash(nova), eu);
  await encerrarConexoes(eu);
}
