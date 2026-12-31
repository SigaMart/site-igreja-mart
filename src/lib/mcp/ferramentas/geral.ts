// Resumo do painel, estatísticas do site e arquivos.
import { z } from 'astro/zod';
import { fmtDataHora, todos, um, utcParaBr } from '../../admin/db';
import { guardarMidia, lerAsset } from '../../admin/midia';
import { somarDias, hojeBr } from '../../admin/redes';
import { campoArquivo, lerArquivo } from '../arquivos';
import { ESTILO_GERAL, ORIENTACOES } from '../orientacoes';
import { ferramenta, limite, opcional, periodo } from '../tipos';

const n = async (sql: string, ...p: unknown[]) => (await um<{ n: number }>(sql, ...p))?.n ?? 0;

export const GERAL = [
  ferramenta({
    nome: 'orientacoes', titulo: 'Orientações da igreja', tipo: 'leitura',
    descricao: 'Como a igreja escreve e publica: tom, tamanho, campos, capa, versículos e o passo a passo. Leia ANTES de criar ou reescrever texto do blog, devocional, mensagem, notificação ou story.',
    entrada: { assunto: z.enum(['blog', 'devocionais', 'mensagens', 'stories']) },
    executar: async (a) => `${ESTILO_GERAL}\n\n${ORIENTACOES[a.assunto as keyof typeof ORIENTACOES]}`,
  }),
  ferramenta({
    nome: 'painel_resumo', titulo: 'Resumo do painel', tipo: 'leitura',
    descricao: 'Data e hora atuais em Brasília e o que precisa de atenção: pedidos de oração e cadastros novos, dados de membros para aprovar, envios agendados e os próximos itens do calendário.',
    entrada: {},
    executar: async (_, ctx) => {
      const agora = new Date().toISOString();
      const proximos = await todos<{ id: number; titulo: string; inicio: string; calendario: string }>(
        'SELECT e.id, e.titulo, e.inicio, c.nome calendario FROM eventos e JOIN calendarios c ON c.id = e.calendario_id WHERE e.inicio >= ? ORDER BY e.inicio LIMIT 10', agora);
      return {
        agora: utcParaBr(agora), usuario: ctx.usuario.nome,
        pedidos_oracao_novos: await n("SELECT COUNT(*) n FROM pedidos_oracao WHERE status = 'novo'"),
        cadastros_novos: await n("SELECT COUNT(*) n FROM membros WHERE status = 'novo'"),
        membros_com_dados_para_aprovar: await n("SELECT COUNT(*) n FROM membros WHERE pendente IS NOT NULL AND status != 'arquivado'"),
        contatos: await n('SELECT COUNT(*) n FROM contatos'),
        envios_whatsapp_na_fila: await n("SELECT COUNT(*) n FROM envios WHERE status IN ('agendado','enviando')"),
        notificacoes_agendadas: await n("SELECT COUNT(*) n FROM push_envios WHERE status IN ('agendado','enviando')"),
        proximos_itens_calendario: proximos.map((e) => ({ ...e, inicio: utcParaBr(e.inicio) })),
      };
    },
  }),
  ferramenta({
    nome: 'estatisticas_site', titulo: 'Estatísticas do site', tipo: 'leitura',
    descricao: 'Visitas e visitantes únicos do site no período: por dia, páginas mais vistas, stories, origem, cidades e aparelhos.',
    entrada: { dias: periodo, limite: limite(15, 50) },
    executar: async (a) => {
      const hoje = hojeBr(), desde = somarDias(hoje, -(a.dias - 1)), pag = "tipo = 'pagina' AND dia >= ?";
      const grupo = (campo: string, onde = '') => todos(`SELECT COALESCE(${campo}, 'Desconhecido') nome, COUNT(DISTINCT visitante) visitantes FROM visitas WHERE ${pag} ${onde} GROUP BY nome ORDER BY visitantes DESC LIMIT 10`, desde);
      return {
        desde, ate: hoje,
        totais: await um(`SELECT COUNT(*) vistas, COUNT(DISTINCT visitante) visitantes, COUNT(DISTINCT CASE WHEN novo = 1 THEN visitante END) novos FROM visitas WHERE ${pag}`, desde),
        por_dia: await todos(`SELECT dia, COUNT(*) vistas, COUNT(DISTINCT visitante) visitantes FROM visitas WHERE ${pag} GROUP BY dia ORDER BY dia`, desde),
        paginas: await todos(`SELECT caminho, COUNT(*) vistas, COUNT(DISTINCT visitante) visitantes FROM visitas WHERE ${pag} GROUP BY caminho ORDER BY vistas DESC LIMIT ?`, desde, a.limite),
        stories: await todos("SELECT v.caminho chave, MAX(s.titulo) titulo, COUNT(*) vistas, COUNT(DISTINCT v.visitante) visitantes FROM visitas v LEFT JOIN stories s ON s.chave = v.caminho WHERE v.tipo = 'story' AND v.dia >= ? GROUP BY v.caminho ORDER BY vistas DESC LIMIT 30", desde),
        origens: await grupo('origem', "AND origem != 'Interno'"), cidades: await grupo('cidade'), aparelhos: await grupo('dispositivo'),
      };
    },
  }),
  ferramenta({
    nome: 'fotos_listar', titulo: 'Fotos do site', tipo: 'leitura',
    descricao: 'Fotos que já fazem parte do site. Para stories, use o campo "foto"; para a capa de um texto do blog, use "capa_blog".',
    entrada: { busca: opcional.texto('Parte do nome ou da pasta, ex.: mart/louvor', 80) },
    executar: async (a, ctx) => (await lerAsset<{ nome: string; foto: string }[]>(ctx.url, '/dados/fotos.json'))
      .filter((f) => !a.busca || f.nome.toLowerCase().includes(a.busca.toLowerCase()))
      .map((f) => ({ nome: f.nome, foto: f.foto, capa_blog: `../../assets/fotos/${f.nome}` })),
  }),
  ferramenta({
    nome: 'midia_enviar', titulo: 'Guardar um arquivo', tipo: 'escrita', externo: true,
    descricao: 'Guarda uma imagem, vídeo, áudio ou documento (até 20 MB) e devolve o endereço, para usar em stories, textos ou mensagens. O endereço é público para quem o tiver.',
    entrada: { arquivo: campoArquivo('O arquivo') },
    executar: async (a, ctx) => {
      const arq = await lerArquivo(a.arquivo, ctx), m = await guardarMidia(arq);
      return { endereco: `/midia/${m.chave}/`, link_completo: `${ctx.origem}/midia/${m.chave}/`, nome: m.nome, tipo: m.mime, guardado_em: fmtDataHora(new Date().toISOString()) };
    },
  }),
];
