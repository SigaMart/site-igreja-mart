// Cria e edita envios de WhatsApp a partir do formulário (componente Compositor).
// Horários: o formulário fala em horário de Brasília; o banco guarda ISO em UTC (brParaUtc / utcParaBr).
import { banco, brParaUtc, normalizarTelefone, todos, um, executar } from './db';
import { contatosPorEtiquetas } from './contatos';
import { guardarMidia, apagarMidia } from './midia';
import { tipoDaMidia } from './whatsapp';
import { abrirTexto, conferirHorario, conteudoValido } from './divulgacao';

export const STATUS_ENVIO: Record<string, [string, string]> = {
  agendado: ['Agendado', 'bg-blue-50 text-blue-700'],
  editando: ['Em edição', 'bg-blue-50 text-blue-700'],
  enviando: ['Enviando', 'bg-amber-50 text-amber-700'],
  enviado: ['Enviado', 'bg-green-50 text-green-700'],
  erro: ['Erro', 'bg-red-50 text-red-700'],
  cancelado: ['Cancelado', 'bg-tinta/5 text-tinta-suave'],
};
/** Cor de cada situação no calendário de envios. */
export const COR_ENVIO: Record<string, string> = {
  agendado: '#2563eb', editando: '#2563eb', enviando: '#d97706', enviado: '#16a34a', erro: '#dc2626', cancelado: '#9ca3af',
};

export type EnvioSalvo = {
  id: number; titulo: string; canal_id: number; corpo: string | null; midia_chave: string | null; midia_tipo: string | null;
  midia_nome: string | null; midia_mime: string | null; agendado_para: string; intervalo: number; status: string;
  evento_id: number | null; total: number; enviados: number; erros: number;
  /** Texto que a mensagem divulga: "blog/meu-texto" */
  conteudo: string | null;
};

/** Só dá para editar o que ainda não começou a sair. */
export const podeEditar = (e: Pick<EnvioSalvo, 'status' | 'enviados' | 'erros'>) => e.status === 'agendado' && !e.enviados && !e.erros;

/** Lê os destinatários do formulário (escolhidos na busca, envio em massa e números digitados). */
export async function lerDestinos(f: FormData) {
  const destinos = new Map<string, string>();
  // "destinos" (busca única) e "grupos" (nome antigo): "id|nome", id = JID do grupo ou telefone
  for (const g of [...f.getAll('destinos'), ...f.getAll('grupos')]) {
    const [bruto, ...nome] = String(g).split('|');
    const id = bruto.includes('@') ? bruto : normalizarTelefone(bruto);
    if (id) destinos.set(id, nome.join('|') || id);
  }
  const modo = String(f.get('contatos_modo') ?? ''); // '', 'todos', 'etiquetas'
  if (modo) {
    const etiquetas = modo === 'todos' ? [] : f.getAll('etiquetas').map(String);
    if (modo === 'todos' || etiquetas.length) for (const c of await contatosPorEtiquetas(etiquetas)) destinos.set(normalizarTelefone(c.telefone), c.nome);
  }
  const ids = f.getAll('contatos').map(Number).filter(Boolean);
  if (ids.length) {
    const escolhidos = await todos<{ nome: string; telefone: string }>(
      `SELECT nome, telefone FROM contatos WHERE id IN (${ids.map(() => '?').join(',')}) AND telefone != ''`, ...ids);
    for (const c of escolhidos) destinos.set(normalizarTelefone(c.telefone), c.nome);
  }
  for (const n of f.getAll('numeros').join(',').split(/[\n,;]/)) {
    const tel = normalizarTelefone(n);
    if (tel.length >= 12) destinos.set(tel, destinos.get(tel) ?? tel);
  }
  return destinos;
}

