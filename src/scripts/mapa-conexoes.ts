// Desenha o mapa de conexões dos membros: quem se liga fica perto; quem não tem ligação vai para a borda.
type Pessoa = { id: number; nome: string; curto: string; iniciais: string; foto: boolean; chefe: boolean; cargo: string; detalhe: string };
type Ligacao = { a: number; b: number; ab: string; ba: string; amigo: boolean };
type No = Pessoa & { x: number; y: number; r: number; grau: number; el?: SVGGElement; texto?: SVGTextElement };

const NS = 'http://www.w3.org/2000/svg';
const svg = <K extends keyof SVGElementTagNameMap>(nome: K, atributos: Record<string, string | number>) => {
  const e = document.createElementNS(NS, nome);
  for (const [k, v] of Object.entries(atributos)) e.setAttribute(k, String(v));
  return e;
};
const simples = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Posições: todos se afastam, as ligações aproximam e uma força leve puxa para o centro. */
function posicionar(nos: No[], ligacoes: { a: No; b: No }[]) {
  const ligados = nos.filter((n) => n.grau), n = ligados.length;
  ligados.forEach((p, i) => { const r = 32 * Math.sqrt(i + 0.5), t = i * 2.39996; p.x = r * Math.cos(t); p.y = r * Math.sin(t); });
  const voltas = Math.max(40, Math.min(350, Math.round(5e7 / (n * n + 1))));
  for (let v = 0; v < voltas; v++) {
    const calor = 1 - v / voltas, dx = new Float64Array(n), dy = new Float64Array(n), pos = new Map(ligados.map((p, i) => [p, i]));
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const x = ligados[i].x - ligados[j].x || 0.1, y = ligados[i].y - ligados[j].y || 0.1, d2 = x * x + y * y, f = 9000 / (d2 + 50) / Math.sqrt(d2) * 4;
        dx[i] += x * f; dy[i] += y * f; dx[j] -= x * f; dy[j] -= y * f;
      }
      dx[i] -= ligados[i].x * 0.03; dy[i] -= ligados[i].y * 0.03;
    }
    for (const { a, b } of ligacoes) {
      const x = b.x - a.x, y = b.y - a.y, d = Math.hypot(x, y) || 1, f = ((d - 95) / d) * 0.25, i = pos.get(a)!, j = pos.get(b)!;
      dx[i] += x * f; dy[i] += y * f; dx[j] -= x * f; dy[j] -= y * f;
    }
    for (let i = 0; i < n; i++) {
      const passo = Math.hypot(dx[i], dy[i]) || 1, m = Math.min(passo, 30 * calor + 1) / passo;
      ligados[i].x += dx[i] * m; ligados[i].y += dy[i] * m;
    }
  }
  // Sem ligação: em círculos ao redor dos outros
  const soltos = nos.filter((p) => !p.grau);
  let raio = Math.max(0, ...ligados.map((p) => Math.hypot(p.x, p.y))) + (n ? 95 : 0), i = 0;
  while (i < soltos.length) {
    const cabem = Math.max(1, Math.floor((2 * Math.PI * raio) / 75)), nesta = Math.min(cabem, soltos.length - i);
    for (let k = 0; k < nesta; k++, i++) { const t = (k / nesta) * 2 * Math.PI - Math.PI / 2; soltos[i].x = raio * Math.cos(t); soltos[i].y = raio * Math.sin(t); }
    raio += 75;
  }
}

