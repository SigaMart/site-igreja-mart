// WhatsApp: conexão do número, conversas e envios (na hora ou agendados).
import { z } from 'astro/zod';
import { brParaUtc, fmtDataHora, normalizarTelefone, todos, um, utcParaBr } from '../../admin/db';
import { contatosPorEtiquetas, listaEtiquetas } from '../../admin/contatos';
import { cancelarEnvio, ESPERA_AGORA_MS, excluirEnvio, lerDestinos, parecidos, podeEditar, reenviarErros, salvarEnvio, type EnvioSalvo } from '../../admin/envios';
import { processarFila, urlPublica } from '../../admin/fila';
import { abrirTexto, comLink, conferirHorario, horarioSugerido } from '../../admin/divulgacao';
import { guardarMidia, linkMidia } from '../../admin/midia';
import { hojeBr, somarDias } from '../../admin/redes';
import {
  apagarParaTodos, conectar, contatosDoWhatsApp, desconectar, enviar, grupos, mensagens, midiaDaMensagem, status, tipoDaMidia, type Canal,
} from '../../admin/whatsapp';
import { conversasComNomes } from '../../admin/whatsapp-grupos';
import { bytesParaB64, campoArquivo, lerArquivo } from '../arquivos';
import { Conteudo, dataHora, dia, existe, ferramenta, id, limite, opcional, pular, texto } from '../tipos';

const canal = async () => {
  const c = await um<Canal>('SELECT * FROM canais ORDER BY id LIMIT 1');
  if (!c) throw new Error('Nenhum número de WhatsApp cadastrado. Cadastre com config_whatsapp_salvar ou em Configurações.');
  return c;
};
const jid = z.string().regex(/^[\w.:-]+@[\w.]+$/).max(100).describe('Identificador da conversa (jid), de whatsapp_conversas');
const semAcento = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const nomeDaConversa = async (c: Canal, j: string) => {
  const tel = j.split('@')[0];
  const local = j.endsWith('@g.us') ? null : await um<{ nome: string }>('SELECT nome FROM contatos WHERE telefone = ?', tel);
  if (local) return `${local.nome} (${tel})`;
  const g = j.endsWith('@g.us') ? (await grupos(c).catch(() => [])).find((x) => x.id === j) : null;
  return g ? `grupo "${g.nome}"` : tel;
};
const abrir = async (n: number) => existe(await um<EnvioSalvo>('SELECT * FROM envios WHERE id = ?', n), 'Envio');
const formatar = (e: EnvioSalvo) => ({
  id: e.id, titulo: e.titulo, status: e.status, sai_em: utcParaBr(e.agendado_para), mensagem: e.corpo, anexo: e.midia_nome, intervalo_segundos: e.intervalo,
  evento_id: e.evento_id, divulga: e.conteudo, total: e.total, enviados: e.enviados, erros: e.erros,
});

// ---------- Criar ou alterar um envio: mesmas regras do formulário do painel
const entradaEnvio = {
  id: opcional.id('Envio agendado a alterar (só antes de começar a sair)'),
  mensagem: z.string().max(4000).optional().describe('Texto. Aceita *negrito*, _itálico_ e {nome}, trocado pelo primeiro nome da pessoa'),
  titulo: opcional.texto('Nome interno, só para achar no painel', 80),
  quando: dataHora('Quando sai').optional(), agora: opcional.sim('Sai em 1 minuto (dá para cancelar nesse tempo)'),
  destinos: z.array(z.strictObject({ id: z.string().min(8).max(100).describe('id do grupo ou contato, de whatsapp_destinos, ou telefone com DDD'), nome: z.string().max(120).optional() })).max(500).optional().describe('Grupos e pessoas'),
  contatos_ids: z.array(z.number().int().positive()).max(500).optional().describe('Ids de contatos_listar'),
  etiquetas: z.array(z.string().max(60)).max(30).optional().describe('Todos os contatos com qualquer uma destas etiquetas que aceitam mensagens'),
  todos_os_contatos: opcional.sim('Todos os contatos que aceitam mensagens'),
  anexo: campoArquivo('Imagem, vídeo, áudio ou documento').optional(), tirar_anexo: opcional.sim('Tirar o anexo atual'),
  evento_id: opcional.id('Item do calendário: o envio vira um lembrete dele (só ao criar)'),
  divulga: z.strictObject({ tipo: z.enum(['blog', 'devocionais']), id: z.string().max(150).describe('Id de conteudo_listar') }).optional().describe('Texto do blog ou devocional que a mensagem divulga (só ao criar). O link entra sozinho no fim; sem "mensagem", usa o título e o resumo; sem "quando", sai 10 minutos depois da publicação agendada'),
  intervalo_segundos: z.number().int().min(3).max(120).optional().describe('Pausa entre uma pessoa e outra (padrão 8)'),
};
type EntradaEnvio = z.output<z.ZodObject<typeof entradaEnvio>>;

