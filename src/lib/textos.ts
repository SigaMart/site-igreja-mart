// Formato dos cartões e páginas de blog e devocionais, igual para o site gerado e para a publicação na hora.
export type Capa = { src: string; srcset?: string; largura?: number; altura?: number };
export type CartaoTexto = {
  id: string; titulo: string; descricao: string; data: Date; autor: string;
  /** Tempo de leitura */
  minutos: number;
  categoria: string; capa: Capa | null; imagemAlt: string; versiculo: string;
};
export const minutosDeLeitura = (md: string) => Math.max(1, Math.round((md.match(/[\p{L}\p{N}]+/gu)?.length ?? 0) / 200));
export const dataLonga = (d: Date, comDia = false, comAno = true) =>
  d.toLocaleDateString('pt-BR', { ...(comDia && { weekday: 'long' }), day: 'numeric', month: 'long', ...(comAno && { year: 'numeric' }), timeZone: temHora(d) ? 'America/Sao_Paulo' : 'UTC' });
/** Data sem hora (ex.: 2026-11-21) chega como meia-noite UTC: nesse caso o dia já é o certo. */
const temHora = (d: Date) => d.getUTCHours() + d.getUTCMinutes() + d.getUTCSeconds() > 0;
export const diaIso = (d: Date) => (temHora(d) ? new Date(d.getTime() - 3 * 3600_000) : d).toISOString().slice(0, 10);
