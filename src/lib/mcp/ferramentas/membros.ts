// Membros: lista, ficha, aprovações, família, duplicados e ajustes do cadastro público.
import { z } from 'astro/zod';
import { SITE } from '../../../config/site';
import { executar, fmtSqlite, gravarConfig, lerConfig, todos, um } from '../../admin/db';
import { aniversariantes, carregarConexoes } from '../../admin/conexoes';
import { definirCargo, marcarChefe, mudarSituacao, resolverPendente, salvarFicha, type DadosFicha } from '../../admin/ficha';
import { excluirMembro, filtrarMembros, gravarFoto, historico, juntar, lerLista, lerPendente, nomeCompleto, parentesDe, SQL_DUPLICADOS, vincular, type Membro } from '../../admin/membros';
import { salvarTurnstile } from '../../admin/protecao';
import { hojeBr } from '../../admin/redes';
import { CAMPOS, CARGOS, CARGO_MAX, fmtTelefone, idade, INTERESSES, NOMES_CAMPOS, OPCOES, PARENTESCOS, lerFoto, type Campo } from '../../membros';
import { bytesParaB64, campoArquivo, lerArquivo } from '../arquivos';
import { Conteudo, existe, ferramenta, id, limite, opcional, pular } from '../tipos';

const abrir = async (n: number) => existe(await um<Membro>('SELECT * FROM membros WHERE id = ?', n), 'Cadastro');
const relacao = z.enum(OPCOES.relacao as [string, ...string[]]).optional().describe('Relação com a igreja');
const parentesco = z.enum(Object.keys(PARENTESCOS) as [string, ...string[]]);
const filtros = { busca: opcional.texto('Nome, telefone ou e-mail', 80), situacao: z.enum(['novo', 'confirmado', 'arquivado', 'pendente', 'chefe']).optional().describe('pendente = com dados novos para aprovar; chefe = chefes de família. Sem isso: todos, menos os arquivados'), relacao, cargo: opcional.texto('Cargo exato, ou * para todos que têm cargo', CARGO_MAX), interesse: opcional.texto('Interesse exato, ex.: Louvor', 60) };
const consulta = (a: { busca?: string; situacao?: string; relacao?: string; cargo?: string; interesse?: string }) =>
  new URLSearchParams(Object.entries({ q: a.busca, status: a.situacao, relacao: a.relacao, cargo: a.cargo, interesse: a.interesse }).filter((x): x is [string, string] => !!x[1]));
const legivel = (c: string, v: string) => (c === 'interesses' ? lerLista(v) : c === 'telefone' ? fmtTelefone(v) : c === 'foto' ? 'nova foto' : c === 'aceita_avisos' ? 'sim' : v);

// Campos da ficha: os de lista fechada viram opções ('' limpa o campo)
const camposFicha = Object.fromEntries(NOMES_CAMPOS.map((c) => {
  const [rotulo, max] = CAMPOS[c], opcoes = (OPCOES as Record<string, readonly string[]>)[c];
  return [c, opcoes ? z.enum(['', ...opcoes]).optional().describe(rotulo) : z.string().max(max).optional().describe(rotulo + (c === 'nascimento' ? ' (AAAA-MM-DD)' : c === 'telefone' ? ', com DDD' : ''))];
})) as unknown as Record<Campo, z.ZodOptional<z.ZodString>>;

