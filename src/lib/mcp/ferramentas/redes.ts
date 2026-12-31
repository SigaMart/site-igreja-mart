// Redes sociais: números, publicações, rankings e coleta (ScrapeCreators).
import { z } from 'astro/zod';
import { fmtDataHora, gravarConfig, lerConfig, um, utcParaBr } from '../../admin/db';
import { adicionarPerfil, atualizarPerfil, consultarSaldo, custoRotina, excluirPerfil, FREQUENCIAS, linkPerfil, TIPOS, type Perfil, type Rede } from '../../admin/redes';
import { carregar, crescimento, CRITERIOS, porHashtag, ranquear, SEMANA, somar, taxaMedia, type Criterio, type PostMetrica } from '../../admin/redes-dados';
import { existe, ferramenta, id, limite, opcional, periodo, pular, texto } from '../tipos';

const rede = z.enum(['todas', 'instagram', 'facebook']).default('todas').describe('Qual rede');
const arred = (v: number | null) => (v === null ? null : Math.round(v * 100) / 100);
const resumir = (p: PostMetrica) => ({
  rede: p.rede, tipo: p.tipo, publicado_em: utcParaBr(p.publicado_em), link: p.url, legenda: p.legenda.slice(0, 280),
  curtidas: p.curtidas, comentarios: p.comentarios, visualizacoes: p.visualizacoes, interacoes: p.interacoes, engajamento_pct: arred(p.taxa),
});
const media = (v: PostMetrica[]) => (v.length ? arred(somar(v, (p) => p.interacoes) / v.length) : null);

