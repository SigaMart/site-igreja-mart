// Formato das ferramentas do MCP e ajudantes usados por todas.
import { z } from 'astro/zod';
import type { Acesso } from './oauth';

export type Contexto = Acesso & { url: URL; origem: string };
/** Conteúdo pronto (ex.: imagem). Qualquer outro retorno vira texto em JSON. */
export class Conteudo { constructor(public partes: ({ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string })[]) {} }

export type Ferramenta = {
  nome: string; titulo: string; descricao: string;
  /** leitura: não muda nada. escrita: cria ou altera. exclusao: apaga ou não dá para desfazer. */
  tipo: 'leitura' | 'escrita' | 'exclusao';
  /** Fala com serviços de fora (WhatsApp, GitHub, redes sociais, OpenAI). */
  externo?: boolean;
  entrada: z.ZodObject;
  /** Texto do que vai acontecer. Com ele, a ferramenta só age quando chamada com confirmar=true. */
  confirmar?: (args: any, ctx: Contexto) => string | null | Promise<string | null>;
  executar: (args: any, ctx: Contexto) => Promise<unknown>;
};

/** Só ajuda a tipar: os argumentos de `executar` e `confirmar` seguem o formato de `entrada`. */
export const ferramenta = <E extends z.ZodRawShape>(f: Omit<Ferramenta, 'entrada' | 'executar' | 'confirmar'> & {
  entrada: E;
  confirmar?: (args: z.output<z.ZodObject<E>>, ctx: Contexto) => string | null | Promise<string | null>;
  executar: (args: z.output<z.ZodObject<E>>, ctx: Contexto) => Promise<unknown>;
}): Ferramenta => ({ ...f, entrada: z.strictObject(f.entrada) as unknown as z.ZodObject });

// ---------- Campos comuns
export const id = (o: string) => z.number().int().positive().describe(`Número (id) ${o}`);
export const opcional = {
  texto: (d: string, max = 500) => z.string().max(max).optional().describe(d),
  id: (d: string) => z.number().int().positive().optional().describe(d),
  sim: (d: string) => z.boolean().optional().describe(d),
};
export const texto = (d: string, max = 500) => z.string().trim().min(1).max(max).describe(d);
export const limite = (padrao: number, max: number) => z.number().int().min(1).max(max).default(padrao).describe(`Quantos trazer (padrão ${padrao}, máximo ${max})`);
export const pular = z.number().int().min(0).default(0).describe('Quantos pular, para ver a página seguinte');
export const dataHora = (d: string) => z.string().regex(/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/, 'Use AAAA-MM-DDTHH:MM').describe(`${d}. Horário de Brasília, no formato AAAA-MM-DDTHH:MM`);
export const dia = (d: string) => z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use AAAA-MM-DD').describe(`${d} (AAAA-MM-DD)`);
export const periodo = z.union([z.literal(7), z.literal(30), z.literal(90), z.literal(365)]).default(30).describe('Dias do período');

/** Falha com uma mensagem clara quando o registro não existe. */
export function existe<T>(v: T | null | undefined, oque: string): T {
  if (v === null || v === undefined) throw new Error(`${oque}: não encontrado. Liste de novo para conferir o id.`);
  return v;
}
