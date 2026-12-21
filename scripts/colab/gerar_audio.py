"""Gera a Bíblia narrada (voz Kokoro pm_alex) com o tempo de cada palavra.

Para cada capítulo grava em <saida>/<livro>/<capitulo>.mp3 e <capitulo>.json:
  {"v": [[inicio, fim, [inicio_de_cada_palavra, ...]], ...], "d": duracao}
Tempos em segundos. As palavras são as do texto do site separadas por espaço,
na mesma ordem em que aparecem na página (o player marca cada uma em negrito).

Uso: python gerar_audio.py <saida> [livro ...]
     (sem livros = Bíblia inteira; capítulos já gerados são pulados)
"""
import json, os, re, subprocess, sys, time, urllib.request
import numpy as np

VOZ = 'pm_alex'
VELOCIDADE = 0.9
PAUSA_VERSO = 0.5   # segundos de silêncio entre versículos
PAUSA_TITULO = 0.8  # depois do "Gênesis, capítulo 1"
SR = 24000
UNIDADE = 600 / SR  # cada unidade de duração do Kokoro = 600 amostras
MAX_TRECHO = 280    # caracteres por trecho (o Kokoro corta acima de ~510 fonemas)
ESTIMADOS = [0, 0]  # [trechos com tempo estimado, total de trechos]


def baixar_biblia():
    req = urllib.request.Request('https://igrejamart.com.br/dados/biblia.json',
                                 headers={'User-Agent': 'Mozilla/5.0 (Igreja MART narrador)'})
    return json.load(urllib.request.urlopen(req))


def limpar(t):
    # colchetes marcam palavras acrescentadas pelo tradutor: lidas normalmente
    return t.replace('[', '').replace(']', '')


def trechos(palavras):
    """Divide a lista de palavras em trechos curtos, cortando de preferência na pontuação."""
    out, atual = [], []
    for p in palavras:
        atual.append(p)
        tam = sum(len(x) + 1 for x in atual)
        if tam >= MAX_TRECHO and re.search(r'[.;:!?,]$', p) or tam >= MAX_TRECHO + 120:
            out.append(atual)
            atual = []
    if atual:
        out.append(atual)
    return out


def falar(pipe, palavras):
    """Gera o áudio de uma lista de palavras e devolve (audio, inicios_das_palavras)."""
    texto = ' '.join(limpar(p) for p in palavras)
    audios, inicios, t0 = [], [], 0.0
    feitas = 0
    for r in pipe(texto, voice=VOZ, speed=VELOCIDADE, split_pattern=None):
        audio = r.audio.numpy() if hasattr(r.audio, 'numpy') else np.asarray(r.audio)
        dur = len(audio) / SR
        grafemas = r.graphemes.split()
        fon = r.phonemes
        pd = r.pred_dur.tolist() if r.pred_dur is not None else None
        palavras_fon = fon.split(' ')
        ESTIMADOS[1] += 1
        if pd is not None and len(palavras_fon) == len(grafemas) and len(pd) == len(fon) + 2:
            # tempo de cada caractere fonético: soma das durações anteriores (pd[0] = início)
            acum = np.cumsum([0] + pd) * UNIDADE
            k = 0
            for pf in palavras_fon:
                inicios.append(t0 + acum[k + 1])  # pula o marcador de início
                k += len(pf) + 1
        else:
            # plano B: distribui pelo tamanho das palavras
            ESTIMADOS[0] += 1
            tam = [len(g) + 1 for g in grafemas]
            tot = sum(tam) or 1
            acc = 0
            for x in tam:
                inicios.append(t0 + dur * acc / tot)
                acc += x
        feitas += len(grafemas)
        audios.append(audio)
        t0 += dur
    # garante uma marca por palavra da página
    while len(inicios) < len(palavras):
        inicios.append(t0)
    return (np.concatenate(audios) if audios else np.zeros(0, np.float32)), inicios[:len(palavras)]


def gerar_capitulo(pipe, livro, cap, versos, pasta):
    mp3 = os.path.join(pasta, f'{cap}.mp3')
    js = os.path.join(pasta, f'{cap}.json')
    if os.path.exists(mp3) and os.path.exists(js):
        return False
    partes, marcas, t = [], [], 0.0

    # título falado: "Gênesis, capítulo 1."
    titulo, _ = falar(pipe, f'{livro["nome"]}, capítulo {cap}.'.split())
    partes += [titulo, np.zeros(int(SR * PAUSA_TITULO), np.float32)]
    t += len(titulo) / SR + PAUSA_TITULO

    for v in versos:
        palavras = v.split()
        inicio = t
        tempos = []
        for tr in trechos(palavras):
            a, ini = falar(pipe, tr)
            tempos += [t + x for x in ini]
            partes.append(a)
            t += len(a) / SR
        marcas.append([round(inicio, 2), round(t, 2), [round(x, 2) for x in tempos]])
        partes.append(np.zeros(int(SR * PAUSA_VERSO), np.float32))
        t += PAUSA_VERSO

    som = np.concatenate(partes)
    pcm = (np.clip(som, -1, 1) * 32767).astype('<i2').tobytes()
    os.makedirs(pasta, exist_ok=True)
    # MP3 mono 48 kbps: ótimo para voz e leve para celular
    subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-f', 's16le', '-ar', str(SR), '-ac', '1', '-i', 'pipe:0',
                    '-codec:a', 'libmp3lame', '-b:a', '48k', mp3 + '.tmp.mp3'], input=pcm, check=True)
    os.replace(mp3 + '.tmp.mp3', mp3)
    with open(js, 'w', encoding='utf-8') as f:
        json.dump({'v': marcas, 'd': round(t, 2)}, f, separators=(',', ':'))
    return True


def main():
    saida = sys.argv[1]
    so = set(sys.argv[2:])
    from kokoro import KPipeline
    pipe = KPipeline(lang_code='p', repo_id='hexgrad/Kokoro-82M')
    biblia = baixar_biblia()
    total = sum(len(l['capitulos']) for l in biblia if not so or l['slug'] in so)
    feitos, inicio = 0, time.time()
    for livro in biblia:
        if so and livro['slug'] not in so:
            continue
        for i, versos in enumerate(livro['capitulos']):
            novo = gerar_capitulo(pipe, livro, i + 1, versos, os.path.join(saida, livro['slug']))
            feitos += 1
            if novo:
                passou = time.time() - inicio
                print(f'{feitos}/{total} {livro["nome"]} {i + 1}  ({passou / 60:.0f} min)', flush=True)
    print(f'Concluído. Trechos com tempo estimado (sem marca exata): {ESTIMADOS[0]} de {ESTIMADOS[1]}.')


if __name__ == '__main__':
    main()
