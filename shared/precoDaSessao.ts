/**
 * Conta da calculadora grátis "Quanto cobrar por sessão" (/quanto-cobrar-por-sessao).
 *
 * Dinheiro em centavos (shared/dinheiro). O imposto é a porcentagem que ela informa:
 * não há tabela fixa aqui, porque depende de como ela trabalha (autônoma, CNPJ) e do
 * quanto fatura — quem fecha esse número é o contador dela.
 */

export type DadosDoPreco = {
  /** O que ela quer que sobre por mês, já sem imposto e custos. */
  rendaDesejadaCentavos: number;
  custosMensaisCentavos: number;
  /** % do que entra que vai para imposto. */
  impostoPct: number;
  sessoesPorSemana: number;
  /** Semanas de trabalho no ano (52 menos férias, feriados e recesso). */
  semanasPorAno: number;
  /** % das sessões marcadas que não são pagas (faltas e desmarcações). */
  faltasPct: number;
};

export type PrecoDaSessao = {
  sessoesPagasPorMes: number;
  faturamentoNecessarioCentavos: number;
  impostoCentavos: number;
  precoMinimoCentavos: number;
};

const porcentagemValida = (n: number) => Number.isFinite(n) && n >= 0 && n < 100;

/** O que falta ou está fora do lugar, na ordem em que os campos aparecem na tela. */
export function problemasDoPreco(d: DadosDoPreco): string[] {
  const problemas: string[] = [];
  if (!(d.rendaDesejadaCentavos > 0)) problemas.push("Diga quanto você quer ganhar por mês.");
  if (!(d.sessoesPorSemana > 0)) problemas.push("Diga quantas sessões você quer atender por semana.");
  if (!(d.semanasPorAno >= 1 && d.semanasPorAno <= 52)) problemas.push("As semanas de trabalho vão de 1 a 52.");
  if (!porcentagemValida(d.impostoPct)) problemas.push("O imposto precisa ficar abaixo de 100%.");
  if (!porcentagemValida(d.faltasPct)) problemas.push("As faltas precisam ficar abaixo de 100%.");
  return problemas;
}

/** Sessões que de fato entram no caixa num mês médio. */
function sessoesPagasPorMes(d: DadosDoPreco): number {
  return (d.sessoesPorSemana * d.semanasPorAno * (100 - d.faltasPct)) / 1200;
}

/**
 * Menor preço por sessão que cobre renda, custos e imposto. Arredonda para CIMA, em
 * reais inteiros: arredondar para baixo deixaria faltar no fim do mês. null se os
 * dados não fecham (ver problemasDoPreco).
 */
export function precoMinimoDaSessao(d: DadosDoPreco): PrecoDaSessao | null {
  if (problemasDoPreco(d).length) return null;
  const sessoes = sessoesPagasPorMes(d);
  const precisaSobrar = d.rendaDesejadaCentavos + d.custosMensaisCentavos;
  const faturamento = Math.round((precisaSobrar * 100) / (100 - d.impostoPct));
  // O -1e-9 evita que um 110,0000000001 de ponto flutuante vire R$ 111.
  const precoEmReais = Math.ceil(faturamento / sessoes / 100 - 1e-9);
  return {
    sessoesPagasPorMes: sessoes,
    faturamentoNecessarioCentavos: faturamento,
    impostoCentavos: faturamento - precisaSobrar,
    precoMinimoCentavos: precoEmReais * 100,
  };
}

/** Quanto sobra por mês para ela, cobrando `precoCentavos` por sessão. */
export function liquidoComPreco(precoCentavos: number, d: DadosDoPreco): number {
  const entra = precoCentavos * sessoesPagasPorMes(d);
  return Math.round((entra * (100 - d.impostoPct)) / 100 - d.custosMensaisCentavos);
}
