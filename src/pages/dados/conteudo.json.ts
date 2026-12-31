// Títulos e datas de devocionais e blog no último build (o painel e o agendador usam).
import { getCollection } from 'astro:content';
import { momentoPublicacao } from '../../lib/publicado';

// Mesmo código que o GitHub dá a cada arquivo: por ele o painel sabe se o texto mudou depois deste build
const arquivos = import.meta.glob<string>(['/src/content/blog/*.md', '/src/content/devocionais/*.md'], { query: '?raw', import: 'default', eager: true });
async function codigo(caminho: string) {
  const texto = new TextEncoder().encode(arquivos[caminho] ?? ''), inicio = new TextEncoder().encode(`blob ${texto.length}\0`);
  const tudo = new Uint8Array(inicio.length + texto.length);
  tudo.set(inicio); tudo.set(texto, inicio.length);
  return [...new Uint8Array(await crypto.subtle.digest('SHA-1', tudo))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export const GET = async () => {
  const item = (pasta: string) => async (e: { id: string; data: { titulo: string; data: Date; rascunho?: boolean } }) => {
    const publicaEm = momentoPublicacao(e.data.data);
    return {
      id: e.id, caminho: `/${pasta}/${e.id}/`, titulo: e.data.titulo, data: e.data.data.toISOString(), rascunho: !!e.data.rascunho,
      publicaEm: new Date(publicaEm).toISOString(), agendado: !e.data.rascunho && publicaEm > Date.now(),
      sha: await codigo(`/src/content/${pasta}/${e.id}.md`),
    };
  };
  return Response.json({
    geradoEm: new Date().toISOString(),
    devocionais: await Promise.all((await getCollection('devocionais')).map(item('devocionais'))),
    blog: await Promise.all((await getCollection('blog')).map(item('blog'))),
  });
};