export const MEMBROS = [
  ferramenta({
    nome: 'membros_listar', titulo: 'Membros', tipo: 'leitura', descricao: 'Pessoas cadastradas, com busca e filtros. Traz um resumo; abra a ficha com membro_ver. Traz também o link da planilha com os mesmos filtros.',
    entrada: { ...filtros, limite: limite(50, 300), pular },
    executar: async (a, ctx) => {
      const q = consulta(a), lista = await filtrarMembros(q, 100_000);
      return {
        total: lista.length, planilha: `${ctx.origem}/api/admin/membros/?${q}`,
        membros: lista.slice(a.pular, a.pular + a.limite).map((m) => ({ id: m.id, nome: nomeCompleto(m), telefone: fmtTelefone(m.telefone), idade: idade(m.nascimento), relacao: m.relacao, cargo: m.cargo, situacao: m.status, familiares: m.familia, chefe_familia: !!m.chefe_familia, dados_para_aprovar: !!m.pendente })),
      };
    },
  }),
  ferramenta({
    nome: 'membros_resumo', titulo: 'Números, famílias e afastados', tipo: 'leitura', descricao: 'Visão geral dos membros: totais, perfil, aniversariantes, quem quer se batizar, famílias e pessoas mais afastadas (sem ligação com ninguém ou que não frequentam). Não mede presença nos cultos.',
    entrada: { dias_aniversarios: z.number().int().min(0).max(366).default(30).describe('Aniversários de hoje até daqui a tantos dias'), limite: limite(50, 300) },
    executar: async (a) => {
      const { pessoas, grau, familias, afastados } = await carregarConexoes(), quem = (p: { id: number; nome: string; sobrenome: string }) => ({ id: p.id, nome: nomeCompleto(p) });
      const por = (campo: 'relacao' | 'cargo' | 'sexo' | 'estado_civil' | 'como_conheceu') => pessoas.reduce<Record<string, number>>((c, p) => { const k = p[campo] || 'Não informado'; c[k] = (c[k] ?? 0) + 1; return c; }, {});
      return {
        pessoas: pessoas.length, por_relacao: por('relacao'), por_cargo: Object.fromEntries(Object.entries(por('cargo')).filter(([c]) => c !== 'Não informado')), por_sexo: por('sexo'), por_estado_civil: por('estado_civil'), como_conheceram: por('como_conheceu'), sem_ligacao: pessoas.filter((p) => !grau.get(p.id)).length,
        aniversarios: aniversariantes(pessoas, hojeBr(), a.dias_aniversarios).slice(0, a.limite).map((x) => ({ ...quem(x.p), dia: x.data, faz: x.faz })),
        querem_batizar: pessoas.filter((p) => ['Sim', 'Quero saber mais'].includes(p.quer_batizar)).slice(0, a.limite).map((p) => ({ ...quem(p), resposta: p.quer_batizar })),
        total_familias: familias.length, familias: familias.slice(0, a.limite).map((f) => ({ pessoas: f.pessoas.map((p) => ({ ...quem(p), ...(p.chefe_familia && { chefe: true }) })), tem_chefe: f.temChefe })),
        total_afastados: afastados.length, afastados: afastados.slice(0, a.limite).map((x) => ({ ...quem(x.pessoa), sinais: x.sinais })),
      };
    },
  }),
  ferramenta({
    nome: 'membro_ver', titulo: 'Abrir ficha de membro', tipo: 'leitura', descricao: 'Ficha completa: dados, dados novos à espera de aprovação, família, amigos e histórico.', entrada: { id: id('do membro') },
    executar: async (a, ctx) => {
      const m = await abrir(a.id), pend = Object.entries(lerPendente(m.pendente));
      return {
        id: m.id, ...Object.fromEntries(NOMES_CAMPOS.map((c) => [c, m[c]])), telefone: fmtTelefone(m.telefone), idade: idade(m.nascimento), interesses: lerLista(m.interesses), anotacao: m.anotacao,
        situacao: m.status, aceita_avisos: !!m.aceita_avisos, chefe_familia: !!m.chefe_familia, cargo: m.cargo, origem: m.origem, aceitou_termos_em: m.termos_em, cadastro_em: fmtSqlite(m.criado_em),
        tem_foto: !!(await um("SELECT 1 FROM membros_fotos WHERE membro_id = ? AND foto != ''", a.id)),
        para_aprovar: Object.fromEntries(pend.map(([c, v]) => [c, { atual: c === 'foto' ? 'foto atual' : legivel(c, String((m as Record<string, unknown>)[c] ?? '')), novo: legivel(c, String(v)) }])),
        ligacoes: (await parentesDe(a.id)).map((p) => ({ id: p.id, nome: nomeCompleto(p), e: p.parentesco })),
        possiveis_duplicados: await todos(`SELECT d.a_id, d.b_id, d.motivo ${SQL_DUPLICADOS} AND (d.a_id = ? OR d.b_id = ?)`, a.id, a.id),
        historico: (await todos<{ quem: string; texto: string; criado_em: string }>('SELECT quem, texto, criado_em FROM membros_historico WHERE membro_id = ? ORDER BY id DESC LIMIT 30', a.id)).map((h) => ({ ...h, criado_em: fmtSqlite(h.criado_em) })),
        ficha: `${ctx.origem}/admin/membros/ficha/?id=${m.id}`,
      };
    },
  }),
  ferramenta({
    nome: 'membro_salvar', titulo: 'Cadastrar ou alterar membro', tipo: 'escrita', descricao: `Sem id cadastra (nome e sobrenome obrigatórios; entra confirmado); com id altera só os campos enviados. Interesses mais usados: ${Object.values(INTERESSES).flat().join(', ')}.`,
    entrada: { id: opcional.id('Membro a alterar'), ...camposFicha, interesses: z.array(z.string().max(60)).max(25).optional().describe('Substitui todos os interesses'), anotacao: opcional.texto('Anotação interna da equipe', 4000), aceita_avisos: opcional.sim('Aceitou receber avisos'), chefe_familia: opcional.sim('Marcado como chefe de família'), cargo: opcional.texto(`Cargo na igreja; vazio tira. Usados: ${CARGOS.join(', ')}; também aceita outro`, CARGO_MAX) },
    executar: async (a, ctx) => {
      const m = a.id ? await abrir(a.id) : null, novos = a as unknown as Partial<Record<Campo, string>>;
      const dados = Object.fromEntries(NOMES_CAMPOS.map((c) => [c, novos[c] ?? m?.[c] ?? ''])) as Record<Campo, string>;
      // Número de outro país fica gravado sem o "+", que a conferência exige
      if (novos.telefone === undefined && m?.telefone && !m.telefone.startsWith('55')) dados.telefone = `+${m.telefone}`;
      const n = await salvarFicha(a.id ?? 0, { ...dados, interesses: a.interesses ?? lerLista(m?.interesses ?? null), anotacao: a.anotacao ?? m?.anotacao ?? '', aceita_avisos: a.aceita_avisos ?? !!m?.aceita_avisos } as DadosFicha, ctx.usuario.nome);
      if (a.chefe_familia !== undefined && a.chefe_familia !== !!m?.chefe_familia) await marcarChefe(n, a.chefe_familia, ctx.usuario.nome);
      if (a.cargo !== undefined) await definirCargo(await abrir(n), a.cargo, ctx.usuario.nome);
      const dup = (await um<{ n: number }>(`SELECT COUNT(*) n ${SQL_DUPLICADOS} AND (d.a_id = ? OR d.b_id = ?)`, n, n))!.n;
      return { id: n, ficha: `${ctx.origem}/admin/membros/ficha/?id=${n}`, ...(dup && { aviso: 'Pode haver outro cadastro da mesma pessoa. Veja membros_duplicados_listar.' }) };
    },
  }),
  ferramenta({
    nome: 'membro_situacao', titulo: 'Confirmar, arquivar ou reativar', tipo: 'escrita', descricao: 'Muda a situação do cadastro. Confirmado que aceita avisos entra em Contatos com a etiqueta "membros".', entrada: { id: id('do membro'), situacao: z.enum(['novo', 'confirmado', 'arquivado']).describe('novo = reativar para conferir') },
    executar: async (a, ctx) => { await abrir(a.id); await mudarSituacao(a.id, a.situacao, ctx.usuario.nome); return 'Situação alterada.'; },
  }),
  ferramenta({
    nome: 'membro_pendencias_resolver', titulo: 'Aprovar ou descartar dados novos', tipo: 'exclusao', descricao: 'Resolve os dados que a pessoa enviou de novo pelo formulário (para_aprovar em membro_ver). Aprova os campos citados e descarta os outros; com aprovar vazio, descarta todos.',
    entrada: { id: id('do membro'), aprovar: z.array(z.string().max(40)).max(30).describe('Nomes dos campos a aprovar') },
    confirmar: async (a) => {
      const m = await abrir(a.id), pend = Object.keys(lerPendente(m.pendente));
      if (!pend.length) throw new Error('Este cadastro não tem dados para aprovar.');
      const estranho = a.aprovar.filter((c) => !pend.includes(c));
      if (estranho.length) throw new Error(`Não estão à espera de aprovação: ${estranho.join(', ')}. Pendentes: ${pend.join(', ')}.`);
      const fora = pend.filter((c) => !a.aprovar.includes(c));
      return `${nomeCompleto(m)}: vai ${a.aprovar.length ? `aprovar ${a.aprovar.join(', ')}` : 'não aprovar nada'}${fora.length ? ` e descartar ${fora.join(', ')}` : ''}.`;
    },
    executar: async (a, ctx) => { const m = await abrir(a.id); if (!m.pendente) throw new Error('Este cadastro não tem dados para aprovar.'); return { aprovados: await resolverPendente(m, a.aprovar, ctx.usuario.nome) }; },
  }),
  ferramenta({
    nome: 'membro_foto_ver', titulo: 'Ver a foto', tipo: 'leitura', descricao: 'Mostra a foto do membro ou a nova, à espera de aprovação.', entrada: { id: id('do membro'), nova: opcional.sim('A que espera aprovação') },
    executar: async (a) => {
      await abrir(a.id);
      const f = await um<{ foto: string; nova: string | null }>('SELECT foto, nova FROM membros_fotos WHERE membro_id = ?', a.id), b = a.nova ? f?.nova : f?.foto;
      return b ? new Conteudo([{ type: 'image', data: b, mimeType: 'image/jpeg' }]) : 'Sem foto.';
    },
  }),
  ferramenta({
    nome: 'membro_foto_definir', titulo: 'Trocar ou tirar a foto', tipo: 'escrita', externo: true, descricao: 'Define a foto de perfil (JPG de até 290 KB, de preferência quadrada) ou, com remover=true, tira a atual.',
    entrada: { id: id('do membro'), arquivo: campoArquivo('Foto em JPG').optional(), remover: opcional.sim('Tirar a foto') },
    executar: async (a, ctx) => {
      await abrir(a.id);
      if (a.remover) { await executar("UPDATE membros_fotos SET foto = '' WHERE membro_id = ?", a.id); await historico(a.id, ctx.usuario.nome, 'Removeu a foto.'); return 'Foto removida.'; }
      if (!a.arquivo) throw new Error('Envie a foto ou use remover=true.');
      const arq = await lerArquivo(a.arquivo, ctx);
      let foto: string;
      try { foto = lerFoto(`data:image/jpeg;base64,${bytesParaB64(new Uint8Array(await arq.arrayBuffer()))}`); } catch { throw new Error('A foto precisa ser um JPG de até 290 KB. Na ficha do painel, dá para usar qualquer imagem e recortar.'); }
      await gravarFoto(a.id, foto);
      await historico(a.id, ctx.usuario.nome, 'Trocou a foto.');
      return 'Foto salva.';
    },
  }),
  ferramenta({
    nome: 'membro_ligar', titulo: 'Ligar familiares ou amigos', tipo: 'escrita', descricao: 'Liga duas pessoas nos dois sentidos. Exemplo: id=João, outro_id=Pedro, parentesco="Filho(a)" quer dizer que Pedro é filho de João.',
    entrada: { id: id('do membro'), outro_id: id('da outra pessoa'), parentesco: parentesco.describe('O que a outra pessoa é do membro') },
    executar: async (a) => { if (a.id === a.outro_id) throw new Error('Escolha duas pessoas diferentes.'); await abrir(a.id); await abrir(a.outro_id); await vincular(a.id, a.outro_id, a.parentesco); return (await parentesDe(a.id)).map((p) => ({ id: p.id, nome: nomeCompleto(p), e: p.parentesco })); },
  }),
  ferramenta({
    nome: 'membro_desligar', titulo: 'Desfazer ligação', tipo: 'escrita', descricao: 'Desfaz a ligação entre duas pessoas. Os cadastros continuam.', entrada: { id: id('do membro'), outro_id: id('da outra pessoa') },
    executar: async (a) => { if (!(await executar('DELETE FROM membros_vinculos WHERE (membro_id = ? AND parente_id = ?) OR (membro_id = ? AND parente_id = ?)', a.id, a.outro_id, a.outro_id, a.id)).meta.changes) throw new Error('Essas pessoas não estão ligadas.'); return 'Ligação desfeita.'; },
  }),
  ferramenta({
    nome: 'membro_excluir', titulo: 'Excluir membro', tipo: 'exclusao', descricao: 'Apaga o cadastro, a foto, as ligações e o histórico. Para só tirar da lista, use membro_situacao com arquivado.', entrada: { id: id('do membro') },
    confirmar: async (a) => { const m = await abrir(a.id); return `Vai excluir de vez o cadastro de ${nomeCompleto(m)} (id ${m.id}), com foto, ligações e histórico. Não dá para desfazer.`; },
    executar: async (a) => { await abrir(a.id); await excluirMembro(a.id); return 'Cadastro excluído.'; },
  }),
  ferramenta({
    nome: 'membros_duplicados_listar', titulo: 'Possíveis duplicados', tipo: 'leitura', descricao: 'Pares de cadastros que podem ser da mesma pessoa, com os dados dos dois.', entrada: { limite: limite(20, 50) },
    executar: async (a) => {
      const pares = await todos<{ a_id: number; b_id: number; motivo: string }>(`SELECT d.a_id, d.b_id, d.motivo ${SQL_DUPLICADOS} ORDER BY d.motivo LIKE '%família', d.criado_em DESC LIMIT ?`, a.limite);
      const ver = async (n: number) => { const m = await abrir(n); return { id: n, ...Object.fromEntries(NOMES_CAMPOS.filter((c) => m[c]).map((c) => [c, m[c]])), situacao: m.status, cadastro_em: fmtSqlite(m.criado_em) }; };
      return Promise.all(pares.map(async (p) => ({ motivo: p.motivo, a: await ver(p.a_id), b: await ver(p.b_id) })));
    },
  }),
  ferramenta({
    nome: 'membros_duplicados_resolver', titulo: 'Resolver duplicado', tipo: 'exclusao', descricao: 'Decide sobre um par: juntar (fica o cadastro manter_id, completado com o que só o outro tinha), ligar (são família ou amigos) ou separar (são pessoas diferentes).',
    entrada: { a_id: id('do primeiro cadastro'), b_id: id('do segundo cadastro'), decisao: z.enum(['juntar', 'ligar', 'separar']), manter_id: opcional.id('Qual cadastro fica, ao juntar'), parentesco: parentesco.optional().describe('O que B é de A, ao ligar') },
    confirmar: async (a) => {
      if (a.decisao !== 'juntar') return null;
      if (a.a_id === a.b_id || (a.manter_id !== a.a_id && a.manter_id !== a.b_id)) throw new Error('Informe manter_id: um dos dois cadastros do par.');
      const fica = await abrir(a.manter_id), sai = await abrir(a.manter_id === a.a_id ? a.b_id : a.a_id);
      return `Vai juntar ${nomeCompleto(sai)} (id ${sai.id}) em ${nomeCompleto(fica)} (id ${fica.id}). O cadastro ${sai.id} deixa de existir; o que era diferente fica no histórico. Não dá para desfazer.`;
    },
    executar: async (a, ctx) => {
      await abrir(a.a_id); await abrir(a.b_id);
      if (a.a_id === a.b_id) throw new Error('Escolha dois cadastros diferentes.');
      if (a.decisao === 'juntar') {
        if (a.manter_id !== a.a_id && a.manter_id !== a.b_id) throw new Error('Informe manter_id: um dos dois cadastros do par.');
        await juntar(a.manter_id, a.manter_id === a.a_id ? a.b_id : a.a_id, ctx.usuario.nome);
        return 'Cadastros juntados.';
      }
      if (a.decisao === 'ligar') { if (!a.parentesco) throw new Error('Informe o parentesco.'); await vincular(a.a_id, a.b_id, a.parentesco); }
      await executar("UPDATE membros_duplicados SET status = 'resolvido' WHERE a_id = ? AND b_id = ?", Math.min(a.a_id, a.b_id), Math.max(a.a_id, a.b_id));
      return a.decisao === 'ligar' ? 'Pessoas ligadas.' : 'Mantidos como pessoas diferentes.';
    },
  }),
  ferramenta({
    nome: 'cadastro_config_ver', titulo: 'Ajustes do cadastro público', tipo: 'leitura', descricao: 'Link e QR code do cadastro de membros, se está aberto, o convite do grupo e se a verificação contra robôs está ligada.', entrada: {},
    executar: async (_, ctx) => ({
      link: `${(await lerConfig('url_publica', SITE.urlPublica)).replace(/\/+$/, '')}/cadastro/`, aberto: (await lerConfig('cadastro_aberto', '1')) === '1', convite_grupo: await lerConfig('cadastro_grupo'),
      verificacao_cloudflare: !!((await lerConfig('turnstile_site')) && (await lerConfig('turnstile_secreta'))), qr_code_e_cartaz: `${ctx.origem}/admin/membros/divulgar/`,
    }),
  }),
  ferramenta({
    nome: 'cadastro_config_salvar', titulo: 'Mudar o cadastro público', tipo: 'escrita', descricao: 'Abre ou fecha o cadastro, muda o convite do grupo mostrado no fim e liga ou desliga a verificação da Cloudflare (Turnstile).',
    entrada: { aberto: opcional.sim('Aceitar novos cadastros'), convite_grupo: opcional.texto('Link de convite do WhatsApp ou Telegram; vazio tira', 300), turnstile_site: opcional.texto('Chave do site (Turnstile)', 200), turnstile_secreta: opcional.texto('Chave secreta (Turnstile)', 200), desligar_turnstile: opcional.sim('Desligar a verificação contra robôs') },
    confirmar: (a) => (a.desligar_turnstile ? 'Vai desligar a verificação contra robôs: o cadastro público fica mais exposto a cadastros falsos.' : a.aberto === false ? 'Vai fechar o cadastro: quem abrir o link verá um aviso e não consegue se cadastrar.' : null),
    executar: async (a) => {
      const grupo = a.convite_grupo?.trim(), site = a.turnstile_site?.trim(), secreta = a.turnstile_secreta?.trim();
      if (grupo && !/^https:\/\/(chat\.whatsapp\.com|(www\.)?whatsapp\.com|wa\.me|t\.me)\/\S+$/.test(grupo)) throw new Error('Use o link de convite completo, como https://chat.whatsapp.com/...');
      if ((site || secreta) && a.desligar_turnstile) throw new Error('Escolha ligar ou desligar a verificação, não os dois.');
      if (site || secreta) {
        const s = site || (await lerConfig('turnstile_site')), k = secreta || (await lerConfig('turnstile_secreta'));
        if (!s || !k) throw new Error('Informe as duas chaves da Cloudflare.');
        await salvarTurnstile(s, k);
      }
      if (a.desligar_turnstile) await salvarTurnstile('', '');
      if (a.aberto !== undefined) await gravarConfig('cadastro_aberto', a.aberto ? '1' : '0');
      if (grupo !== undefined) await gravarConfig('cadastro_grupo', grupo);
      return 'Ajustes do cadastro salvos.';
    },
  }),
];
