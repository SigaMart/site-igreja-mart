// Cartões de blog e devocionais a partir dos arquivos do site. Só no build (usa as fotos originais).
import { getImage } from 'astro:assets';
import type { CollectionEntry } from 'astro:content';
import { minutosDeLeitura, type Capa, type CartaoTexto } from './textos';

const prontas = new Map<string, Promise<Capa>>();
export function capaPronta(img: ImageMetadata): Promise<Capa> {
  let p = prontas.get(img.src);
  if (!p) {
    p = getImage({ src: img, widths: [400, 600, 800, 1000, 1400] }).then((i) => ({ src: i.src, srcset: i.srcSet.attribute, largura: img.width, altura: img.height }));
    prontas.set(img.src, p);
  }
  return p;
}
export async function cartao(e: CollectionEntry<'blog'> | CollectionEntry<'devocionais'>): Promise<CartaoTexto> {
  const d = e.data;
  return {
    id: e.id, titulo: d.titulo, descricao: d.descricao, data: d.data, autor: d.autor, minutos: minutosDeLeitura(e.body ?? ''),
    categoria: 'categoria' in d ? d.categoria : '', versiculo: 'versiculo' in d ? d.versiculo : '',
    capa: d.imagem ? await capaPronta(d.imagem) : null, imagemAlt: 'imagemAlt' in d ? d.imagemAlt : '',
  };
}
