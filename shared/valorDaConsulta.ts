import { centavosParaInput, formatarBRL } from "./dinheiro";

/**
 * Valor de uma consulta nova e o texto de ajuda do campo (QA de 09/12/2026): o
 * campo vinha vazio com "150,00" em cinza e a ajuda dizia que o valor já tinha
 * vindo do perfil, então dava para agendar sem valor achando que R$ 150 valia.
 */

/** O que o campo "Valor" de uma consulta NOVA começa mostrando: o preço padrão, ou vazio. */
export function valorInicialDaConsulta(precoPadraoCentavos: number | null | undefined): string {
  return precoPadraoCentavos && precoPadraoCentavos > 0 ? centavosParaInput(precoPadraoCentavos) : "";
}

export function ajudaDoValorDaConsulta(opcoes: { editando: boolean; precoPadraoCentavos: number | null | undefined }): string {
  if (opcoes.editando) return "Deixe vazio se não quiser registrar valor.";
  if (opcoes.precoPadraoCentavos && opcoes.precoPadraoCentavos > 0) {
    return `Já veio o preço padrão do seu perfil (${formatarBRL(opcoes.precoPadraoCentavos)}). Pode mudar só nesta consulta.`;
  }
  return "Você ainda não tem preço padrão no Perfil: se deixar vazio, a consulta fica sem valor.";
}
