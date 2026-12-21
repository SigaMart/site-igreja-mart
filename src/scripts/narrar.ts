// Narração dos versículos, com a palavra que está sendo lida em negrito.
//
// 1) Áudio gravado (voz Kokoro "pm_alex", gerada no Colab e guardada no R2):
//    /audio/biblia/<livro>/<cap>.mp3 + .json com o tempo de cada palavra.
// 2) Sem áudio gravado para o capítulo: usa a voz do próprio aparelho (Web Speech API).
//    Quando o navegador não avisa a posição da fala (evento "boundary"),
//    a posição é estimada pelo tempo.

const lista = document.getElementById('versos') as HTMLOListElement | null;
const barra = document.getElementById('narrador') as HTMLDivElement | null;
const botaoOuvir = document.getElementById('ouvir') as HTMLButtonElement | null;
const fala = 'speechSynthesis' in window ? window.speechSynthesis : undefined;

const VELOCIDADES = [1, 1.25, 1.5, 0.75];

type Marcas = { v: [number, number, number[]][]; d: number };

if (lista && barra && botaoOuvir) {
  const rotulo = barra.querySelector<HTMLElement>('[data-ref]')!;
  const bPausa = barra.querySelector<HTMLButtonElement>('[data-pausa]')!;
  const bVel = barra.querySelector<HTMLButtonElement>('[data-vel]')!;
  const bParar = barra.querySelector<HTMLButtonElement>('[data-parar]')!;
  const { livro = '', cap = '', nome = '' } = lista.dataset;

  let fila: number[] = [];
  let pos = 0;
  let tocando = false;
  let vel = Number(localStorage.getItem('narrar-vel')) || 1;
  let modo: 'audio' | 'fala' = 'fala';

  botaoOuvir.hidden = false;
  bVel.textContent = `${vel}x`;

  const li = (n: number) => document.getElementById('v' + n) as HTMLLIElement | null;
  const todos = () => [...lista.querySelectorAll<HTMLLIElement>('li[data-v]')].map((l) => Number(l.dataset.v));

  // ---------- Palavras na página ----------

  // Quebra o texto do versículo em palavras (uma vez só), guardando onde cada uma começa.
  // Mantém os trechos em vermelho (falas de Jesus), quebrando cada nó de texto separadamente.
  const cachePalavras = new Map<HTMLElement, { texto: string; spans: HTMLElement[]; inicios: number[] }>();
  const palavras = (el: HTMLLIElement) => {
    const pronto = cachePalavras.get(el);
    if (pronto) return pronto;
    const caixa = el.querySelector<HTMLElement>('[data-texto]')!;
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
    const texto = caixa.textContent ?? '';
    // posição (em caracteres) do início de cada palavra do texto, na ordem do áudio gravado
    const inicios = [...texto.matchAll(/\S+/g)].map((m) => m.index!);
    const r = { texto, spans: [...caixa.querySelectorAll<HTMLElement>('[data-i]')], inicios };
    cachePalavras.set(el, r);
    return r;
  };

  const limparDestaque = () => {
    lista.querySelectorAll('.narrando').forEach((e) => e.classList.remove('narrando'));
    lista.querySelectorAll('.lida').forEach((e) => e.classList.remove('lida'));
  };

  let ultimaLida: HTMLElement | undefined;
  const marcarPalavra = (spans: HTMLElement[], idx: number) => {
    let alvo: HTMLElement | undefined;
    for (const s of spans) { if (Number(s.dataset.i) <= idx) alvo = s; else break; }
    if (alvo === ultimaLida) return;
    ultimaLida?.classList.remove('lida');
    alvo?.classList.add('lida');
    ultimaLida = alvo;
  };

  const mostrarNaTela = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    if (r.top < 90 || r.bottom > innerHeight - 140) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const destacarVerso = (v: number) => {
    limparDestaque();
    ultimaLida = undefined;
    const el = li(v)!;
    el.classList.add('narrando');
    mostrarNaTela(el);
    atualizarBarra();
    return el;
  };

  const atualizarBarra = () => {
    rotulo.textContent = fila.length ? `Versículo ${fila[Math.min(pos, fila.length - 1)]}` : '';
    bPausa.querySelector('[data-ic-play]')!.toggleAttribute('hidden', tocando);
    bPausa.querySelector('[data-ic-pausa]')!.toggleAttribute('hidden', !tocando);
    bPausa.setAttribute('aria-label', tocando ? 'Pausar' : 'Continuar');
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = tocando ? 'playing' : 'paused';
  };

  // ---------- 1) Áudio gravado ----------

  let marcas: Promise<Marcas | null> | undefined;
  const carregarMarcas = () =>
    (marcas ??= fetch(`/audio/biblia/${livro}/${cap}.json`)
      .then((r) => (r.ok ? (r.json() as Promise<Marcas>) : null))
      .catch(() => null));

  let audio: HTMLAudioElement | undefined;
  let dados: Marcas | null = null;
  let quadro = 0;
  let versoAtual = 0;

  const criarAudio = () => {
    if (audio) return audio;
    audio = new Audio(`/audio/biblia/${livro}/${cap}.mp3`);
    audio.preload = 'auto';
    audio.addEventListener('ended', parar);
    audio.addEventListener('timeupdate', passo);
    audio.addEventListener('error', () => {
      // áudio não carregou: continua com a voz do aparelho
      if (modo !== 'audio' || !tocando) return;
      modo = 'fala';
      lerAtual();
    });
    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({ title: `${nome} ${cap}`, artist: 'Bíblia narrada · Igreja MART' });
      navigator.mediaSession.setActionHandler('play', () => !tocando && alternarPausa());
      navigator.mediaSession.setActionHandler('pause', () => tocando && alternarPausa());
      navigator.mediaSession.setActionHandler('stop', parar);
    }
    return audio;
  };

  // Acompanha o áudio: troca de versículo e marca a palavra. Roda a cada quadro de tela
  // e também no "timeupdate" do áudio (que continua com a tela apagada ou a aba em segundo plano).
  const passo = () => {
    if (!audio || !dados || !tocando || modo !== 'audio') return false;
    const t = audio.currentTime;
    let v = fila[pos];
    const [, fim] = dados.v[v - 1];
    if (t >= fim) {
      pos++;
      if (pos >= fila.length) { parar(); return false; }
      const prox = fila[pos];
      // versículos selecionados fora de sequência: pula para o próximo
      if (prox !== v + 1) audio.currentTime = dados.v[prox - 1][0];
      v = prox;
    }
    if (v !== versoAtual) { versoAtual = v; destacarVerso(v); }
    const [ini, , tempos] = dados.v[v - 1];
    if (t >= ini - 0.05) {
      const { spans, inicios } = palavras(li(v)!);
      let k = -1;
      for (let i = 0; i < tempos.length; i++) { if (tempos[i] <= t + 0.04) k = i; else break; }
      if (k >= 0 && inicios[k] !== undefined) marcarPalavra(spans, inicios[k]);
    }
    return true;
  };
  const acompanhar = () => {
    cancelAnimationFrame(quadro);
    if (passo()) quadro = requestAnimationFrame(acompanhar);
  };

  const tocarAudio = (inicioDoCapitulo: boolean) => {
    const a = criarAudio();
    versoAtual = 0;
    a.playbackRate = vel;
    a.currentTime = inicioDoCapitulo ? 0 : dados!.v[fila[pos] - 1][0];
    destacarVerso(fila[pos]);
    a.play().then(acompanhar).catch(() => { modo = 'fala'; lerAtual(); });
  };

  // ---------- 2) Voz do aparelho ----------

  let sessao = 0; // invalida eventos de falas canceladas
  let relogio: number | undefined;
  let voz: SpeechSynthesisVoice | undefined;

  // Prefere voz masculina e natural (neural). Os nomes variam por sistema:
  // Edge/Windows 11 "Antonio Online (Natural)", Windows "Daniel", Apple "Felipe".
  const MASCULINAS = /antonio|donato|fabio|f[aá]bio|humberto|julio|j[uú]lio|nicolau|valerio|val[eé]rio|daniel|felipe|ricardo|male|masculin/i;
  const NATURAL = /natural|online|neural|premium|enhanced|aprimorad/i;
  const FEMININAS = /maria|francisca|luciana|thalita|leila|elza|manuela|yara|brenda|giovanna|leticia|let[ií]cia|female|feminin/i;
  const escolherVoz = () => {
    if (!fala) return;
    const br = fala.getVoices().filter((v) => /^pt[-_]BR/i.test(v.lang));
    const pt = br.length ? br : fala.getVoices().filter((v) => /^pt/i.test(v.lang));
    const nota = (v: SpeechSynthesisVoice) =>
      (MASCULINAS.test(v.name) ? 10 : FEMININAS.test(v.name) ? 0 : 3) + (NATURAL.test(v.name) ? 5 : 0) + (/antonio/i.test(v.name) ? 2 : 0);
    voz = [...pt].sort((x, y) => nota(y) - nota(x))[0];
  };
  escolherVoz();
  fala?.addEventListener?.('voiceschanged', escolherVoz);

  const lerAtual = () => {
    clearInterval(relogio);
    const minha = ++sessao;
    if (!fala) { semVoz(); return; }
    fala.cancel();
    if (pos >= fila.length) { parar(); return; }

    const el = destacarVerso(fila[pos]);
    const { texto, spans } = palavras(el);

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

  // ---------- Controles ----------

  function pararMotores() {
    sessao++;
    clearInterval(relogio);
    fala?.cancel();
    cancelAnimationFrame(quadro);
    audio?.pause();
  }

  function parar() {
    pararMotores();
    tocando = false;
    fila = [];
    limparDestaque();
    barra!.hidden = true;
    delete document.body.dataset.narrando;
    atualizarBarra();
  }

  const iniciarDe = (versos: number[], inicioDoCapitulo = false) => {
    pararMotores();
    fila = versos;
    pos = 0;
    tocando = true;
    barra.hidden = false;
    document.body.dataset.narrando = '';
    if (modo === 'audio' && dados) tocarAudio(inicioDoCapitulo);
    else lerAtual();
  };

  // Carrega as marcas já na abertura da página: assim o toque em "Ouvir" começa na hora
  // (no iPhone, áudio e voz só tocam se começarem dentro do próprio toque).
  let prontas: Marcas | null | undefined;
  if (livro) carregarMarcas().then((d) => (prontas = d));

  const comecar = async (versos: number[], inicioDoCapitulo = false) => {
    if (!versos.length) return;
    dados = prontas !== undefined ? prontas : await carregarMarcas();
    modo = dados ? 'audio' : 'fala';
    iniciarDe(versos, inicioDoCapitulo);
  };

  function alternarPausa() {
    if (tocando) {
      tocando = false;
      if (modo === 'audio') { audio?.pause(); cancelAnimationFrame(quadro); }
      else {
        // pause() da voz falha em vários celulares: para e retoma do começo do versículo
        sessao++;
        clearInterval(relogio);
        fala?.cancel();
      }
      atualizarBarra();
    } else {
      tocando = true;
      atualizarBarra();
      if (modo === 'audio' && audio) audio.play().then(acompanhar).catch(() => {});
      else lerAtual();
    }
  }

  botaoOuvir.addEventListener('click', () => comecar(todos(), true));
  // Barra de seleção: "Ouvir" lê só os versículos marcados
  document.addEventListener('narrar', (e) => comecar((e as CustomEvent<number[]>).detail));

  bPausa.addEventListener('click', alternarPausa);
  bVel.addEventListener('click', () => {
    vel = VELOCIDADES[(VELOCIDADES.indexOf(vel) + 1) % VELOCIDADES.length];
    localStorage.setItem('narrar-vel', String(vel));
    bVel.textContent = `${vel}x`;
    if (modo === 'audio' && audio) audio.playbackRate = vel;
    else if (tocando) lerAtual();
  });
  bParar.addEventListener('click', parar);

  // Durante a narração, tocar em um versículo pula para ele
  lista.addEventListener('click', (e) => {
    if (!('narrando' in document.body.dataset)) return;
    const alvo = (e.target as HTMLElement).closest<HTMLLIElement>('li[data-v]');
    if (!alvo) return;
    const v = Number(alvo.dataset.v);
    const todosV = todos();
    iniciarDe(todosV.slice(todosV.indexOf(v)));
  }, true);

  addEventListener('pagehide', () => { fala?.cancel(); audio?.pause(); });
}
