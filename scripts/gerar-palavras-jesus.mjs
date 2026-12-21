// Gera src/data/palavras-jesus.json: trechos de cada versículo que são falas de Jesus
// ("letras vermelhas"), em posições de caractere do texto da Bíblia Livre.
//
// Fonte das marcações: King James Version (domínio público), arquivos USFM do eBible.org
// (https://ebible.org/Scriptures/eng-kjv2006_usfm.zip), que marcam as falas com \wj ... \wj*.
// Como o texto em inglês e o português não batem palavra por palavra, o trecho é
// projetado pela proporção do versículo e encaixado na pontuação do português
// (início depois de ":", fim em ". ? ! ;").
//
// Uso: node scripts/gerar-palavras-jesus.mjs <pasta-com-os-usfm>
import fs from 'node:fs';
import path from 'node:path';

const pasta = process.argv[2];
if (!pasta) { console.error('Informe a pasta com os arquivos .usfm'); process.exit(1); }

const LIVROS = { MAT: 'mateus', MRK: 'marcos', LUK: 'lucas', JHN: 'joao', ACT: 'atos', '1CO': '1-corintios', '2CO': '2-corintios', REV: 'apocalipse' };
const biblia = JSON.parse(fs.readFileSync(new URL('../src/data/biblia.json', import.meta.url), 'utf8'));

// Lê um versículo USFM e devolve o texto limpo + trechos vermelhos (proporção 0..1)
function lerVerso(bruto) {
  let texto = '';
  let vermelho = false;
  const trechos = [];
  let ini = 0;
  // remove marcadores de palavra (\w x|strong="..."\w*, \+w, \add, \+add) mantendo o texto
  const limpo = bruto
    .replace(/\\\+?w\s+([^|\\]*)\|[^\\]*\\\+?w\*/g, '$1')
    .replace(/\\\+?(add|nd|qt|tl|sc)\*?/g, '')
    .replace(/\\f\s.*?\\f\*/g, '');
  for (const parte of limpo.split(/(\\wj\*|\\wj\s)/)) {
    if (/^\\wj\s$/.test(parte)) { if (!vermelho) { vermelho = true; ini = texto.length; } continue; }
    if (parte === '\\wj*') { if (vermelho) { trechos.push([ini, texto.length]); vermelho = false; } continue; }
    texto += parte.replace(/\\[a-z0-9+*]+/g, '').replace(/\s+/g, ' ');
  }
  if (vermelho) trechos.push([ini, texto.length]);
  // tira espaços das bordas e converte em proporção
  const inicioReal = texto.length - texto.trimStart().length;
  const total = texto.trim().length || 1;
  return trechos
    .map(([a, b]) => {
      while (a < b && /\s/.test(texto[a])) a++;
      while (b > a && /\s/.test(texto[b - 1])) b--;
      return [(a - inicioReal) / total, (b - inicioReal) / total];
    })
    .filter(([a, b]) => b - a > 0.02);
}

// Posições "boas" para começar/terminar uma fala no texto em português
function cortes(pt, re) {
  const pos = [];
  for (const m of pt.matchAll(re)) pos.push(m.index + m[0].length);
  return pos;
}
const maisPerto = (lista, alvo) => lista.reduce((m, p) => (Math.abs(p - alvo) < Math.abs(m - alvo) ? p : m), lista[0]);

function projetar(pt, [a, b]) {
  const n = pt.length;
  let s = 0;
  let e = n;
  if (a > 0.03) {
    let ops = cortes(pt, /:\s*/g);
    if (!ops.length) ops = cortes(pt, /[,;.]\s+/g);
    s = ops.length ? maisPerto(ops, a * n) : Math.round(a * n);
  }
  if (b < 0.97) {
    const ops = cortes(pt, /[.?!;](?=\s)/g).filter((p) => p > s + 3);
    e = ops.length ? maisPerto(ops, b * n) : n;
  }
  // pula espaços e aspas iniciais
  while (s < e && /[\s"“]/.test(pt[s])) s++;
  return e - s > 2 ? [s, e] : null;
}

const saida = {};
let contagem = 0;
for (const arq of fs.readdirSync(pasta)) {
  const m = arq.match(/^\d+-([0-9A-Z]{3})/);
  const slug = m && LIVROS[m[1]];
  if (!slug) continue;
  const livro = biblia.find((l) => l.slug === slug);
  const usfm = fs.readFileSync(path.join(pasta, arq), 'utf8');
  let cap = 0;
  for (const linha of usfm.split(/\r?\n(?=\\[cvp])/)) {
    const c = linha.match(/^\\c\s+(\d+)/);
    if (c) { cap = +c[1]; continue; }
    const v = linha.match(/^\\v\s+(\d+)\s+([\s\S]*)$/);
    if (!v || !linha.includes('\\wj')) continue;
    const num = +v[1];
    const pt = livro.capitulos[cap - 1]?.[num - 1];
    if (!pt) continue;
    const trechos = lerVerso(v[2]).map((t) => projetar(pt, t)).filter(Boolean);
    if (!trechos.length) continue;
    // junta trechos que se sobrepõem depois do encaixe
    trechos.sort((x, y) => x[0] - y[0]);
    const unidos = [];
    for (const t of trechos) {
      const u = unidos[unidos.length - 1];
      if (u && t[0] <= u[1] + 2) u[1] = Math.max(u[1], t[1]);
      else unidos.push([...t]);
    }
    ((saida[slug] ??= {})[cap] ??= {})[num] = unidos;
    contagem++;
  }
}
fs.writeFileSync(new URL('../src/data/palavras-jesus.json', import.meta.url), JSON.stringify(saida));
console.log(`${contagem} versículos com palavras de Jesus.`);
