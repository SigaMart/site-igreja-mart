// Cria e edita envios de WhatsApp a partir do formulário (componente Compositor).
// Horários: o formulário fala em horário de Brasília; o banco guarda ISO em UTC (brParaUtc / utcParaBr).
import { banco, brParaUtc, normalizarTelefone, todos, um, executar } from './db';
import { contatosPorEtiquetas } from './contatos';
import { guardarMidia, apagarMidia } from './midia';
import { tipoDaMidia } from './whatsapp';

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
};

/** Só dá para editar o que ainda não começou a sair. */
export const podeEditar = (e: Pick<EnvioSalvo, 'status' | 'enviados' | 'erros'>) => e.status === 'agendado' && !e.enviados && !e.erros;

/** Lê os destinatários do formulário (escolhidos na busca, envio em massa e números digitados). */
async function lerDestinos(f: FormData) {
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

  const atual = opcoes.id ? await um<EnvioSalvo>('SELECT * FROM envios WHERE id = ?', opcoes.id) : null;
  if (opcoes.id && !atual) throw new Error('Agendamento não encontrado.');
  if (atual && !podeEditar(atual)) throw new Error('Este envio já começou a sair e não pode mais ser editado.');

  const destinos = await lerDestinos(f);
  if (!destinos.size) throw new Error('Escolha pelo menos um destinatário.');

  // Horário: sempre em Brasília no formulário
  let quando = new Date().toISOString();
  if (t('quando') === 'agendar') {
    const local = t('data') ? `${t('data')}T${t('hora') || '09:00'}` : t('agendado_para');
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(local)) throw new Error('Informe a data e a hora do envio.');
    quando = brParaUtc(local);
    if (Date.parse(quando) < Date.now() - 5 * 60_000) throw new Error('Esse horário já passou. Escolha um horário futuro ou marque "Agora".');
  }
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
    const r = await db.prepare(
      `INSERT INTO envios (titulo, canal_id, corpo, midia_chave, midia_tipo, midia_nome, midia_mime, agendado_para, intervalo, evento_id, total)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    ).bind(titulo, canalId, corpo, midia?.chave ?? null, midia?.tipo ?? null, midia?.nome ?? null, midia?.mime ?? null,
      quando, intervalo, opcoes.eventoId ?? null, destinos.size).run();
    envioId = Number(r.meta.last_row_id);
    await inserirDestinos(envioId, destinos);
  }
  if (trocar) await apagarMidia(atual!.midia_chave);
  return { id: envioId, total: destinos.size, quando };
}

async function inserirDestinos(envioId: number, destinos: Map<string, string>) {
  const db = await banco();
  const linhas = [...destinos].map(([d, nome]) => db.prepare('INSERT INTO envio_destinos (envio_id, destino, nome) VALUES (?,?,?)').bind(envioId, d, nome));
  for (let i = 0; i < linhas.length; i += 50) await db.batch(linhas.slice(i, i + 50));
}

/** Compatível com o uso antigo (lembretes do calendário). */
export const criarEnvio = (f: FormData, eventoId: number | null = null) => salvarEnvio(f, { eventoId });
