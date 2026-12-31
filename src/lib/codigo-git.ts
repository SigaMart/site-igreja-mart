/** O código (sha) que o GitHub dá a um arquivo com este texto. Serve para saber se o site publicado já tem a última versão. */
export async function codigoGit(texto: string) {
  const corpo = new TextEncoder().encode(texto), inicio = new TextEncoder().encode(`blob ${corpo.length}\0`);
  const tudo = new Uint8Array(inicio.length + corpo.length);
  tudo.set(inicio); tudo.set(corpo, inicio.length);
  return [...new Uint8Array(await crypto.subtle.digest('SHA-1', tudo))].map((b) => b.toString(16).padStart(2, '0')).join('');
}
