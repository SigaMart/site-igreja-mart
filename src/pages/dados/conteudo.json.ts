// Títulos e datas de devocionais e blog no último build (o painel e o agendador usam).
import { getCollection, type CollectionEntry } from 'astro:content';
import { codigoGit } from '../../lib/codigo-git';
import { cartao } from '../../lib/textos-site';
import { momentoPublicacao } from '../../lib/publicado';

// Mesmo código que o GitHub dá a cada arquivo: por ele o painel sabe se o texto mudou depois deste build
const arquivos = import.meta.glob<string>(['/src/content/blog/*.md', '/src/content/devocionais/*.md'], { query: '?raw', import: 'default', eager: true });
export const GET = async () => {
  const item = (pasta: string) => async (e: CollectionEntry<'blog'> | CollectionEntry<'devocionais'>) => {
    const publicaEm = momentoPublicacao(e.data.data);
    return {
      ...(await cartao(e)), caminho: `/${pasta}/${e.id}/`, data: e.data.data.toISOString(), rascunho: !!e.data.rascunho,
      publicaEm: new Date(publicaEm).toISOString(), agendado: !e.data.rascunho && publicaEm > Date.now(),
      sha: await codigoGit(arquivos[`/src/content/${pasta}/${e.id}.md`] ?? ''),
    };
  };
  return Response.json({
    geradoEm: new Date().toISOString(),
    devocionais: await Promise.all((await getCollection('devocionais')).map(item('devocionais'))),
    blog: await Promise.all((await getCollection('blog')).map(item('blog'))),
  });
};