async function montarEnvio(a: EntradaEnvio) {
  const atual = a.id ? await abrir(a.id) : null;
  if (atual && !podeEditar(atual)) throw new Error('Este envio já começou a sair, foi cancelado ou terminou, e não pode mais ser alterado.');
  if (a.agora && a.quando) throw new Error('Escolha "agora" ou "quando", não os dois.');
  const divulgado = a.divulga && !atual ? await abrirTexto(`${a.divulga.tipo}/${a.divulga.id}`) : null;
  const quando = a.quando ?? (divulgado && !a.agora && horarioSugerido(divulgado) ? utcParaBr(horarioSugerido(divulgado)) : undefined);
  if (!atual && !a.agora && !quando) throw new Error('Informe "quando" ou use agora=true.');
  if (a.evento_id && !atual) existe(await um('SELECT 1 FROM eventos WHERE id = ?', a.evento_id), 'Item do calendário');
  if (a.etiquetas?.length) {
    const ha = new Set((await listaEtiquetas()).map((e) => e.nome)), faltam = a.etiquetas.filter((e) => !ha.has(e.trim().toLowerCase()));
    if (faltam.length) throw new Error(`Etiqueta sem contatos: ${faltam.join(', ')}. Existentes: ${[...ha].join(', ') || 'nenhuma'}.`);
  }
  const f = new FormData();
  f.set('canal_id', String(atual?.canal_id ?? (await canal()).id));
  f.set('titulo', a.titulo ?? divulgado?.dados.titulo ?? '');
  f.set('corpo', divulgado ? comLink(divulgado, await urlPublica(), a.mensagem) : a.mensagem ?? atual?.corpo ?? '');
  if (a.divulga && !atual) f.set('conteudo', `${a.divulga.tipo}/${a.divulga.id}`);
  f.set('intervalo', String(a.intervalo_segundos ?? atual?.intervalo ?? 8));
  if (!a.agora) { f.set('quando', 'agendar'); f.set('agendado_para', quando ?? utcParaBr(atual!.agendado_para)); }
  if (a.tirar_anexo) f.set('remover_midia', '1');
  const trocaDestinos = a.destinos || a.contatos_ids || a.etiquetas?.length || a.todos_os_contatos;
  if (trocaDestinos) {
    for (const d of a.destinos ?? []) {
      if (!d.id.includes('@') && normalizarTelefone(d.id).length < 12) throw new Error(`Telefone incompleto: ${d.id}. Use DDD e número.`);
      f.append('destinos', `${d.id.replace(/@s\.whatsapp\.net$/, '')}|${d.nome ?? ''}`);
    }
    for (const c of a.contatos_ids ?? []) f.append('contatos', String(c));
    if (a.todos_os_contatos) f.set('contatos_modo', 'todos');
    else if (a.etiquetas?.length) { f.set('contatos_modo', 'etiquetas'); for (const e of a.etiquetas) f.append('etiquetas', e.trim().toLowerCase()); }
  } else if (atual) {
    for (const d of await todos<{ destino: string; nome: string | null }>('SELECT destino, nome FROM envio_destinos WHERE envio_id = ? ORDER BY id', atual.id)) f.append('destinos', `${d.destino}|${d.nome ?? ''}`);
  }
  return { f, atual, divulgado };
}

