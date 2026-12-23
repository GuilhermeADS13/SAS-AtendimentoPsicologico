/**
 * Vigia: a proteção que fica entre a Luma e o provedor de IA. Aqui, só o que o
 * servidor e a tela dividem; a troca em si está em server/ai/vigia.ts (nomes) e
 * server/ai/data-loss-prevention.ts (documentos e contatos).
 */
export const ROTULO_DO_DADO = {
  name: "nomes de pacientes",
  cpf: "CPF",
  cnpj: "CNPJ",
  card: "cartão",
  pix: "chave Pix",
  cep: "CEP",
  phone: "telefone",
  email: "e-mail",
  secret: "chave de acesso",
} as const;

export type DadoProtegido = keyof typeof ROTULO_DO_DADO;

const TIPOS = Object.keys(ROTULO_DO_DADO) as DadoProtegido[];

/** Linha embaixo da resposta da Luma. Null quando não havia nada a proteger. */
export function fraseDoVigia(protegidos: readonly DadoProtegido[]): string | null {
  const rotulos = TIPOS.filter((t) => protegidos.includes(t)).map((t) => ROTULO_DO_DADO[t]);
  if (!rotulos.length) return null;
  const lista = rotulos.length === 1 ? rotulos[0] : `${rotulos.slice(0, -1).join(", ")} e ${rotulos.at(-1)}`;
  return `O Vigia não enviou para a IA: ${lista}.`;
}

export type ResumoDoVigia = { perguntas: number; porTipo: Array<{ tipo: DadoProtegido; perguntas: number }> };

/**
 * Em quantas perguntas cada tipo de dado foi protegido, a partir da auditoria da
 * Luma (`protegidos: "name,cpf"`). Registro anterior ao Vigia não tem o campo e
 * não conta.
 */
export function resumirProtecoes(registros: ReadonlyArray<Record<string, unknown> | null>): ResumoDoVigia {
  const listas = registros.flatMap((r) => (typeof r?.protegidos === "string" ? [r.protegidos.split(",")] : []));
  return {
    perguntas: listas.length,
    porTipo: TIPOS.map((tipo) => ({ tipo, perguntas: listas.filter((l) => l.includes(tipo)).length })).filter((t) => t.perguntas > 0),
  };
}
