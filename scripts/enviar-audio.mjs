// Envia a Bíblia narrada (gerada no Colab) para o R2 da Cloudflare.
//
// Uso: node scripts/enviar-audio.mjs [pasta]   (padrão: ./audio-biblia)
// A pasta tem uma subpasta por livro (genesis/1.mp3, genesis/1.json, ...).
// O que já foi enviado fica anotado em <pasta>/.enviados.txt: pode parar e rodar de novo.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const BUCKET = 'igreja-mart-audio';
const SIMULTANEOS = 6;
const pasta = path.resolve(process.argv[2] ?? 'audio-biblia');
const registro = path.join(pasta, '.enviados.txt');
const enviados = new Set(fs.existsSync(registro) ? fs.readFileSync(registro, 'utf8').split('\n').filter(Boolean) : []);

const arquivos = [];
for (const livro of fs.readdirSync(pasta, { withFileTypes: true })) {
  if (!livro.isDirectory()) continue;
  for (const nome of fs.readdirSync(path.join(pasta, livro.name))) {
    // o .json só sobe depois do .mp3 do mesmo capítulo (o site usa o .json para saber que há áudio)
    if (/^\d+\.(mp3|json)$/.test(nome)) arquivos.push(`${livro.name}/${nome}`);
  }
}
arquivos.sort((a, b) => (a.endsWith('.json') ? 1 : 0) - (b.endsWith('.json') ? 1 : 0));
const faltam = arquivos.filter((a) => !enviados.has(a));
console.log(`${arquivos.length} arquivos, ${faltam.length} para enviar.`);

const enviar = (rel) =>
  new Promise((ok, erro) => {
    const tipo = rel.endsWith('.mp3') ? 'audio/mpeg' : 'application/json';
    const p = spawn('npx', ['wrangler', 'r2', 'object', 'put', `${BUCKET}/biblia/${rel}`, '--file', path.join(pasta, rel), '--content-type', tipo, '--remote'], { shell: true, stdio: ['ignore', 'ignore', 'pipe'] });
    let msg = '';
    p.stderr.on('data', (d) => (msg += d));
    p.on('close', (c) => (c === 0 ? ok() : erro(new Error(`${rel}: ${msg.trim().split('\n').pop()}`))));
  });

let i = 0;
let feitos = 0;
let falhas = 0;
const trabalhador = async () => {
  while (i < faltam.length) {
    const rel = faltam[i++];
    try {
      await enviar(rel);
      fs.appendFileSync(registro, rel + '\n');
      feitos++;
      if (feitos % 50 === 0 || feitos === faltam.length) console.log(`${feitos}/${faltam.length}`);
    } catch (e) {
      falhas++;
      console.error('Falhou:', e.message);
    }
  }
};
await Promise.all(Array.from({ length: SIMULTANEOS }, trabalhador));
console.log(`Concluído: ${feitos} enviados, ${falhas} falhas.${falhas ? ' Rode de novo para tentar as que faltaram.' : ''}`);
