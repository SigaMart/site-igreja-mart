// Endereço pelo CEP (ViaCEP e, se falhar, BrasilAPI). Usado no cadastro público e na ficha do painel.
export type Endereco = { rua: string; bairro: string; cidade: string };

export const fmtCep = (digitos: string) => digitos.slice(0, 8).replace(/^(\d{5})(\d)/, '$1-$2');

const consultar = async (url: string) => {
  const r = await fetch(url, { referrerPolicy: 'no-referrer', credentials: 'omit', signal: AbortSignal.timeout(6000) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error();
  return r.json();
};

/** null = o CEP não existe. Lança erro quando nenhum dos dois serviços responde. */
export async function enderecoDoCep(cep: string): Promise<Endereco | null> {
  try {
    const d = await consultar(`https://viacep.com.br/ws/${cep}/json/`);
    return !d || d.erro ? null : { rua: d.logradouro ?? '', bairro: d.bairro ?? '', cidade: d.localidade ?? '' };
  } catch {
    const d = await consultar(`https://brasilapi.com.br/api/cep/v1/${cep}`);
    return d && { rua: d.street ?? '', bairro: d.neighborhood ?? '', cidade: d.city ?? '' };
  }
}