/** Cria um envio (id vazio) ou edita um agendado que ainda não começou. */
export async function salvarEnvio(f: FormData, opcoes: { eventoId?: number | null; id?: number } = {}) {
  const t = (k: string) => String(f.get(k) ?? '').trim();
  const canalId = Number(t('canal_id'));
  if (!canalId) throw new Error('Escolha o número que vai enviar.');
  const corpo = t('corpo');

  // Mesmo formulário enviado de novo (clique duplo, voltar e reenviar): devolve o envio que já foi criado
  const token = t('token').slice(0, 64) || null;
  if (token && !opcoes.id) {
    const ja = await um<{ id: number; total: number; agendado_para: string }>('SELECT id, total, agendado_para FROM envios WHERE token = ?', token);
    if (ja) return { id: ja.id, total: ja.total, quando: ja.agendado_para, repetido: true };
  }

  const atual = opcoes.id ? await um<EnvioSalvo>('SELECT * FROM envios WHERE id = ?', opcoes.id) : null;
  if (opcoes.id && !atual) throw new Error('Agendamento não encontrado.');
  if (atual && !podeEditar(atual)) throw new Error('Este envio já começou a sair e não pode mais ser editado.');

  const destinos = await lerDestinos(f);
  if (!destinos.size) throw new Error('Escolha pelo menos um destinatário.');

  // Horário: sempre em Brasília no formulário.
  // "Agora" sai daqui a 1 minuto: dá tempo de desfazer se algo estiver errado.
  let quando = new Date(Date.now() + ESPERA_AGORA_MS).toISOString();
  if (t('quando') === 'agendar') {
    const local = t('data') ? `${t('data')}T${t('hora') || '09:00'}` : t('agendado_para');
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(local)) throw new Error('Informe a data e a hora do envio.');
    quando = brParaUtc(local);
    if (Date.parse(quando) < Date.now() - 5 * 60_000) throw new Error('Esse horário já passou. Escolha um horário futuro ou marque "Agora".');
  }
  const conteudo = atual ? atual.conteudo : conteudoValido(t('conteudo')) ? t('conteudo') : null;
  if (conteudo) conferirHorario(await abrirTexto(conteudo), quando);
  const intervalo = Math.min(120, Math.max(3, Number(t('intervalo')) || 8));

  // Mídia: arquivo novo substitui; "remover" apaga a atual
  const arquivo = f.get('midia');
  const temArquivo = arquivo instanceof File && arquivo.size > 0;
  const trocar = !!atual?.midia_chave && (temArquivo || !!f.get('remover_midia'));
  if (!corpo && !temArquivo && (!atual?.midia_chave || trocar)) throw new Error('Escreva a mensagem ou anexe uma mídia.');
  let midia = atual?.midia_chave
    ? { chave: atual.midia_chave, nome: atual.midia_nome ?? 'arquivo', mime: atual.midia_mime ?? 'application/octet-stream', tipo: atual.midia_tipo }
    : null;
  if (temArquivo) { const nova = await guardarMidia(arquivo); midia = { ...nova, tipo: tipoDaMidia(nova.mime) }; }
  else if (trocar) midia = null;

  const titulo = t('titulo') || atual?.titulo || corpo.slice(0, 60) || midia?.nome || 'Envio';
  const db = await banco();
  let envioId: number;
  if (atual) {
    // Tira da fila enquanto troca os destinatários (a fila só pega 'agendado' e 'enviando')
    const r = await executar("UPDATE envios SET status = 'editando' WHERE id = ? AND status = 'agendado' AND enviados = 0 AND erros = 0", atual.id);
    if (!r.meta.changes) throw new Error('Este envio começou a sair agora há pouco e não pode mais ser editado.');
    envioId = atual.id;
    try {
      await executar('DELETE FROM envio_destinos WHERE envio_id = ?', envioId);
      await inserirDestinos(envioId, destinos);
    } finally {
      await executar(
        `UPDATE envios SET titulo=?, canal_id=?, corpo=?, midia_chave=?, midia_tipo=?, midia_nome=?, midia_mime=?, agendado_para=?, intervalo=?, total=?, status='agendado' WHERE id=?`,
        titulo, canalId, corpo, midia?.chave ?? null, midia?.tipo ?? null, midia?.nome ?? null, midia?.mime ?? null, quando, intervalo, destinos.size, envioId);
    }
  } else {
    let r: D1Result;
    try {
      r = await db.prepare(
        `INSERT INTO envios (titulo, canal_id, corpo, midia_chave, midia_tipo, midia_nome, midia_mime, agendado_para, intervalo, evento_id, total, token, conteudo)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).bind(titulo, canalId, corpo, midia?.chave ?? null, midia?.tipo ?? null, midia?.nome ?? null, midia?.mime ?? null,
        quando, intervalo, opcoes.eventoId ?? null, destinos.size, token, conteudo).run();
    } catch (e) {
      // Dois envios do mesmo formulário ao mesmo tempo: o índice único do token barra o segundo
      const ja = token ? await um<{ id: number; total: number; agendado_para: string }>('SELECT id, total, agendado_para FROM envios WHERE token = ?', token) : null;
      if (!ja) throw e;
      if (temArquivo && midia) await apagarMidia(midia.chave);
      return { id: ja.id, total: ja.total, quando: ja.agendado_para, repetido: true };
    }
    envioId = Number(r.meta.last_row_id);
    await inserirDestinos(envioId, destinos);
  }
  if (trocar) await apagarMidia(atual!.midia_chave);
  return { id: envioId, total: destinos.size, quando, repetido: false };
}

/** Quanto "Enviar agora" espera antes de sair (tempo para desfazer). */
export const ESPERA_AGORA_MS = 60_000;

export type Parecido = { id: number; titulo: string; status: string; agendado_para: string; comuns: number };
/**
 * Envios parecidos com um que está sendo criado: mesmo número, mesmo texto (ou mesmo anexo) e pelo menos
 * um destinatário em comum, marcados até 24 horas antes ou depois. Serve para avisar antes de duplicar.
 */
export async function parecidos(o: { canalId: number; corpo: string; midiaNome?: string | null; destinos: string[]; quando: string; ignorar?: number }) {
  const corpo = o.corpo.trim();
  if (!corpo && !o.midiaNome) return [];
  const candidatos = await todos<Omit<Parecido, 'comuns'>>(
    `SELECT id, titulo, status, agendado_para FROM envios
     WHERE canal_id = ? AND id != ? AND status IN ('agendado','editando','enviando','enviado')
       AND (CASE WHEN ? != '' THEN TRIM(COALESCE(corpo, '')) = ? ELSE midia_nome = ? END)
       AND ABS(julianday(agendado_para) - julianday(?)) <= 1
     ORDER BY agendado_para DESC LIMIT 20`,
    o.canalId, o.ignorar ?? 0, corpo, corpo, o.midiaNome ?? '', o.quando);
  const meus = new Set(o.destinos);
  const achados: Parecido[] = [];
  for (const c of candidatos) {
    const ds = await todos<{ destino: string }>('SELECT destino FROM envio_destinos WHERE envio_id = ?', c.id);
    const comuns = ds.filter((d) => meus.has(d.destino)).length;
    if (comuns) achados.push({ ...c, comuns });
  }
  return achados;
}

async function inserirDestinos(envioId: number, destinos: Map<string, string>) {
  const db = await banco();
  const linhas = [...destinos].map(([d, nome]) => db.prepare('INSERT INTO envio_destinos (envio_id, destino, nome) VALUES (?,?,?)').bind(envioId, d, nome));
  for (let i = 0; i < linhas.length; i += 50) await db.batch(linhas.slice(i, i + 50));
}

/** Compatível com o uso antigo (lembretes do calendário). */
export const criarEnvio = (f: FormData, eventoId: number | null = null) => salvarEnvio(f, { eventoId });

// ---------- Ações sobre um envio (usadas pela tela do WhatsApp e pelo MCP)
/** Para o que ainda não saiu. Devolve false se já não dava mais para cancelar. */
export const cancelarEnvio = async (id: number) =>
  (await executar("UPDATE envios SET status = 'cancelado' WHERE id = ? AND status IN ('agendado','enviando')", id)).meta.changes > 0;

export async function reenviarErros(id: number) {
  await executar("UPDATE envio_destinos SET status = 'pendente', erro = NULL WHERE envio_id = ? AND status = 'erro'", id);
  await executar("UPDATE envios SET status = 'agendado', erros = 0, agendado_para = ? WHERE id = ?", new Date().toISOString(), id);
}

/** Apaga o envio e a mídia. Devolve false se ele está saindo neste momento (ou não existe). */
export async function excluirEnvio(id: number) {
  const e = await um<{ status: string; midia_chave: string | null }>('SELECT status, midia_chave FROM envios WHERE id = ?', id);
  if (!e || e.status === 'enviando') return false;
  await apagarMidia(e.midia_chave);
  await executar('DELETE FROM envio_destinos WHERE envio_id = ?', id);
  await executar('DELETE FROM envios WHERE id = ?', id);
  return true;
}
