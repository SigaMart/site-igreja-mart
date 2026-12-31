// Mensagens de WhatsApp que divulgam um devocional ou texto do blog (coluna "conteudo" dos envios: "blog/meu-texto").
import { executar, fmtDataHora, todos } from './db';
import { lerMarkdown, ler } from './github';
import { momentoPublicacao } from '../publicado';
import { TIPOS } from './conteudo';

/** Quanto tempo depois da publicação a mensagem sai, quando a pessoa não escolhe. */
export const FOLGA_MS = 10 * 60_000;
export const conteudoValido = (c: string) => /^(blog|devocionais)\/[a-z0-9][a-z0-9-]{0,149}$/.test(c);

export type MensagemDoTexto = { id: number; conteudo: string; status: string; agendado_para: string; total: number };
/** Mensagens de um texto ("blog/meu-texto") ou de todos os de um tipo ("blog"), da mais próxima para a mais distante. */
export const mensagensDe = (conteudo: string) => todos<MensagemDoTexto>(
  `SELECT id, conteudo, status, agendado_para, total FROM envios WHERE ${conteudo.includes('/') ? 'conteudo = ?' : "conteudo LIKE ? || '/%'"} AND status != 'cancelado' ORDER BY agendado_para`, conteudo);

export type TextoDivulgado = { tipo: string; id: string; dados: Record<string, string>; corpo: string; publicaEm: string };
export async function abrirTexto(conteudo: string): Promise<TextoDivulgado> {
  const [tipo, id] = conteudo.split('/'), arq = conteudoValido(conteudo) ? await ler(`${TIPOS[tipo].pasta}/${id}.md`) : null;
  if (!arq) throw new Error('Esse texto não existe mais.');
  const { dados, corpo } = lerMarkdown(arq.texto);
  return { tipo, id, dados, corpo, publicaEm: new Date(momentoPublicacao(new Date(dados.data))).toISOString() };
}
/** A mensagem da pessoa com a chamada e o link no fim; em branco, usa o título e o resumo. */
export const comLink = (t: TextoDivulgado, base: string, mensagem = '') => {
  const m = mensagem.trim();
  return !m ? mensagemPronta(t, base) : m.includes(`${TIPOS[t.tipo].url}${t.id}`) ? m : `${m}\n\n${finalDaMensagem(t.tipo, t.id, base)}`;
};
/** Horário sugerido (UTC): pouco depois da publicação; vazio se o texto já está no site. */
export const horarioSugerido = (t: TextoDivulgado) => Date.parse(t.publicaEm) > Date.now() ? new Date(Date.parse(t.publicaEm) + FOLGA_MS).toISOString() : '';
/** Impede mensagem com link que ainda não abre. */
export function conferirHorario(t: TextoDivulgado, quando: string) {
  if (t.dados.rascunho === 'true') throw new Error('Este texto é um rascunho. Publique ou agende o texto antes de avisar no WhatsApp.');
  if (Date.parse(quando) < Date.parse(t.publicaEm)) throw new Error(`O texto só aparece no site em ${fmtDataHora(t.publicaEm)}. Marque a mensagem para depois disso.`);
}
export const finalDaMensagem = (tipo: string, id: string, base: string) => `${TIPOS[tipo].chamada}\n${base}${TIPOS[tipo].url}${id}/?utm_source=whatsapp`;
export const mensagemPronta = (t: TextoDivulgado, base: string) =>
  [`*${t.dados.titulo}*`, t.dados.versiculo && `_${t.dados.versiculo}_`, t.dados.descricao, finalDaMensagem(t.tipo, t.id, base)].filter(Boolean).join('\n\n');

/**
 * O texto mudou de situação: cancela as mensagens que levariam a uma página que não abre e adia as que sairiam antes dele.
 * Devolve uma frase para mostrar à pessoa (vazia se nada mudou).
 */
export async function ajustarMensagens(conteudo: string, publicaEm: string | null) {
  if (!publicaEm) {
    const n = (await executar("UPDATE envios SET status = 'cancelado' WHERE conteudo = ? AND status = 'agendado'", conteudo)).meta.changes;
    return n ? ` ${n === 1 ? 'A mensagem agendada no WhatsApp foi cancelada' : `As ${n} mensagens agendadas no WhatsApp foram canceladas`}.` : '';
  }
  const novo = new Date(Date.parse(publicaEm) + FOLGA_MS).toISOString();
  const n = (await executar("UPDATE envios SET agendado_para = ? WHERE conteudo = ? AND status = 'agendado' AND agendado_para < ?", novo, conteudo, publicaEm)).meta.changes;
  return n ? ` ${n === 1 ? 'A mensagem do WhatsApp foi adiada' : `As ${n} mensagens do WhatsApp foram adiadas`} para ${fmtDataHora(novo)}, depois da publicação.` : '';
}
