// Prepara a foto de perfil no próprio aparelho: recorta em quadrado, diminui e converte para JPG.
// Refazer a imagem também apaga os dados escondidos dela (local e aparelho em que foi tirada).
const LADO = 512;

export async function prepararFoto(arquivo: File): Promise<string> {
  let img: ImageBitmap;
  try { img = await createImageBitmap(arquivo, { imageOrientation: 'from-image' }); } catch {
    throw new Error('Não conseguimos abrir essa imagem. Escolha uma foto em JPG ou PNG.');
  }
  const lado = Math.min(img.width, img.height);
  const tela = document.createElement('canvas');
  tela.width = tela.height = Math.min(LADO, lado);
  const c = tela.getContext('2d')!;
  c.fillStyle = '#fff';
  c.fillRect(0, 0, tela.width, tela.height);
  // Em foto em pé, o rosto costuma ficar na parte de cima
  c.drawImage(img, (img.width - lado) / 2, (img.height - lado) * 0.25, lado, lado, 0, 0, tela.width, tela.height);
  img.close();
  return tela.toDataURL('image/jpeg', 0.85);
}
