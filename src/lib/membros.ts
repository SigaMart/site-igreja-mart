// Cadastro de membros: campos, opções e comparação de nomes.
// Sem acesso ao banco: é usado pela página pública (/cadastro/), pela API e pelo painel.

/** Mude sempre que o texto dos termos mudar: fica gravado em cada cadastro qual versão a pessoa aceitou. */
export const TERMOS_VERSAO = '2026-12-31';

/** Relação com a igreja: valor gravado -> como a pessoa lê no formulário. */
export const RELACOES = {
  Membro: 'Sou membro',
  Congrega: 'Congrego, mas ainda não sou membro',
  Visitante: 'Estou visitando',
  'Não frequenta': 'Ainda não frequento',
} as const;

export const OPCOES = {
  sexo: ['Masculino', 'Feminino'],
  estado_civil: ['Solteiro(a)', 'Casado(a)', 'União estável', 'Divorciado(a)', 'Viúvo(a)'],
  relacao: Object.keys(RELACOES),
  como_conheceu: ['Convite de alguém', 'Família', 'Instagram ou Facebook', 'Google ou site', 'Passei em frente', 'Evento da igreja', 'Outro'],
  aceitou_jesus: ['Sim', 'Ainda não'],
  batizado: ['Sim', 'Não'],
  quer_batizar: ['Sim', 'Quero saber mais', 'Agora não'],
} as const satisfies Record<string, readonly string[]>;

/** Cargos na igreja. Só a administração define (não aparece no formulário público); também aceita um cargo escrito à mão. */
export const CARGOS = ['Pastor(a)', 'Presbítero(a)', 'Evangelista', 'Missionário(a)', 'Diácono / Diaconisa', 'Obreiro(a)', 'Líder de ministério', 'Professor(a)', 'Tesoureiro(a)', 'Secretário(a)'];
export const CARGO_MAX = 60;

/** Campos do cadastro (coluna do banco -> rótulo e tamanho máximo). */
export const CAMPOS = {
  nome: ['Nome', 60],
  sobrenome: ['Sobrenome', 80],
  telefone: ['Celular / WhatsApp', 20],
  email: ['E-mail', 120],
  nascimento: ['Nascimento', 10],
  sexo: ['Sexo', 20],
  estado_civil: ['Estado civil', 20],
  profissao: ['Profissão', 80],
  endereco: ['Endereço', 160],
  bairro: ['Bairro', 80],
  cidade: ['Cidade', 80],
  cep: ['CEP', 9],
  relacao: ['Relação com a igreja', 20],
  desde: ['Na MART desde', 20],
  como_conheceu: ['Como conheceu a MART', 40],
  igreja_anterior: ['Igreja anterior', 100],
  aceitou_jesus: ['Aceitou a Jesus', 20],
  batizado: ['Batizado(a) nas águas', 20],
  quer_batizar: ['Deseja se batizar', 20],
  observacao: ['Recado', 1000],
} as const;
export type Campo = keyof typeof CAMPOS;
export const NOMES_CAMPOS = Object.keys(CAMPOS) as Campo[];
export type Dados = Record<Campo, string> & { interesses: string[] };

/** Sugestões de participação; a pessoa também pode escrever as próprias. */
export const INTERESSES = {
  'Quero servir': ['Louvor', 'MART Kids', 'Intercessão', 'Recepção', 'Som e mídia', 'Cozinha', 'Limpeza e organização', 'Ação social', 'Evangelismo', 'Visitas', 'Dar aulas'],
  'Quero participar e aprender': ['Estudo bíblico', 'Discipulado', 'Jovens', 'Encontro de homens', 'Encontro de mulheres', 'Cada Homem um Guerreiro', 'Casa de Ester', 'Coroa da Vida', 'Aulas de música'],
} as const;

/**
 * Parentesco -> o inverso ("Pedro é filho de João" = "João é pai ou mãe de Pedro").
 * "Pai ou mãe" e "Avô ou avó" não são opções: ficam gravados e viram "Pai", "Mãe"... conforme o sexo da pessoa (ver nomeParentesco).
 */