export function montarMapa(caixa: HTMLElement) {
  const dados = JSON.parse(caixa.dataset.dados!) as { pessoas: Pessoa[]; ligacoes: Ligacao[] };
  const tela = caixa.querySelector<SVGSVGElement>('[data-tela]')!, painel = caixa.querySelector<HTMLElement>('[data-painel]')!, procurar = caixa.querySelector<HTMLInputElement>('[data-procurar]')!;
  const nos: No[] = dados.pessoas.map((p) => ({ ...p, x: 0, y: 0, r: 0, grau: 0 })), porId = new Map(nos.map((n) => [n.id, n]));
  const ligacoes = dados.ligacoes.map((l) => ({ ...l, a: porId.get(l.a)!, b: porId.get(l.b)!, el: undefined as SVGLineElement | undefined }));
  for (const l of ligacoes) { l.a.grau++; l.b.grau++; }
  for (const n of nos) n.r = Math.min(30, 19 + n.grau * 1.6);
  posicionar(nos, ligacoes);

  // ---------- Desenho
  const recorte = svg('clipPath', { id: 'recorte-foto', clipPathUnits: 'objectBoundingBox' });
  recorte.append(svg('circle', { cx: 0.5, cy: 0.5, r: 0.5 }));
  tela.append(recorte);
  for (const l of ligacoes) {
    l.el = svg('line', { x1: l.a.x, y1: l.a.y, x2: l.b.x, y2: l.b.y, stroke: l.amigo ? '#2a78d6' : '#dd6d00', 'stroke-width': 2, ...(l.amigo ? { 'stroke-dasharray': '6 4' } : {}) });
    tela.append(l.el);
  }
  for (const n of nos) {
    const g = svg('g', { transform: `translate(${n.x} ${n.y})`, 'data-id': n.id, style: 'cursor:pointer' });
    const dica = svg('title', {}); dica.textContent = `${n.nome}: ${n.grau} ${n.grau === 1 ? 'ligação' : 'ligações'}`;
    const letras = svg('text', { 'text-anchor': 'middle', dy: '0.35em', 'font-size': 12, 'font-weight': 800, fill: '#b25200' }); letras.textContent = n.iniciais;
    n.texto = svg('text', { 'text-anchor': 'middle', y: n.r + 15, 'font-size': 11, 'font-weight': 600, fill: '#2a1d16', stroke: '#fffaf4', 'stroke-width': 3, 'paint-order': 'stroke' }); n.texto.textContent = n.curto;
    g.append(dica,
      svg('circle', { r: n.r + 4, fill: 'transparent' }), // área de toque maior que o desenho
      svg('circle', { r: n.r, fill: '#fff' }), letras);
    if (n.foto) {
      const foto = svg('image', { href: `/api/admin/membros-foto/?id=${n.id}`, x: -n.r, y: -n.r, width: n.r * 2, height: n.r * 2, preserveAspectRatio: 'xMidYMid slice', 'clip-path': 'url(#recorte-foto)' });
      foto.addEventListener('error', () => foto.remove()); // sem a foto, ficam as iniciais
      g.append(foto);
    }
    // A borda destaca o chefe de família e fica por cima da foto
    g.append(svg('circle', { r: n.r, fill: 'none', stroke: n.chefe ? '#fb8300' : n.grau ? '#a89c94' : '#8d8078', 'stroke-width': n.chefe ? 4.5 : 2, ...(n.grau || n.chefe ? {} : { 'stroke-dasharray': '4 3' }) }), n.texto);
    n.el = g; tela.append(g);
  }

  // ---------- Enquadramento: vista = centro e escala (pixels por unidade)
  const vista = { x: 0, y: 0, z: 1 };
  let zTudo = 1;
  const tamanho = () => ({ l: tela.clientWidth || 600, a: tela.clientHeight || 400 });
  const aplicar = () => {
    const { l, a } = tamanho();
    tela.setAttribute('viewBox', `${vista.x - l / vista.z / 2} ${vista.y - a / vista.z / 2} ${l / vista.z} ${a / vista.z}`);
    // Muita gente vista de longe: os nomes só atrapalham, aparecem ao aproximar
    for (const n of nos) n.texto!.style.display = vista.z > 0.6 || n.el!.dataset.foco ? '' : 'none';
  };
  const verTudo = () => {
    const xs = nos.map((n) => n.x), ys = nos.map((n) => n.y), { l, a } = tamanho();
    const x0 = Math.min(...xs) - 45, x1 = Math.max(...xs) + 45, y0 = Math.min(...ys) - 45, y1 = Math.max(...ys) + 50;
    // 50 px livres embaixo, onde ficam os botões
    vista.z = zTudo = Math.min(1.5, l / (x1 - x0), (a - 50) / (y1 - y0));
    vista.x = (x0 + x1) / 2; vista.y = (y0 + y1) / 2 + 25 / vista.z;
    aplicar();
  };
  const zoom = (f: number) => { vista.z = Math.max(zTudo * 0.6, Math.min(4, vista.z * f)); aplicar(); };

  // ---------- Seleção
  let escolhido: No | null = null, tipo = 'todas';
  const visivel = (l: { amigo: boolean }) => tipo === 'todas' || (tipo === 'amigos') === l.amigo;
  function realcar() {
    const perto = new Set<No>(escolhido ? [escolhido] : []);
    for (const l of ligacoes) {
      const v = visivel(l), minha = v && !!escolhido && (l.a === escolhido || l.b === escolhido);
      if (minha) { perto.add(l.a); perto.add(l.b); }
      l.el!.style.display = v ? '' : 'none';
      l.el!.style.opacity = !escolhido || minha ? '1' : '0.12';
    }
    for (const n of nos) {
      n.el!.style.opacity = !escolhido || perto.has(n) ? '1' : '0.2';
      if (escolhido && perto.has(n)) n.el!.dataset.foco = '1'; else delete n.el!.dataset.foco;
    }
    aplicar();
  }
  const el = <K extends keyof HTMLElementTagNameMap>(nome: K, classe: string, texto = '') => { const e = document.createElement(nome); e.className = classe; e.textContent = texto; return e; };
  function mostrar(n: No | null) {
    escolhido = n;
    painel.hidden = !n;
    painel.replaceChildren();
    if (n) {
      const topo = el('div', 'flex items-center gap-3'), dados = el('div', 'min-w-0');
      let rosto: HTMLElement;
      const classe = 'flex size-12 shrink-0 items-center justify-center rounded-full bg-laranja-50 object-cover text-sm font-extrabold text-laranja-700';
      if (n.foto) { const img = el('img', classe); img.src = `/api/admin/membros-foto/?id=${n.id}`; img.alt = ''; rosto = img; } else { rosto = el('span', classe, n.iniciais); rosto.ariaHidden = 'true'; }
      dados.append(el('b', 'block leading-tight', n.nome), el('span', 'block text-xs text-tinta-suave', [n.cargo, n.chefe && 'Chefe de família', n.detalhe].filter(Boolean).join(' · ')));
      topo.append(rosto, dados);
      const lista = el('ul', 'mt-3 max-h-52 divide-y divide-tinta/8 overflow-y-auto text-sm');
      for (const l of ligacoes.filter((x) => visivel(x) && (x.a === n || x.b === n))) {
        const outro = l.a === n ? l.b : l.a, li = el('li', ''), b = el('button', 'flex w-full cursor-pointer justify-between gap-3 py-2 text-left hover:underline');
        b.type = 'button';
        b.append(el('b', '', outro.nome), el('span', 'shrink-0 text-xs text-tinta-suave', l.a === n ? l.ab : l.ba));
        b.addEventListener('click', () => focar(outro));
        li.append(b); lista.append(li);
      }
      const abrir = el('a', 'btn btn-contorno adm-btn-p mt-3', 'Abrir ficha'); abrir.href = `/admin/membros/ficha/?id=${n.id}`;
      painel.append(topo, lista.children.length ? lista : el('p', 'mt-3 text-sm text-tinta-suave', 'Nenhuma ligação para mostrar.'), abrir);
    }
    realcar();
  }
  function focar(n: No) { vista.x = n.x; vista.y = n.y; vista.z = Math.max(vista.z, 1); mostrar(n); }

  // ---------- Arrastar, aproximar com dois dedos e tocar
  const dedos = new Map<number, { x: number; y: number }>();
  let andou = 0;
  tela.addEventListener('pointerdown', (e) => { if (!dedos.size) andou = 0; dedos.set(e.pointerId, { x: e.clientX, y: e.clientY }); });
  addEventListener('pointermove', (e) => {
    const antes = dedos.get(e.pointerId);
    if (!antes) return;
    const agora = { x: e.clientX, y: e.clientY }, outro = [...dedos].find(([id]) => id !== e.pointerId)?.[1];
    andou += Math.hypot(agora.x - antes.x, agora.y - antes.y);
    if (andou < 5) return;
    vista.x -= (agora.x - antes.x) / vista.z / dedos.size; vista.y -= (agora.y - antes.y) / vista.z / dedos.size;
    dedos.set(e.pointerId, agora);
    if (outro) zoom(Math.hypot(agora.x - outro.x, agora.y - outro.y) / (Math.hypot(antes.x - outro.x, antes.y - outro.y) || 1)); else aplicar();
  });
  for (const t of ['pointerup', 'pointercancel'] as const) addEventListener(t, (e) => dedos.delete(e.pointerId));
  tela.addEventListener('click', (e) => {
    if (andou >= 5) return; // foi um arrasto
    const id = (e.target as Element).closest<SVGGElement>('[data-id]')?.dataset.id;
    mostrar(id ? porId.get(Number(id))! : null);
  });
  // Rolagem comum continua rolando a página; com Ctrl (ou pinça no touchpad), aproxima
  tela.addEventListener('wheel', (e) => { if (e.ctrlKey) { e.preventDefault(); zoom(e.deltaY < 0 ? 1.15 : 0.87); } }, { passive: false });
  caixa.querySelectorAll<HTMLElement>('[data-zoom]').forEach((b) => b.addEventListener('click', () => { const f = Number(b.dataset.zoom); if (f) zoom(f); else { procurar.value = ''; mostrar(null); verTudo(); } }));
  const tipos = caixa.querySelectorAll<HTMLElement>('[data-tipo]');
  tipos.forEach((b) => b.addEventListener('click', () => { tipo = b.dataset.tipo!; tipos.forEach((x) => x.setAttribute('aria-pressed', String(x === b))); mostrar(escolhido); }));
  procurar.addEventListener('input', () => {
    const q = simples(procurar.value.trim());
    if (q.length < 3) { if (!q) { mostrar(null); verTudo(); } return; }
    const n = nos.find((x) => simples(x.nome).startsWith(q)) ?? nos.find((x) => simples(x.nome).includes(q));
    if (n) focar(n);
  });
  let largura = 0;
  new ResizeObserver(() => { if (tela.clientWidth !== largura) { largura = tela.clientWidth; verTudo(); } }).observe(tela);
  verTudo();
}
