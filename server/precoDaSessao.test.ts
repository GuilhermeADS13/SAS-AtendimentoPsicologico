/**
 * Calculadora grátis "Quanto cobrar por sessão" (/quanto-cobrar-por-sessao, 11/12/2026).
 * Dinheiro em centavos; o imposto é a porcentagem que ela informa (sem tabela fixa).
 */
import { describe, expect, it } from "vitest";
import { liquidoComPreco, precoMinimoDaSessao, problemasDoPreco, type DadosDoPreco } from "../shared/precoDaSessao";

const dados = (extra: Partial<DadosDoPreco> = {}): DadosDoPreco => ({
  rendaDesejadaCentavos: 500_000,
  custosMensaisCentavos: 150_000,
  impostoPct: 15,
  sessoesPorSemana: 20,
  semanasPorAno: 46,
  faltasPct: 10,
  ...extra,
});

describe("quanto cobrar por sessão", () => {
  it("divide o que precisa entrar pelas sessões que de fato são pagas", () => {
    // 20 por semana × 46 semanas ÷ 12 meses × 90% (faltas) = 69 sessões pagas por mês.
    // (5.000 + 1.500) ÷ 85% = R$ 7.647,06 por mês → R$ 110,83 por sessão → R$ 111.
    expect(precoMinimoDaSessao(dados())).toEqual({
      sessoesPagasPorMes: 69,
      faturamentoNecessarioCentavos: 764_706,
      impostoCentavos: 114_706,
      precoMinimoCentavos: 11_100,
    });
  });

  it("arredonda para cima, em reais inteiros: arredondar para baixo faltaria no fim do mês", () => {
    const r = precoMinimoDaSessao(dados({ impostoPct: 0, faltasPct: 0, semanasPorAno: 48, sessoesPorSemana: 10 }))!;
    // 10 × 48 ÷ 12 = 40 sessões; 6.500 ÷ 40 = 162,50 → 163.
    expect(r.precoMinimoCentavos).toBe(16_300);
  });

  it("com o preço sugerido, sobra pelo menos o que ela quer ganhar", () => {
    const d = dados();
    const { precoMinimoCentavos } = precoMinimoDaSessao(d)!;
    expect(liquidoComPreco(precoMinimoCentavos, d)).toBeGreaterThanOrEqual(d.rendaDesejadaCentavos);
    // Cobrando R$ 90: 90 × 69 × 85% − 1.500 = R$ 3.778,50.
    expect(liquidoComPreco(9_000, d)).toBe(377_850);
  });

  it("sem o que precisa, não calcula e diz o que falta", () => {
    expect(precoMinimoDaSessao(dados({ sessoesPorSemana: 0 }))).toBeNull();
    expect(problemasDoPreco(dados({ rendaDesejadaCentavos: 0, sessoesPorSemana: 0 }))).toEqual([
      "Diga quanto você quer ganhar por mês.",
      "Diga quantas sessões você quer atender por semana.",
    ]);
    expect(problemasDoPreco(dados({ impostoPct: 100, faltasPct: 100, semanasPorAno: 53 }))).toEqual([
      "As semanas de trabalho vão de 1 a 52.",
      "O imposto precisa ficar abaixo de 100%.",
      "As faltas precisam ficar abaixo de 100%.",
    ]);
    expect(problemasDoPreco(dados())).toEqual([]);
  });
});