export const REDES_SOCIAIS = [
  ferramenta({
    nome: 'redes_resumo', titulo: 'Resumo das redes sociais', tipo: 'leitura',
    descricao: 'Seguidores, crescimento, engajamento e publicações da igreja e dos perfis de comparação no período, com o período anterior, os melhores formatos, dias, horários e hashtags.',
    entrada: { dias: periodo, rede },
    executar: async (a) => {
      const d = await carregar(a.dias), da = (r: Rede) => a.rede === 'todas' || r === a.rede;
      const proprios = new Set(d.perfis.filter((p) => p.proprio).map((p) => p.id));
      const posts = d.atuais.filter((p) => proprios.has(p.perfil_id) && da(p.rede)), antes = d.anteriores.filter((p) => proprios.has(p.perfil_id) && da(p.rede));
      const numeros = (v: PostMetrica[]) => ({ publicacoes: v.length, interacoes: somar(v, (p) => p.interacoes), visualizacoes: somar(v, (p) => p.visualizacoes), engajamento_medio_pct: arred(taxaMedia(v)) });
      const grupos = <K extends string | number>(chave: (p: PostMetrica) => K) => [...new Set(posts.map(chave))]
        .map((k) => { const g = posts.filter((p) => chave(p) === k); return { nome: k, publicacoes: g.length, media_interacoes: media(g) }; }).sort((x, y) => (y.media_interacoes ?? 0) - (x.media_interacoes ?? 0));
      return {
        desde: d.desde, ate: d.hoje,
        perfis: d.perfis.filter((p) => da(p.rede)).map((p) => {
          const c = crescimento(d.historico.get(p.id), d.desde), seus = d.atuais.filter((x) => x.perfil_id === p.id);
          return {
            id: p.id, rede: p.rede, usuario: p.usuario, nome: p.nome, link: linkPerfil(p), da_igreja: !!p.proprio, seguidores: p.seguidores, ganho_seguidores: c.ganho, ganho_contado_desde: c.base,
            ...numeros(seus), atualizado_em: p.atualizado_em && fmtDataHora(p.atualizado_em), erro: p.erro, historico_completo_no_periodo: d.cobre(p, d.desde), tem_mais_antigas: !!p.cursor,
          };
        }),
        igreja: numeros(posts), igreja_periodo_anterior: numeros(antes),
        por_formato: grupos((p) => TIPOS[p.tipo] ?? p.tipo), por_dia_da_semana: grupos((p) => SEMANA[p.semana]), por_hora: grupos((p) => p.hora).slice(0, 8), hashtags: porHashtag(posts),
      };
    },
  }),
  ferramenta({
    nome: 'redes_publicacoes', titulo: 'Publicações das redes', tipo: 'leitura',
    descricao: 'Publicações da igreja no período, com métricas. Ordene por data ou monte um ranking por interações, engajamento, curtidas, comentários ou visualizações.',
    entrada: {
      dias: periodo, rede, tipo: z.enum(['foto', 'carrossel', 'reel', 'video', 'post']).optional().describe('Formato'),
      ordem: z.enum(['recentes', 'interacoes', 'taxa', 'curtidas', 'comentarios', 'visualizacoes']).default('recentes').describe('taxa = engajamento'),
      busca: opcional.texto('Trecho da legenda', 100), incluir_comparacao: opcional.sim('Incluir também os perfis de comparação'), limite: limite(20, 100), pular,
    },
    executar: async (a) => {
      const d = await carregar(a.dias), normal = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      const perfis = new Map(d.perfis.filter((p) => (p.proprio || a.incluir_comparacao) && (a.rede === 'todas' || p.rede === a.rede)).map((p) => [p.id, p]));
      const achados = d.atuais.filter((p) => perfis.has(p.perfil_id) && (!a.tipo || p.tipo === a.tipo) && (!a.busca || normal(p.legenda).includes(normal(a.busca))));
      const lista = a.ordem === 'recentes' ? achados : ranquear(achados, a.ordem as Criterio);
      return { total: lista.length, ordem: a.ordem === 'recentes' ? 'Mais recentes' : CRITERIOS[a.ordem].nome, publicacoes: lista.slice(a.pular, a.pular + a.limite).map((p) => ({ perfil: perfis.get(p.perfil_id)!.usuario, ...resumir(p) })) };
    },
  }),
  ferramenta({
    nome: 'redes_atualizar', titulo: 'Buscar números novos das redes', tipo: 'escrita', externo: true,
    descricao: 'Busca agora os números de um perfil. Gasta créditos do ScrapeCreators. Se a resposta vier com continua=true, ainda falta histórico: chame de novo.',
    entrada: { perfil_id: id('do perfil, de redes_resumo'), antigas: opcional.sim('Buscar publicações mais antigas em vez das recentes') },
    confirmar: async (a) => {
      const p = existe(await um<Perfil>('SELECT * FROM redes_perfis WHERE id = ?', a.perfil_id), 'Perfil');
      return `Vai atualizar ${p.usuario} (${p.rede}), usando créditos do ScrapeCreators (${a.antigas || !p.historico ? 'uma etapa do histórico pode gastar de 3 a 30' : `cerca de ${custoRotina(p.rede)}`}).`;
    },
    executar: async (a) => {
      existe(await um('SELECT 1 FROM redes_perfis WHERE id = ?', a.perfil_id), 'Perfil');
      return { ok: true, continua: await atualizarPerfil(a.perfil_id, !!a.antigas), creditos_restantes: Number(await lerConfig('redes_creditos')) || null };
    },
  }),
  ferramenta({
    nome: 'redes_perfil_salvar', titulo: 'Acompanhar um perfil', tipo: 'escrita',
    descricao: 'Adiciona um perfil do Instagram ou do Facebook. Cada rede tem um perfil da igreja; os demais entram como comparação.',
    entrada: { rede: z.enum(['instagram', 'facebook']), usuario: texto('@usuário ou link do perfil', 200), da_igreja: opcional.sim('É o perfil da igreja (substitui o atual)') },
    executar: async (a) => { await adicionarPerfil(a.rede, a.usuario, !!a.da_igreja); return 'Perfil salvo. Os dados chegam na próxima atualização.'; },
  }),
  ferramenta({
    nome: 'redes_perfil_remover', titulo: 'Remover um perfil', tipo: 'exclusao', descricao: 'Deixa de acompanhar um perfil e apaga todo o histórico dele.',
    entrada: { perfil_id: id('do perfil, de redes_resumo') },
    confirmar: async (a) => { const p = existe(await um<Perfil>('SELECT * FROM redes_perfis WHERE id = ?', a.perfil_id), 'Perfil'); return `Vai remover ${p.usuario} (${p.rede}) e apagar todo o histórico dele.`; },
    executar: async (a) => { await excluirPerfil(a.perfil_id); return 'Perfil removido.'; },
  }),
  ferramenta({
    nome: 'redes_configurar', titulo: 'Ajustes das redes sociais', tipo: 'escrita', externo: true,
    descricao: 'Muda a frequência da atualização automática e/ou consulta o saldo de créditos do ScrapeCreators (a consulta não gasta créditos).',
    entrada: { frequencia: z.enum(['diaria', 'semanal', 'manual']).optional(), consultar_saldo: opcional.sim('Consultar o saldo agora') },
    executar: async (a) => {
      if (a.frequencia) await gravarConfig('redes_frequencia', a.frequencia);
      return { frequencia: FREQUENCIAS[(await lerConfig('redes_frequencia', 'diaria')) as keyof typeof FREQUENCIAS], creditos: a.consultar_saldo ? await consultarSaldo() : Number(await lerConfig('redes_creditos')) || null };
    },
  }),
];
