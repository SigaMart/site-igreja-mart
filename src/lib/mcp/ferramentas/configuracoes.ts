// Configurações: WhatsApp, publicação do site, IA, redes sociais e usuários. Chaves e senhas entram, mas nunca são devolvidas.
import { z } from 'astro/zod';
import { SITE } from '../../../config/site';
import { executar, gravarConfig, lerConfig, todos, um } from '../../admin/db';
import { salvarCanal } from '../../admin/canais';
import { atualizarModelos, modelosSalvos } from '../../admin/ia';
import { consultarSaldo } from '../../admin/redes';
import { criarUsuario, excluirUsuario, trocarSenha } from '../../admin/usuarios';
import type { Canal } from '../../admin/whatsapp';
import { existe, ferramenta, id, opcional, texto } from '../tipos';

const tem = async (k: string) => !!(await lerConfig(k));
const servidor = (u: string) => { try { return new URL(u).origin; } catch { return ''; } };
const usuario = async (n: number) => existe(await um<{ nome: string; email: string }>('SELECT nome, email FROM usuarios WHERE id = ?', n), 'Usuário');
const canalAtual = () => um<Canal>('SELECT * FROM canais ORDER BY id LIMIT 1');

export const CONFIGURACOES = [
  ferramenta({
    nome: 'configuracoes_ver', titulo: 'Configurações', tipo: 'leitura', descricao: 'Configurações do painel. Chaves e senhas aparecem só como configuradas ou não.', entrada: {},
    executar: async () => {
      const c = await canalAtual();
      return {
        whatsapp: c && { id: c.id, nome: c.nome, provedor: c.provedor, url: c.url, instancia: c.instancia, usuario: c.usuario, chave_configurada: !!(c.apikey || c.senha) },
        site: { url_publica: await lerConfig('url_publica', SITE.urlPublica), github_repo: await lerConfig('github_repo', 'SigaMart/site-igreja-mart'), github_branch: await lerConfig('github_branch', 'main'), github_token_configurado: await tem('github_token') },
        ia: { chave_configurada: await tem('ia_openai_chave'), modelo: await lerConfig('ia_openai_modelo', 'gpt-4o-mini'), modelos: await modelosSalvos() },
        redes_sociais: { chave_configurada: await tem('redes_scrape_chave'), creditos: Number(await lerConfig('redes_creditos')) || null, frequencia: await lerConfig('redes_frequencia', 'diaria') },
      };
    },
  }),
  ferramenta({
    nome: 'config_whatsapp_salvar', titulo: 'Configurar o canal de WhatsApp', tipo: 'exclusao', externo: true, descricao: 'Cadastra ou altera o canal (Evolution API ou GoWA). Ao alterar, envie só o que muda; se mudar o servidor, envie também a chave ou a senha.',
    entrada: { nome: opcional.texto('Nome do canal', 80), provedor: z.enum(['evolution', 'gowa']).optional(), url: z.string().max(500).regex(/^https?:\/\/\S+$/).optional().describe('Endereço do servidor'), instancia: opcional.texto('Instância', 120), apikey: opcional.texto('Chave (Evolution)', 500), usuario: opcional.texto('Usuário (GoWA)', 120), senha: opcional.texto('Senha (GoWA)', 200) },
    confirmar: async (a) => { const c = await canalAtual(); return `Vai ${c ? `alterar o canal "${c.nome}"` : 'cadastrar o canal de WhatsApp'}${a.url && a.url !== c?.url ? `, usando o servidor ${a.url}` : ''}. Uma configuração errada para os envios.`; },
    executar: async (a) => {
      const c = await canalAtual();
      // A chave guardada só vale para o servidor em que foi cadastrada: não pode ir parar em outro endereço
      if (c && a.url && servidor(a.url) !== servidor(c.url) && ((c.apikey && !a.apikey) || (c.senha && !a.senha))) throw new Error('O servidor mudou. Envie também a chave (Evolution) ou a senha (GoWA) dele.');
      const aviso = await salvarCanal(c?.id ?? 0, { nome: a.nome?.trim() || c?.nome || '', provedor: a.provedor ?? c?.provedor ?? 'evolution', url: a.url ?? c?.url ?? '', apikey: a.apikey ?? '', instancia: a.instancia ?? c?.instancia ?? '', usuario: a.usuario ?? c?.usuario ?? '', senha: a.senha ?? '' });
      return `Canal salvo.${aviso}`;
    },
  }),
  ferramenta({
    nome: 'config_whatsapp_excluir', titulo: 'Excluir o canal de WhatsApp', tipo: 'exclusao', descricao: 'Exclui o canal. Os envios agendados deixam de sair.', entrada: {},
    confirmar: async () => { const c = existe(await canalAtual(), 'Canal'), n = (await um<{ n: number }>("SELECT COUNT(*) n FROM envios WHERE status IN ('agendado','enviando')"))!.n; return `Vai excluir o canal "${c.nome}" e as credenciais dele. Há ${n} envio(s) na fila que não vão sair.`; },
    executar: async () => { await executar('DELETE FROM canais WHERE id = ?', existe(await canalAtual(), 'Canal').id); return 'Canal excluído.'; },
  }),
  ferramenta({
    nome: 'config_site_salvar', titulo: 'Configurar a publicação do site', tipo: 'exclusao', descricao: 'Muda o repositório do GitHub, o ramo, o token ou o endereço público do site. Só os campos enviados mudam.',
    entrada: { github_repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/).max(150).optional().describe('dono/repositorio'), github_branch: z.string().regex(/^[\w./-]+$/).max(100).optional(), github_token: opcional.texto('Token do GitHub', 500), url_publica: z.string().regex(/^https:\/\/[\w.-]+\/?$/).max(200).optional().describe('Ex.: https://igrejamart.com.br') },
    confirmar: (a) => `Vai mudar a publicação do site: ${Object.entries(a).filter(([k, v]) => v && k !== 'confirmar').map(([k, v]) => (k === 'github_token' ? 'token novo do GitHub' : `${k} = ${v}`)).join('; ') || 'nada'}. Um valor errado impede salvar devocionais e textos ou quebra os links das mensagens.`,
    executar: async (a) => { for (const [k, v] of Object.entries(a)) if (v) await gravarConfig(k, v.trim()); return 'Configurações do site salvas.'; },
  }),
  ferramenta({
    nome: 'config_ia_salvar', titulo: 'Configurar a IA do painel', tipo: 'escrita', externo: true, descricao: 'Muda a chave da OpenAI e/ou o modelo. Com atualizar_modelos, busca a lista de modelos da chave.',
    entrada: { chave: opcional.texto('Chave da OpenAI', 500), modelo: opcional.texto('Modelo', 100), atualizar_modelos: opcional.sim('Buscar os modelos disponíveis') },
    executar: async (a) => {
      // Buscar a lista confere a chave nova antes de guardar
      const modelos = a.chave || a.atualizar_modelos ? await atualizarModelos(a.chave?.trim() || undefined) : await modelosSalvos();
      if (a.modelo && modelos.length && !modelos.includes(a.modelo.trim())) throw new Error(`Modelo não disponível para essa chave. Disponíveis: ${modelos.join(', ')}.`);
      if (a.chave) await gravarConfig('ia_openai_chave', a.chave.trim());
      if (a.modelo) await gravarConfig('ia_openai_modelo', a.modelo.trim());
      return { modelo: await lerConfig('ia_openai_modelo', 'gpt-4o-mini'), modelos };
    },
  }),
  ferramenta({
    nome: 'config_redes_chave', titulo: 'Chave das redes sociais', tipo: 'escrita', externo: true, descricao: 'Confere e guarda a chave do ScrapeCreators. Perfis e frequência ficam em redes_perfil_salvar e redes_configurar.', entrada: { chave: texto('API key do ScrapeCreators', 500) },
    executar: async (a) => { const creditos = await consultarSaldo(a.chave); await gravarConfig('redes_scrape_chave', a.chave); return { ok: true, creditos }; },
  }),
  ferramenta({
    nome: 'usuarios_listar', titulo: 'Usuários do painel', tipo: 'leitura', descricao: 'Quem pode entrar no painel.', entrada: {},
    executar: async (_, ctx) => (await todos<{ id: number; nome: string; email: string }>('SELECT id, nome, email FROM usuarios ORDER BY nome')).map((u) => ({ ...u, voce: u.id === ctx.usuario.id })),
  }),
  ferramenta({
    nome: 'usuario_criar', titulo: 'Criar usuário', tipo: 'exclusao', descricao: 'Cria um usuário com acesso total ao painel. Prefira uma senha provisória: a pessoa troca depois, em Configurações → Usuários.', entrada: { nome: texto('Nome', 100), email: z.email().max(150), senha: z.string().min(8).max(200).describe('Senha provisória, de 8 caracteres ou mais') },
    confirmar: (a) => `Vai dar acesso total ao painel para ${a.nome} (${a.email}), incluindo dados de membros e pedidos de oração.`,
    executar: async (a) => ({ id: await criarUsuario(a.nome, a.email, a.senha) }),
  }),
  ferramenta({
    nome: 'usuario_excluir', titulo: 'Excluir usuário', tipo: 'exclusao', descricao: 'Tira o acesso de uma pessoa ao painel e encerra as conexões MCP dela.', entrada: { id: id('do usuário') },
    confirmar: async (a, ctx) => { if (a.id === ctx.usuario.id) throw new Error('Você não pode excluir o seu próprio usuário.'); const u = await usuario(a.id); return `Vai tirar o acesso de ${u.nome} (${u.email}) ao painel.`; },
    executar: async (a, ctx) => { await usuario(a.id); await excluirUsuario(a.id, ctx.usuario.id); return 'Usuário excluído.'; },
  }),
  ferramenta({
    nome: 'minha_senha_trocar', titulo: 'Trocar a minha senha', tipo: 'exclusao', descricao: 'Troca a senha de quem está conectado e encerra as conexões MCP dessa pessoa, inclusive esta. As senhas ficam visíveis nesta conversa: sugira antes trocar em Configurações → Usuários.', entrada: { senha_atual: texto('Senha atual', 200), senha_nova: z.string().min(8).max(200) },
    confirmar: (_, ctx) => `Vai trocar a senha de ${ctx.usuario.nome} e encerrar as conexões, inclusive esta: será preciso entrar de novo.`,
    executar: async (a, ctx) => { await trocarSenha(ctx.usuario.id, a.senha_atual, a.senha_nova); return 'Senha alterada. Esta conexão foi encerrada: entre de novo.'; },
  }),
];