export const WHATSAPP = [
  ferramenta({
    nome: 'whatsapp_status', titulo: 'Situação do WhatsApp', tipo: 'leitura', externo: true, descricao: 'Diz se o número da igreja está conectado.', entrada: {},
    executar: async () => { const c = await canal(); return { canal: c.nome, ...(await status(c)) }; },
  }),
  ferramenta({
    nome: 'whatsapp_conectar', titulo: 'Conectar o WhatsApp', tipo: 'escrita', externo: true, descricao: 'Gera o QR code para ler no celular (WhatsApp → Aparelhos conectados). Vale por poucos segundos.', entrada: {},
    executar: async () => {
      const r = await conectar(await canal());
      const m = r.qr?.match(/^data:([^;]+);base64,(.+)$/s);
      const dica = [r.mensagem, r.codigo && `Código de pareamento: ${r.codigo}`].filter(Boolean).join(' ');
      if (!m) return { mensagem: dica || 'Sem QR code agora. Tente de novo.', qr: r.qr };
      return new Conteudo([{ type: 'text', text: `Leia este QR code no celular da igreja. ${dica}`.trim() }, { type: 'image', data: m[2], mimeType: m[1] }]);
    },
  }),
  ferramenta({
    nome: 'whatsapp_desconectar', titulo: 'Desconectar o WhatsApp', tipo: 'exclusao', externo: true, descricao: 'Desconecta o número. Os envios marcados para enquanto estiver desconectado dão erro.', entrada: {},
    confirmar: async () => `Vai desconectar o número do canal "${(await canal()).nome}". Até alguém ler o QR code de novo, nada é enviado, e os envios marcados para esse período dão erro.`,
    executar: async () => { await desconectar(await canal()); return 'Número desconectado.'; },
  }),
  ferramenta({
    nome: 'whatsapp_destinos', titulo: 'Grupos e pessoas para enviar', tipo: 'leitura', externo: true,
    descricao: 'Procura grupos do WhatsApp, contatos do celular e contatos do painel, com o id para usar em whatsapp_envio_salvar. Sem busca, lista os grupos e as etiquetas.',
    entrada: { busca: opcional.texto('Parte do nome ou do telefone', 80), limite: limite(50, 200) },
    executar: async (a) => {
      const c = await canal(), q = semAcento(a.busca ?? ''), serve = (x: { id: string; nome: string }) => !q || semAcento(x.nome).includes(q) || x.id.includes(q);
      const [g, ct] = await Promise.all([grupos(c).catch((e) => String(e.message ?? e)), q ? contatosDoWhatsApp(c).catch(() => []) : []]);
      return {
        grupos: Array.isArray(g) ? g.filter(serve).slice(0, a.limite) : [], ...(!Array.isArray(g) && { aviso: `Não consegui ler os grupos: ${g}` }),
        contatos_do_celular: ct.filter(serve).slice(0, a.limite),
        contatos_do_painel: q ? (await contatosPorEtiquetas([])).map((x) => ({ id: x.telefone, nome: x.nome, contato_id: x.id })).filter(serve).slice(0, a.limite) : [],
        etiquetas: await listaEtiquetas(),
      };
    },
  }),
  ferramenta({
    nome: 'whatsapp_conversas', titulo: 'Conversas do WhatsApp', tipo: 'leitura', externo: true, descricao: 'Conversas do número da igreja, das mais recentes para as mais antigas (50 por vez).',
    entrada: { busca: opcional.texto('Nome ou número', 80), pular },
    executar: async (a) => { const r = await conversasComNomes(await canal(), a.busca ?? '', a.pular); return { total: r.total, conversas: r.lista.map((x) => ({ ...x, quando: x.quando && utcParaBr(x.quando) })) }; },
  }),
  ferramenta({
    nome: 'whatsapp_mensagens', titulo: 'Mensagens de uma conversa', tipo: 'leitura', externo: true, descricao: 'Mensagens de uma conversa, da mais antiga para a mais nova (as 50 últimas; use pular para ver anteriores).',
    entrada: { jid, pular },
    executar: async (a) => (await mensagens(await canal(), a.jid, a.pular)).map((m) => ({ id: m.id, de: m.deMim ? 'igreja' : m.autor ?? 'contato', quando: m.quando && utcParaBr(m.quando), texto: m.texto, ...(m.tipo && { midia: m.tipo }) })),
  }),
  ferramenta({
    nome: 'whatsapp_midia_ver', titulo: 'Ver imagem de uma mensagem', tipo: 'leitura', externo: true, descricao: 'Mostra a imagem de uma mensagem (até 4 MB). Áudios, vídeos e documentos só abrem no painel.', entrada: { jid, mensagem_id: texto('Id da mensagem', 200) },
    executar: async (a, ctx) => {
      const r = await midiaDaMensagem(await canal(), a.jid, a.mensagem_id), mime = (r.headers.get('content-type') ?? '').split(';')[0];
      if (!/^image\/(jpeg|png|webp|gif)$/.test(mime)) { await r.body?.cancel(); return `É um arquivo do tipo ${mime || 'desconhecido'}. Abra a conversa no painel: ${ctx.origem}/admin/whatsapp/`; }
      const b = new Uint8Array(await r.arrayBuffer());
      if (b.length > 4 * 1024 * 1024) return 'A imagem é grande demais para mostrar aqui. Abra a conversa no painel.';
      return new Conteudo([{ type: 'image', data: bytesParaB64(b), mimeType: mime }]);
    },
  }),
  ferramenta({
    nome: 'whatsapp_responder', titulo: 'Enviar mensagem numa conversa', tipo: 'exclusao', externo: true, descricao: 'Manda uma mensagem na hora para uma conversa. Para agendar ou enviar a várias pessoas, use whatsapp_envio_salvar.',
    entrada: { jid, mensagem: opcional.texto('Texto', 4000), anexo: campoArquivo('Imagem, vídeo, áudio ou documento').optional() },
    confirmar: async (a) => {
      if (!a.mensagem?.trim() && !a.anexo) throw new Error('Escreva a mensagem ou anexe um arquivo.');
      return `Vai enviar agora para ${await nomeDaConversa(await canal(), a.jid)}:\n${a.mensagem ?? ''}${a.anexo ? `\n[com anexo: ${a.anexo.nome ?? a.anexo.link ?? 'arquivo'}]` : ''}`;
    },
    executar: async (a, ctx) => {
      if (!a.mensagem?.trim() && !a.anexo) throw new Error('Escreva a mensagem ou anexe um arquivo.');
      const c = await canal(), m = a.anexo ? await guardarMidia(await lerArquivo(a.anexo, ctx)) : null;
      try {
        await enviar(c, a.jid, a.mensagem?.trim() ?? '', m && { tipo: tipoDaMidia(m.mime), url: linkMidia(await urlPublica(), m.chave, m.nome, m.mime), mime: m.mime, nome: m.nome });
      } catch (e) {
        // Demorou demais: pode ter saído. Repetir sozinho mandaria duas vezes
        if ((e as Error).name === 'TimeoutError') throw new Error('O servidor do WhatsApp demorou a responder e a mensagem pode ter saído. Confira com whatsapp_mensagens antes de tentar de novo.');
        throw e;
      }
      return 'Mensagem enviada.';
    },
  }),
  ferramenta({
    nome: 'whatsapp_apagar_mensagem', titulo: 'Apagar mensagem para todos', tipo: 'exclusao', externo: true, descricao: 'Apaga para todos uma mensagem enviada pelo número da igreja, até cerca de 2 dias e meio depois do envio.',
    entrada: { jid, mensagem_id: texto('Id da mensagem', 200) },
    confirmar: async (a) => {
      const c = await canal(), m = (await mensagens(c, a.jid)).find((x) => x.id === a.mensagem_id);
      if (m && !m.deMim) throw new Error('Só dá para apagar mensagens enviadas pela igreja.');
      return `Vai apagar para todos, na conversa com ${await nomeDaConversa(c, a.jid)}: ${m ? `"${(m.texto || `[${m.tipo}]`).slice(0, 200)}"` : `a mensagem ${a.mensagem_id}`}.`;
    },
    executar: async (a) => { await apagarParaTodos(await canal(), a.jid, a.mensagem_id); return 'Mensagem apagada.'; },
  }),
  ferramenta({
    nome: 'whatsapp_envios_listar', titulo: 'Envios do WhatsApp', tipo: 'leitura', descricao: 'Envios agendados e já feitos de um período. Sem datas: dos últimos 7 dias até daqui a 60.',
    entrada: { de: dia('Primeiro dia').optional(), ate: dia('Último dia').optional(), status: z.enum(['agendado', 'enviando', 'enviado', 'erro', 'cancelado']).optional(), busca: opcional.texto('Trecho do título ou da mensagem', 100), limite: limite(50, 200) },
    executar: async (a) => {
      const de = a.de ?? somarDias(hojeBr(), -7), ate = a.ate ?? somarDias(hojeBr(), 60), cond = ['agendado_para >= ?', 'agendado_para < ?'], p: unknown[] = [brParaUtc(`${de}T00:00`), brParaUtc(`${somarDias(ate, 1)}T00:00`)];
      if (a.status) { cond.push('status = ?'); p.push(a.status); }
      if (a.busca) { cond.push('(titulo LIKE ? OR corpo LIKE ?)'); p.push(`%${a.busca}%`, `%${a.busca}%`); }
      return { de, ate, envios: (await todos<EnvioSalvo>(`SELECT * FROM envios WHERE ${cond.join(' AND ')} ORDER BY agendado_para LIMIT ?`, ...p, a.limite)).map(formatar) };
    },
  }),
  ferramenta({
    nome: 'whatsapp_envio_ver', titulo: 'Abrir envio', tipo: 'leitura', descricao: 'Detalhes de um envio e a situação de cada destinatário.', entrada: { id: id('do envio') },
    executar: async (a) => ({
      ...formatar(await abrir(a.id)),
      destinatarios: (await todos<{ enviado_em: string | null }>("SELECT destino, nome, status, erro, enviado_em FROM envio_destinos WHERE envio_id = ? ORDER BY CASE status WHEN 'erro' THEN 0 WHEN 'pendente' THEN 1 ELSE 2 END, id LIMIT 500", a.id)),
    }),
  }),
  ferramenta({
    nome: 'whatsapp_envio_salvar', titulo: 'Criar ou alterar envio', tipo: 'exclusao', externo: true,
    descricao: 'Cria uma mensagem (agora ou agendada) para grupos, pessoas ou etiquetas, ou altera uma agendada. Para avisar sobre um devocional ou texto do blog, mesmo agendado, use divulga. Ao alterar, envie só o que muda; se mandar qualquer destinatário, a lista inteira é trocada.',
    entrada: entradaEnvio,
    confirmar: async (a) => {
      const { f, atual, divulgado } = await montarEnvio(a), destinos = await lerDestinos(f), corpo = String(f.get('corpo')).trim();
      if (!destinos.size) throw new Error('Escolha pelo menos um destinatário.');
      const anexo = a.anexo ? a.anexo.nome ?? a.anexo.link ?? 'arquivo' : a.tirar_anexo ? null : atual?.midia_nome;
      if (!corpo && !anexo) throw new Error('Escreva a mensagem ou anexe uma mídia.');
      const quando = a.agora ? new Date(Date.now() + ESPERA_AGORA_MS).toISOString() : brParaUtc(String(f.get('agendado_para')));
      if (Date.parse(quando) < Date.now() - 60_000) throw new Error('Esse horário já passou.');
      if (divulgado) conferirHorario(divulgado, quando);
      const nomes = [...destinos].map(([d, n]) => (n && n !== d ? n : d));
      const iguais = await parecidos({ canalId: Number(f.get('canal_id')), corpo, midiaNome: anexo, destinos: [...destinos.keys()], quando, ignorar: a.id });
      return [
        `${atual ? 'Vai alterar o envio' : 'Vai enviar'} para ${destinos.size} destinatário(s): ${nomes.slice(0, 15).join(', ')}${nomes.length > 15 ? ` e mais ${nomes.length - 15}` : ''}.`,
        `Sai em: ${a.agora ? 'cerca de 1 minuto' : fmtDataHora(quando)}.`, anexo ? `Anexo: ${anexo}.` : '', `Mensagem:\n${corpo || '(só o anexo)'}`,
        iguais.length ? `ATENÇÃO: já existe envio parecido: ${iguais.map((p) => `"${p.titulo}" (${p.status}, ${fmtDataHora(p.agendado_para)}, ${p.comuns} pessoa(s) em comum)`).join('; ')}.` : '',
      ].filter(Boolean).join('\n');
    },
    executar: async (a, ctx) => {
      const { f } = await montarEnvio(a);
      if (a.anexo) f.set('midia', await lerArquivo(a.anexo, ctx));
      const r = await salvarEnvio(f, { id: a.id, eventoId: a.evento_id });
      return { id: r.id, destinatarios: r.total, sai_em: utcParaBr(r.quando), abrir: `${ctx.origem}/admin/whatsapp/novo/?id=${r.id}` };
    },
  }),
  ferramenta({
    nome: 'whatsapp_envio_cancelar', titulo: 'Cancelar envio', tipo: 'escrita', descricao: 'Para o que ainda não saiu. Quem já recebeu continua com a mensagem.', entrada: { id: id('do envio') },
    executar: async (a) => { await abrir(a.id); if (!(await cancelarEnvio(a.id))) throw new Error('Este envio já terminou ou já estava cancelado.'); return 'Envio cancelado.'; },
  }),
  ferramenta({
    nome: 'whatsapp_envio_reenviar_erros', titulo: 'Reenviar os que falharam', tipo: 'exclusao', externo: true, descricao: 'Tenta de novo, agora, só para quem deu erro.', entrada: { id: id('do envio') },
    confirmar: async (a) => { const e = await abrir(a.id), n = (await um<{ n: number }>("SELECT COUNT(*) n FROM envio_destinos WHERE envio_id = ? AND status = 'erro'", a.id))!.n; if (!n) throw new Error('Nenhum destinatário deste envio está com erro.'); return `Vai reenviar "${e.titulo}" agora para ${n} destinatário(s) que falharam.`; },
    executar: async (a) => {
      const e = await abrir(a.id);
      if (e.status === 'enviando' || e.status === 'editando') throw new Error('Este envio está saindo neste momento. Aguarde terminar.');
      if (!(await um("SELECT 1 FROM envio_destinos WHERE envio_id = ? AND status = 'erro'", a.id))) throw new Error('Nenhum destinatário deste envio está com erro.');
      await reenviarErros(a.id);
      return 'Os que falharam voltaram para a fila e saem no próximo minuto.';
    },
  }),
  ferramenta({
    nome: 'whatsapp_envio_excluir', titulo: 'Excluir envio', tipo: 'exclusao', descricao: 'Apaga um envio do painel, com a lista de destinatários. Se ainda não saiu, não sai mais.', entrada: { id: id('do envio') },
    confirmar: async (a) => { const e = await abrir(a.id); return `Vai excluir o envio "${e.titulo}" (${e.status}, ${fmtDataHora(e.agendado_para)}, ${e.total} destinatário(s)).`; },
    executar: async (a) => { if (!(await excluirEnvio(a.id))) throw new Error('Este envio não existe ou está saindo neste momento. Cancele antes de excluir.'); return 'Envio excluído.'; },
  }),
  ferramenta({
    nome: 'whatsapp_fila_processar', titulo: 'Processar a fila agora', tipo: 'escrita', externo: true, descricao: 'Envia já o que está na hora. A fila roda sozinha a cada minuto; só é preciso se algo parecer parado.', entrada: {},
    executar: async () => { await processarFila(); return 'Fila processada.'; },
  }),
];
