// Stories do site e estúdio de músicas.
import { z } from 'astro/zod';
import { executar, todos, um } from '../../admin/db';
import { baixarAudio } from '../../admin/midia';
import { excluirAudio, guardarAudio, limparCacheMusicas, salvarAudio, salvarTrecho, type Audio } from '../../admin/musicas';
import { ordenar } from '../../admin/ordem';
import { importarStoriesPadrao, limparCacheStories, salvarStory } from '../../admin/stories';
import { existe, ferramenta, id, opcional } from '../tipos';

const cor = z.string().max(300).regex(/^[a-zA-Z0-9#(),.%\s-]+$/).refine((c) => !/url|image-set|expression|var/i.test(c), 'Use só cor ou degradê');
const enderecoFoto = z.string().max(1000).regex(/^(\/(?!\/)|https:\/\/)[^\s"'()<>\\]+$/).describe('Endereço da foto: de fotos_listar (campo foto) ou de midia_enviar');
const tela = z.strictObject({
  foto: enderecoFoto.optional(), fundo: cor.optional().describe('Cor ou degradê CSS quando não há foto, ex.: linear-gradient(160deg, #fff6ea 0%, #ffe2bd 100%)'),
  escurecer: z.number().min(0).max(80).optional().describe('Quanto escurecer a foto, de 0 a 80 (35 é um bom começo)'),
  eyebrow: z.string().max(60).optional().describe('Linha pequena acima do título'), titulo: z.string().max(120).optional(), texto: z.string().max(400).optional(),
  verso: z.strictObject({ texto: z.string().max(600), referencia: z.string().max(60) }).optional().describe('Versículo. Pegue o texto com biblia_ler'),
  botao: z.strictObject({ rotulo: z.string().max(40), href: z.string().max(1000).regex(/^(\/(?!\/)|https?:\/\/)/) }).optional(),
  alinhar: z.enum(['left', 'center']).optional(), vpos: z.enum(['top', 'center', 'bottom']).optional().describe('Posição do texto na tela'),
  cor: cor.optional().describe('Cor do texto (padrão branco; em fundo claro use #2a1d16)'), duracao: z.number().min(2).max(30).optional().describe('Segundos na tela (padrão 6)'),
});
type Linha = { id: number; titulo: string; capa: string; slides: string; ativo: number; paginas: string | null };
const abrir = async (n: number) => existe(await um<Linha>('SELECT * FROM stories WHERE id = ?', n), 'Story');
const paginas = (p: string | null) => (p ?? '').split('\n').filter(Boolean);
const ids = z.array(z.number().int().positive()).min(1).max(200).describe('Ids na ordem desejada; os não citados ficam depois');
const segundos = (d: string) => z.number().min(0).max(7200).optional().describe(d);

export const STORIES = [
  ferramenta({
    nome: 'stories_listar', titulo: 'Stories do site', tipo: 'leitura', descricao: 'Stories na ordem em que aparecem, com quantas telas têm, se estão ativos e em que páginas.', entrada: {},
    executar: async () => (await todos<Linha>('SELECT * FROM stories ORDER BY ordem, id')).map((s) => ({ id: s.id, titulo: s.titulo, telas: JSON.parse(s.slides).length, ativo: !!s.ativo, paginas: paginas(s.paginas).length ? paginas(s.paginas) : 'todas' })),
  }),
  ferramenta({
    nome: 'story_ver', titulo: 'Abrir story', tipo: 'leitura', descricao: 'Todas as telas de um story.', entrada: { id: id('do story') },
    executar: async (a) => { const s = await abrir(a.id); return { id: s.id, titulo: s.titulo, ativo: !!s.ativo, paginas: paginas(s.paginas), telas: JSON.parse(s.slides) }; },
  }),
  ferramenta({
    nome: 'story_salvar', titulo: 'Criar ou alterar story', tipo: 'escrita', descricao: 'Sem id cria (aparece na hora no site); com id altera só o que for enviado. "telas" substitui todas as telas: para mudar uma, abra o story e devolva a lista completa.',
    entrada: { id: opcional.id('Story a alterar'), titulo: opcional.texto('Nome (aparece no topo)', 60), telas: z.array(tela).min(1).max(20).optional(), paginas: z.array(z.string().max(200).regex(/^\/[\w\-/]*\*?$/)).max(50).optional().describe('Onde aparece, ex.: /cultos/ ou /devocionais/*. Lista vazia = todas'), ativo: opcional.sim('Aparece no site') },
    executar: async (a, ctx) => {
      const s = a.id ? await abrir(a.id) : null;
      const n = await salvarStory(a.id ?? 0, { titulo: a.titulo?.trim() || s?.titulo || '', slides: a.telas ?? (s ? JSON.parse(s.slides) : []), paginas: a.paginas ?? paginas(s?.paginas ?? null) });
      if (a.ativo !== undefined) await executar('UPDATE stories SET ativo = ? WHERE id = ?', a.ativo ? 1 : 0, n);
      await limparCacheStories(ctx.url);
      return { id: n, editar: `${ctx.origem}/admin/stories/editar/?id=${n}` };
    },
  }),
  ferramenta({
    nome: 'stories_ordenar', titulo: 'Ordenar os stories', tipo: 'escrita', descricao: 'Define a ordem dos stories.', entrada: { ids },
    executar: async (a, ctx) => { const ordem = await ordenar('stories', a.ids); await limparCacheStories(ctx.url); return { ordem }; },
  }),
  ferramenta({
    nome: 'stories_importar_padrao', titulo: 'Importar os stories padrão', tipo: 'escrita', descricao: 'Traz para o painel os stories que já vêm com o site, para poder editar. Os já importados não mudam.', entrada: {},
    executar: async (_, ctx) => { await importarStoriesPadrao(ctx.url); await limparCacheStories(ctx.url); return 'Stories importados.'; },
  }),
  ferramenta({
    nome: 'story_excluir', titulo: 'Excluir story', tipo: 'exclusao', descricao: 'Exclui um story. Para só esconder, use story_salvar com ativo=false.', entrada: { id: id('do story') },
    confirmar: async (a) => `Vai excluir o story "${(await abrir(a.id)).titulo}". Não dá para desfazer.`,
    executar: async (a, ctx) => { await executar('DELETE FROM stories WHERE id = ?', a.id); await limparCacheStories(ctx.url); return 'Story excluído.'; },
  }),
  ferramenta({
    nome: 'musicas_listar', titulo: 'Músicas', tipo: 'leitura', descricao: 'Biblioteca de áudios e os trechos recortados deles. Só os trechos ativos aparecem no site, nos vídeos para Stories.', entrada: {},
    executar: async () => ({
      audios: await todos('SELECT id, titulo, artista, duracao duracao_segundos FROM audios ORDER BY titulo COLLATE NOCASE'),
      trechos: await todos('SELECT id, audio_id, titulo, artista, inicio, fim, ativo FROM musicas ORDER BY ordem, id'),
    }),
  }),
  ferramenta({
    nome: 'audio_salvar', titulo: 'Adicionar ou alterar áudio', tipo: 'escrita', externo: true,
    descricao: 'Sem id baixa um áudio (MP3/M4A) por link direto, Google Drive ou Dropbox; com id altera o nome e o artista. YouTube e serviços de streaming não funcionam.',
    entrada: { id: opcional.id('Áudio a alterar'), link: opcional.texto('Link do arquivo (só para áudio novo)', 2000), titulo: opcional.texto('Nome', 120), artista: opcional.texto('Artista ou ministério', 120), duracao: segundos('Duração em segundos, se souber') },
    executar: async (a, ctx) => {
      let n = a.id;
      if (n) {
        const x = existe(await um<Audio>('SELECT * FROM audios WHERE id = ?', n), 'Áudio');
        await salvarAudio(n, a.titulo ?? x.titulo, a.artista ?? x.artista ?? '');
      } else {
        if (!a.link) throw new Error('Informe o link do áudio.');
        n = await guardarAudio(await baixarAudio(a.link), { titulo: a.titulo ?? '', artista: a.artista ?? '', duracao: a.duracao ?? 0 });
      }
      await limparCacheMusicas(ctx.url);
      return { id: n, abrir: `${ctx.origem}/admin/musicas/?audio=${n}` };
    },
  }),
  ferramenta({
    nome: 'audio_excluir', titulo: 'Excluir áudio', tipo: 'exclusao', descricao: 'Exclui um áudio e todos os trechos dele.', entrada: { id: id('do áudio') },
    confirmar: async (a) => `Vai excluir o áudio "${existe(await um<Audio>('SELECT * FROM audios WHERE id = ?', a.id), 'Áudio').titulo}" e todos os trechos dele. Não dá para desfazer.`,
    executar: async (a, ctx) => { await excluirAudio(a.id); await limparCacheMusicas(ctx.url); return 'Áudio e trechos excluídos.'; },
  }),
  ferramenta({
    nome: 'trecho_salvar', titulo: 'Criar ou alterar trecho', tipo: 'escrita', descricao: 'Recorta um trecho de um áudio. Sem id cria (precisa de audio_id); com id altera só o que for enviado.',
    entrada: { id: opcional.id('Trecho a alterar'), audio_id: opcional.id('Áudio de origem (trecho novo)'), titulo: opcional.texto('Nome', 120), inicio: segundos('Começo, em segundos'), fim: segundos('Fim, em segundos; 0 = até o final'), ativo: opcional.sim('Liberado no site (padrão: sim)') },
    executar: async (a, ctx) => {
      const t = a.id ? existe(await um<{ titulo: string; inicio: number; fim: number; ativo: number; audio_id: number }>('SELECT * FROM musicas WHERE id = ?', a.id), 'Trecho') : null;
      if (!t && !a.audio_id) throw new Error('Informe o audio_id.');
      const n = await salvarTrecho(a.id ?? 0, a.audio_id ?? t!.audio_id, { titulo: a.titulo ?? t?.titulo ?? '', inicio: a.inicio ?? t?.inicio ?? 0, fim: a.fim ?? t?.fim ?? 0, ativo: a.ativo ?? (t ? !!t.ativo : true) });
      await limparCacheMusicas(ctx.url);
      return { id: n };
    },
  }),
  ferramenta({
    nome: 'trechos_ordenar', titulo: 'Ordenar os trechos', tipo: 'escrita', descricao: 'Define a ordem dos trechos no site.', entrada: { ids },
    executar: async (a, ctx) => { const ordem = await ordenar('musicas', a.ids); await limparCacheMusicas(ctx.url); return { ordem }; },
  }),
  ferramenta({
    nome: 'trecho_excluir', titulo: 'Excluir trecho', tipo: 'exclusao', descricao: 'Exclui um trecho. O áudio continua na biblioteca.', entrada: { id: id('do trecho') },
    confirmar: async (a) => `Vai excluir o trecho "${existe(await um<{ titulo: string }>('SELECT titulo FROM musicas WHERE id = ?', a.id), 'Trecho').titulo}".`,
    executar: async (a, ctx) => { await executar('DELETE FROM musicas WHERE id = ?', a.id); await limparCacheMusicas(ctx.url); return 'Trecho excluído.'; },
  }),
];
