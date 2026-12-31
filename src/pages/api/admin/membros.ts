// Planilha (CSV) dos membros, com os mesmos filtros da lista do painel.
import type { APIRoute } from 'astro';
import { fmtSqlite } from '../../../lib/admin/db';
import { filtrarMembros, lerLista, STATUS } from '../../../lib/admin/membros';
import { CAMPOS, NOMES_CAMPOS, fmtTelefone } from '../../../lib/membros';

export const prerender = false;

// Os textos vêm de um formulário aberto: o que começa com = + - @ viraria fórmula no Excel, então ganha um apóstrofo
const celula = (v: string | number) => {
  const s = String(v ?? '');
  return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
};

export const GET: APIRoute = async ({ url }) => {
  const membros = await filtrarMembros(url.searchParams, 100_000);
  const linhas = [
    [...NOMES_CAMPOS.map((c) => CAMPOS[c][0]), 'Interesses', 'Anotações', 'Situação', 'Aceita avisos', 'Chefe de família', 'Cargo', 'Familiares', 'Origem', 'Cadastro em'],
    ...membros.map((m) => [
      ...NOMES_CAMPOS.map((c) => (c === 'telefone' ? fmtTelefone(m[c]) : c === 'nascimento' ? m[c].split('-').reverse().join('/') : m[c])),
      lerLista(m.interesses).join(', '), m.anotacao, STATUS[m.status][0], m.aceita_avisos ? 'Sim' : 'Não', m.chefe_familia ? 'Sim' : 'Não', m.cargo, m.familia, m.origem, fmtSqlite(m.criado_em),
    ]),
  ];
  // BOM e ponto e vírgula: o Excel em português abre direto, com os acentos certos
  return new Response('\ufeff' + linhas.map((l) => l.map(celula).join(';')).join('\r\n'), {
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="membros-mart.csv"' },
  });
};
