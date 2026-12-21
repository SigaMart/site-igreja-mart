// Narração dos versículos com a voz do próprio aparelho (Web Speech API).
// A palavra que está sendo lida fica em negrito. Quando o navegador não avisa
// a posição da fala (evento "boundary"), a posição é estimada pelo tempo.

const lista = document.getElementById('versos') as HTMLOListElement | null;
const barra = document.getElementById('narrador') as HTMLDivElement | null;
const botaoOuvir = document.getElementById('ouvir') as HTMLButtonElement | null;
const fala = window.speechSynthesis;

const VELOCIDADES = [1, 1.25, 1.5, 0.75];

if (lista && barra && botaoOuvir && fala && 'SpeechSynthesisUtterance' in window) {
  const rotulo = barra.querySelector<HTMLElement>('[data-ref]')!;
  const bPausa = barra.querySelector<HTMLButtonElement>('[data-pausa]')!;
  const bVel = barra.querySelector<HTMLButtonElement>('[data-vel]')!;
  const bParar = barra.querySelector<HTMLButtonElement>('[data-parar]')!;

  let fila: number[] = [];
  let pos = 0;
  let tocando = false;
  let vel = Number(localStorage.getItem('narrar-vel')) || 1;
  let sessao = 0; // invalida eventos de falas canceladas
  let relogio: number | undefined;
  let voz: SpeechSynthesisVoice | undefined;

  // Prefere voz masculina e natural (neural). Os nomes variam por sistema:
  // Edge/Windows 11 "Antonio Online (Natural)", Windows "Daniel", Apple "Felipe".
  const MASCULINAS = /antonio|donato|fabio|f[aá]bio|humberto|julio|j[uú]lio|nicolau|valerio|val[eé]rio|daniel|felipe|ricardo|male|masculin/i;
  const NATURAL = /natural|online|neural|premium|enhanced|aprimorad/i;
  const FEMININAS = /maria|francisca|luciana|thalita|leila|elza|manuela|yara|brenda|giovanna|leticia|let[ií]cia|female|feminin/i;
  const escolherVoz = () => {
    const br = fala.getVoices().filter((v) => /^pt[-_]BR/i.test(v.lang));
    const pt = br.length ? br : fala.getVoices().filter((v) => /^pt/i.test(v.lang));
    const nota = (v: SpeechSynthesisVoice) =>
      (MASCULINAS.test(v.name) ? 10 : FEMININAS.test(v.name) ? 0 : 3) + (NATURAL.test(v.name) ? 5 : 0) + (/antonio/i.test(v.name) ? 2 : 0);
    voz = [...pt].sort((x, y) => nota(y) - nota(x))[0];
  };
  escolherVoz();
  fala.addEventListener?.('voiceschanged', escolherVoz);

  botaoOuvir.hidden = false;
  bVel.textContent = `${vel}x`;

  const li = (n: number) => document.getElementById('v' + n) as HTMLLIElement | null;

  // Quebra o texto do versículo em palavras (uma vez só), guardando onde cada uma começa.
  // Mantém os trechos em vermelho (falas de Jesus), quebrando cada nó de texto separadamente.
  const palavras = (el: HTMLLIElement) => {
    const caixa = el.querySelector<HTMLElement>('[data-texto]')!;
    if (!caixa.querySelector('[data-i]')) {
      const nos: Text[] = [];
      const w = document.createTreeWalker(caixa, NodeFilter.SHOW_TEXT);
      while (w.nextNode()) nos.push(w.currentNode as Text);
      let i = 0;
      for (const no of nos) {
        const frag = document.createDocumentFragment();
        for (const parte of (no.textContent ?? '').split(/(\s+)/)) {
          if (!parte) continue;
          if (/^\s+$/.test(parte)) frag.append(parte);
          else {
            const s = document.createElement('span');
            s.dataset.i = String(i);
            s.textContent = parte;
            frag.append(s);
          }
          i += parte.length;
        }
        no.replaceWith(frag);
      }
    }
    return { texto: caixa.textContent ?? '', spans: [...caixa.querySelectorAll<HTMLElement>('[data-i]')] };
  };

  const limparDestaque = () => {
    lista.querySelectorAll('.narrando').forEach((e) => e.classList.remove('narrando'));
    lista.querySelectorAll('.lida').forEach((e) => e.classList.remove('lida'));
  };

  const marcarPalavra = (spans: HTMLElement[], idx: number) => {
    let alvo: HTMLElement | undefined;
    for (const s of spans) { if (Number(s.dataset.i) <= idx) alvo = s; else break; }
    spans.forEach((s) => s.classList.toggle('lida', s === alvo));
  };

  const mostrarNaTela = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    if (r.top < 90 || r.bottom > innerHeight - 140) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const atualizarBarra = () => {
    rotulo.textContent = fila.length ? `Versículo ${fila[Math.min(pos, fila.length - 1)]}` : '';
    bPausa.querySelector('[data-ic-play]')!.toggleAttribute('hidden', tocando);
    bPausa.querySelector('[data-ic-pausa]')!.toggleAttribute('hidden', !tocando);
    bPausa.setAttribute('aria-label', tocando ? 'Pausar' : 'Continuar');
  };

  const lerAtual = () => {
    clearInterval(relogio);
    const minha = ++sessao;
    fala.cancel();
    limparDestaque();
    if (pos >= fila.length) { parar(); return; }

    const el = li(fila[pos])!;
    const { texto, spans } = palavras(el);
    el.classList.add('narrando');
    mostrarNaTela(el);
    atualizarBarra();

    const u = new SpeechSynthesisUtterance(texto.replace(/[[\]]/g, ' '));
    u.lang = voz?.lang ?? 'pt-BR';
    if (voz) u.voice = voz;
    u.rate = vel;

    // Estimativa por tempo, usada até (e se) o navegador mandar "boundary"
    let real = false;
    let comecou = false;
    let inicio = 0;
    const tempos: number[] = [];
    let acc = 0;
    for (const s of spans) {
      tempos.push(acc);
      const w = s.textContent ?? '';
      acc += (w.length + 1) * 62 + (/[.;:!?]$/.test(w) ? 380 : /,$/.test(w) ? 200 : 0);
    }
    u.onstart = () => {
      if (minha !== sessao) return;
      comecou = true;
      inicio = performance.now();
      if (spans[0]) marcarPalavra(spans, 0);
      relogio = window.setInterval(() => {
        if (real || minha !== sessao) return;
        const t = (performance.now() - inicio) * vel;
        let k = 0;
        while (k + 1 < tempos.length && tempos[k + 1] <= t) k++;
        marcarPalavra(spans, Number(spans[k]?.dataset.i ?? 0));
      }, 80);
    };
    u.onboundary = (e) => {
      if (minha !== sessao || (e.name && e.name !== 'word')) return;
      real = true;
      marcarPalavra(spans, e.charIndex);
    };
    u.onend = () => {
      if (minha !== sessao) return;
      clearInterval(relogio);
      // Terminou sem nem começar: o aparelho não tem voz disponível
      if (!comecou) { semVoz(); return; }
      pos++;
      lerAtual();
    };
    u.onerror = (e) => {
      if (minha !== sessao || e.error === 'interrupted' || e.error === 'canceled') return;
      parar();
    };
    fala.speak(u);
  };

  function semVoz() {
    parar();
    const txt = botaoOuvir!.lastChild!;
    const antes = txt.textContent;
    txt.textContent = ' Sem voz neste aparelho';
    setTimeout(() => (txt.textContent = antes), 4000);
  }

  function parar() {
    sessao++;
    clearInterval(relogio);
    fala.cancel();
    tocando = false;
    fila = [];
    limparDestaque();
    barra!.hidden = true;
    delete document.body.dataset.narrando;
  }

  const comecar = (versos: number[]) => {
    fila = versos;
    pos = 0;
    tocando = true;
    barra.hidden = false;
    document.body.dataset.narrando = '';
    lerAtual();
  };

  const todos = () => [...lista.querySelectorAll<HTMLLIElement>('li[data-v]')].map((l) => Number(l.dataset.v));

  botaoOuvir.addEventListener('click', () => comecar(todos()));
  // Barra de seleção: "Ouvir" lê só os versículos marcados
  document.addEventListener('narrar', (e) => comecar((e as CustomEvent<number[]>).detail));

  bPausa.addEventListener('click', () => {
    if (tocando) {
      // pause() falha em vários celulares: para e retoma do começo do versículo
      tocando = false;
      sessao++;
      clearInterval(relogio);
      fala.cancel();
      atualizarBarra();
    } else {
      tocando = true;
      lerAtual();
    }
  });
  bVel.addEventListener('click', () => {
    vel = VELOCIDADES[(VELOCIDADES.indexOf(vel) + 1) % VELOCIDADES.length];
    localStorage.setItem('narrar-vel', String(vel));
    bVel.textContent = `${vel}x`;
    if (tocando) lerAtual();
  });
  bParar.addEventListener('click', parar);

  // Durante a narração, tocar em um versículo pula para ele
  lista.addEventListener('click', (e) => {
    if (!('narrando' in document.body.dataset)) return;
    const alvo = (e.target as HTMLElement).closest<HTMLLIElement>('li[data-v]');
    if (!alvo) return;
    const v = Number(alvo.dataset.v);
    const todosV = todos();
    fila = todosV.slice(todosV.indexOf(v));
    pos = 0;
    tocando = true;
    lerAtual();
  }, true);

  addEventListener('pagehide', () => fala.cancel());
}