export const PARENTESCOS: Record<string, string> = {
  'Cônjuge': 'Cônjuge',
  'Filho(a)': 'Pai ou mãe',
  Pai: 'Filho(a)',
  'Mãe': 'Filho(a)',
  'Irmão(ã)': 'Irmão(ã)',
  'Neto(a)': 'Avô ou avó',
  'Avô': 'Neto(a)',
  'Avó': 'Neto(a)',
  'Outro parente': 'Outro parente',
  'Amigo(a)': 'Amigo(a)',
};
const POR_SEXO: Record<string, [string, string]> = { 'Pai ou mãe': ['Pai', 'Mãe'], 'Avô ou avó': ['Avô', 'Avó'] };
export const nomeParentesco = (parentesco: string, sexo: string) =>
  POR_SEXO[parentesco]?.[sexo === 'Masculino' ? 0 : sexo === 'Feminino' ? 1 : 2] ?? parentesco;

/** Foto de perfil recebida ("data:image/jpeg;base64,...") -> só o base64. Lança Error se não for um JPG de tamanho razoável. */
export function lerFoto(v: unknown) {
  const b = String(v).match(/^data:image\/jpeg;base64,(\/9j\/[A-Za-z0-9+/]+={0,2})$/)?.[1];
  if (!b || b.length % 4 || b.length > 400_000) throw new Error('Não conseguimos usar essa foto. Escolha outra ou continue sem foto.');
  return b;
}

export const MAX_FAMILIARES = 10;
export const MAX_INTERESSES = 25;

// ---------- Limpeza
export const limpar = (v: unknown, max: number) =>
  String(v ?? '').replace(/[\u0000-\u0009\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e]/g, ' ').replace(/ {2,}/g, ' ').trim().slice(0, max);

/** "31/12/1990" ou "1990-12-31" -> "1990-12-31" ('' se não for uma data de nascimento possível). */
export function lerNascimento(s: string) {
  const br = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  const iso = br ? `${br[3]}-${br[2]}-${br[1]}` : s;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso) return '';
  return iso >= '1900-01-01' && d.getTime() <= Date.now() ? iso : '';
}

export function idade(nascimento: string) {
  if (!nascimento) return null;
  const [a, m, d] = nascimento.split('-').map(Number), h = new Date();
  return h.getFullYear() - a - (h.getMonth() + 1 < m || (h.getMonth() + 1 === m && h.getDate() < d) ? 1 : 0);
}

/** Telefone já normalizado (com DDI): celular ou fixo brasileiro; de outros países só quando digitado com "+". */
export function telefoneValido(normalizado: string, digitado: string) {
  if (/(\d)\1{7}/.test(normalizado)) return false;
  if (normalizado.startsWith('55')) return /^55[1-9]{2}(9\d{8}|[2-5]\d{7})$/.test(normalizado);
  return digitado.trim().startsWith('+') && /^\d{9,15}$/.test(normalizado);
}
export const fmtTelefone = (t: string) => t?.replace(/^55(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3') ?? '';

// ---------- Comparação de nomes (cadastros duplicados)
const LIGACAO = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);
const GERACAO = new Set(['filho', 'junior', 'jr', 'neto', 'sobrinho', 'segundo']);

export const partesNome = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z\s]/g, '').split(/\s+/).filter((p) => p && !LIGACAO.has(p));

/** Diferença de no máximo uma letra (trocada, a mais ou a menos). */
function quaseIgual(a: string, b: string) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1 || Math.min(a.length, b.length) < 4) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  let fa = a.length, fb = b.length;
  while (fa > i && fb > i && a[fa - 1] === b[fb - 1]) { fa--; fb--; }
  return fa - i <= 1 && fb - i <= 1;
}

/**
 * Compara nomes completos.
 * 'mesmo': mesmo primeiro nome e um contém os sobrenomes do outro ("Rafael Barros" e "Rafael Ananias Barreto Barros").
 * 'parecido': pode ser erro de digitação, ou pai e filho ("João Silva" e "João Silva Filho").
 */
export function compararNomes(a: string, b: string): 'mesmo' | 'parecido' | '' {
  const pa = partesNome(a), pb = partesNome(b);
  if (pa.length < 2 || pb.length < 2) return '';
  const [menor, maior] = pa.length <= pb.length ? [pa, pb] : [pb, pa];
  if (pa[0] === pb[0] && menor.every((p) => maior.includes(p))) {
    const ger = (p: string[]) => p.filter((x) => GERACAO.has(x)).join();
    return ger(pa) === ger(pb) ? 'mesmo' : 'parecido';
  }
  return quaseIgual(pa[0], pb[0]) && quaseIgual(pa.at(-1)!, pb.at(-1)!) ? 'parecido' : '';
}
