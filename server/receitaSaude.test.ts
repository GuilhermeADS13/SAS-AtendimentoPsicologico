/**
 * Arquivo de recibos do Receita Saúde para o Carnê-Leão (shared/receitaSaude.ts).
 * O formato é o do exemplo do manual do Receita Saúde v2.1, pergunta 24.
 */
import { describe, expect, it } from "vitest";
import {
  arquivoDoCarneLeao,
  consultasPagasNoMes,
  dataDoCampo,
  dataDoPagamento,
  linhaDoCarneLeao,
  mesDoArquivoDeRecibos,
  mesEmBrasilia,
  mesFuturo,
  nomeDoArquivo,
  problemasDoLote,
  recibosDigitados,
  valorDoCarneLeao,
  type LinhaDigitada,
  type ReciboDoLote,
} from "../shared/receitaSaude";

const CPF_PSICOLOGA = "529.982.247-25";
const CPF_PACIENTE = "11144477735";
const CPF_MAE = "12345678909";

const recibo = (extra: Partial<ReciboDoLote> = {}): ReciboDoLote => ({
  pagoEm: new Date("2026-11-05T15:00:00-03:00"),
  consultaEm: new Date("2026-11-04T19:00:00-03:00"),
  valorCentavos: 15000,
  cpfPagador: CPF_PACIENTE,
  cpfBeneficiario: CPF_PACIENTE,
  ...extra,
});

describe("linha do Carnê-Leão", () => {
  it("segue o exemplo do manual: 16 campos, sem cabeçalho e sem ';' no fim", () => {
    const linha = linhaDoCarneLeao(recibo({ cpfPagador: CPF_MAE }), CPF_PSICOLOGA);
    expect(linha).toBe(
      "05/11/2026;R01.001.001;255;150,00;;Psicoterapia realizada em 04/11/2026;PF;12345678909;11144477735;;;;;S;52998224725;",
    );
    expect(linha.split(";")).toHaveLength(16);
    // Só caracteres simples: sai igual em qualquer codificação.
    expect(/^[\x20-\x7e]+$/.test(linha)).toBe(true);
  });

  it("usa a data do Brasil, não a do servidor", () => {
    // 01:30 em UTC do dia 1º ainda é 31 de outubro no Brasil.
    const linha = linhaDoCarneLeao(recibo({ pagoEm: new Date("2026-11-01T01:30:00Z") }), CPF_PSICOLOGA);
    expect(linha.startsWith("31/10/2026;")).toBe(true);
  });

  it("o arquivo tem uma linha por recibo, separadas por \\n e sem linha em branco no fim", () => {
    const arquivo = arquivoDoCarneLeao([recibo(), recibo({ valorCentavos: 20000 })], CPF_PSICOLOGA);
    expect(arquivo.split("\n")).toHaveLength(2);
    expect(arquivo.endsWith("\n")).toBe(false);
    expect(arquivo).not.toContain("\r");
  });
});

describe("valores e datas", () => {
  it("valor com vírgula e sem separador de milhar", () => {
    expect(valorDoCarneLeao(15000)).toBe("150,00");
    expect(valorDoCarneLeao(15050)).toBe("150,50");
    expect(valorDoCarneLeao(5)).toBe("0,05");
    expect(valorDoCarneLeao(123456789)).toBe("1234567,89");
  });

  it("a data do pagamento é o 'Já paguei', depois a marcação dela, depois o dia da sessão", () => {
    const sessao = "2026-11-04T22:00:00Z";
    expect(dataDoPagamento({ scheduledAt: sessao, paidAt: "2026-11-09T12:00:00Z", pagamentoInformadoEm: "2026-11-05T12:00:00Z" }).toISOString()).toBe(
      "2026-11-05T12:00:00.000Z",
    );
    expect(dataDoPagamento({ scheduledAt: sessao, paidAt: "2026-11-09T12:00:00Z", pagamentoInformadoEm: null }).toISOString()).toBe(
      "2026-11-09T12:00:00.000Z",
    );
    expect(dataDoPagamento({ scheduledAt: sessao }).toISOString()).toBe("2026-11-04T22:00:00.000Z");
  });

  it("mês e nome do arquivo", () => {
    expect(mesEmBrasilia(new Date("2026-12-01T02:00:00Z"))).toEqual({ ano: 2026, mes: 11 });
    expect(nomeDoArquivo(2026, 3)).toBe("receita-saude-2026-03.csv");
  });
});

describe("o que impede o arquivo", () => {
  it("lote certo não tem problema", () => {
    expect(problemasDoLote([recibo()], CPF_PSICOLOGA)).toEqual([]);
  });

  it("sem o CPF dela, sem consulta ou sem o CPF do paciente", () => {
    expect(problemasDoLote([recibo()], null)).toEqual(["Falta o seu CPF, o mesmo que você usa no Carnê-Leão."]);
    expect(problemasDoLote([], CPF_PSICOLOGA)).toEqual(["Marque pelo menos uma consulta."]);
    expect(problemasDoLote([recibo({ cpfBeneficiario: "" }), recibo({ cpfPagador: "111.111.111-11" })], CPF_PSICOLOGA)).toEqual([
      "Falta o CPF em 2 recibos.",
    ]);
    expect(problemasDoLote([recibo({ cpfBeneficiario: "" })], CPF_PSICOLOGA)).toEqual(["Falta o CPF em 1 recibo."]);
  });

  it("valor zerado, anos misturados e mais de 1.000 recibos", () => {
    expect(problemasDoLote([recibo({ valorCentavos: 0 })], CPF_PSICOLOGA)).toEqual(["Há consulta sem valor."]);
    expect(problemasDoLote([recibo(), recibo({ pagoEm: new Date("2025-12-30T12:00:00-03:00") })], CPF_PSICOLOGA)).toEqual([
      "Todos os recibos de um arquivo precisam ser do mesmo ano.",
    ]);
    const muitos = Array.from({ length: 1001 }, () => recibo());
    expect(problemasDoLote(muitos, CPF_PSICOLOGA)[0]).toMatch(/até 1000 recibos/);
  });
});

// QA de 09/12/2026: o "Gerar arquivo do mês" não dizia qual mês e abria mesmo sem nada pago.
describe("mês do arquivo a partir do período do Financeiro", () => {
  const agora = new Date("2026-12-09T15:00:00-03:00");

  it("mês na tela: o próprio mês; mês futuro: o atual", () => {
    expect(mesDoArquivoDeRecibos(new Date("2026-12-01T00:00:00-03:00"), agora)).toEqual({ ano: 2026, mes: 11 });
    expect(mesDoArquivoDeRecibos(new Date("2027-01-01T00:00:00-03:00"), agora)).toEqual({ ano: 2026, mes: 12 });
    expect(mesDoArquivoDeRecibos(new Date("2027-02-01T00:00:00-03:00"), agora)).toEqual({ ano: 2026, mes: 12 });
  });

  it("semana: o mês do sábado; ano passado: dezembro", () => {
    // Semana de 29/11 a 05/12: o fim (exclusivo) é o domingo 06/12.
    expect(mesDoArquivoDeRecibos(new Date("2026-12-06T00:00:00-03:00"), agora)).toEqual({ ano: 2026, mes: 12 });
    expect(mesDoArquivoDeRecibos(new Date("2026-01-01T00:00:00-03:00"), agora)).toEqual({ ano: 2025, mes: 12 });
  });

  it("mês futuro não tem recibo", () => {
    expect(mesFuturo({ ano: 2026, mes: 12 }, agora)).toBe(false);
    expect(mesFuturo({ ano: 2027, mes: 1 }, agora)).toBe(true);
    expect(mesFuturo({ ano: 2026, mes: 11 }, agora)).toBe(false);
  });

  it("conta só as pagas com valor, pela data do pagamento ou pela da sessão", () => {
    const consultas = [
      { scheduledAt: "2026-11-28T13:00:00Z", paid: true, price: 15000, paidAt: "2026-12-02T12:00:00Z" },
      { scheduledAt: "2026-12-03T13:00:00Z", paid: true, price: 15000, paidAt: null },
      { scheduledAt: "2026-12-04T13:00:00Z", paid: false, price: 15000, paidAt: null },
      { scheduledAt: "2026-12-05T13:00:00Z", paid: true, price: 0, paidAt: null },
      { scheduledAt: "2026-10-05T13:00:00Z", paid: true, price: 15000, paidAt: "2026-10-05T13:00:00Z" },
    ];
    expect(consultasPagasNoMes(consultas, { ano: 2026, mes: 12 })).toBe(2);
    expect(consultasPagasNoMes(consultas, { ano: 2026, mes: 11 })).toBe(1);
    expect(consultasPagasNoMes(consultas, { ano: 2026, mes: 9 })).toBe(0);
  });
});

// Ferramenta grátis /recibos-receita-saude (11/12/2026): a psicóloga digita as sessões
// numa página pública, sem conta, e baixa o mesmo arquivo do Financeiro.
describe("recibos digitados na ferramenta grátis", () => {
  const linha = (extra: Partial<LinhaDigitada> = {}): LinhaDigitada => ({
    pagoEm: "2026-11-05",
    consultaEm: "2026-11-04",
    valor: "150,00",
    cpfPagador: "111.444.777-35",
    cpfPaciente: "",
    ...extra,
  });

  it("campo de data vira meio-dia em Brasília, para não cair no dia anterior", () => {
    expect(dataDoCampo("2026-11-05")?.toISOString()).toBe("2026-11-05T15:00:00.000Z");
    expect(dataDoCampo("")).toBeNull();
    expect(dataDoCampo("05/11/2026")).toBeNull();
    expect(dataDoCampo("2026-13-40")).toBeNull();
  });

  it("monta a mesma linha do Financeiro; sem o 2º CPF, o paciente é quem pagou", () => {
    const { recibos, problemas } = recibosDigitados([linha()], CPF_PSICOLOGA);
    expect(problemas).toEqual([]);
    expect(arquivoDoCarneLeao(recibos, CPF_PSICOLOGA)).toBe(
      "05/11/2026;R01.001.001;255;150,00;;Psicoterapia realizada em 04/11/2026;PF;11144477735;11144477735;;;;;S;52998224725;",
    );
  });

  it("paciente diferente de quem pagou (ex.: a mãe paga)", () => {
    const { recibos } = recibosDigitados([linha({ cpfPagador: CPF_MAE, cpfPaciente: CPF_PACIENTE, valor: "R$ 1.200,50" })], CPF_PSICOLOGA);
    expect(recibos[0]).toMatchObject({ cpfPagador: CPF_MAE, cpfBeneficiario: CPF_PACIENTE, valorCentavos: 120050 });
  });

  it("linha toda em branco não conta; nenhuma preenchida pede uma sessão", () => {
    const vazia = { pagoEm: "", consultaEm: "", valor: "", cpfPagador: "", cpfPaciente: "" };
    expect(recibosDigitados([linha(), vazia], CPF_PSICOLOGA).recibos).toHaveLength(1);
    expect(recibosDigitados([vazia], CPF_PSICOLOGA).problemas).toEqual(["Preencha pelo menos uma sessão."]);
  });

  // A tela passa as linhas com um id numérico a mais: o .trim() em todos os campos
  // derrubava a página inteira ("i.trim is not a function", teste no navegador).
  it("ignora campos a mais da tela (ex.: o id da linha)", () => {
    // A página abre com uma linha vazia: é nela que o .trim() chegava ao id.
    const vaziaDaTela = { pagoEm: "", consultaEm: "", valor: "", cpfPagador: "", cpfPaciente: "", id: 7 };
    expect(recibosDigitados([vaziaDaTela], CPF_PSICOLOGA).problemas).toEqual(["Preencha pelo menos uma sessão."]);
    expect(recibosDigitados([{ ...linha(), id: 8 }, vaziaDaTela], CPF_PSICOLOGA).recibos).toHaveLength(1);
  });

  it("diz o que falta, contando as linhas", () => {
    const { problemas } = recibosDigitados(
      [linha({ pagoEm: "" }), linha({ consultaEm: "" }), linha({ consultaEm: "" }), linha({ valor: "" }), linha({ cpfPagador: "123" })],
      "",
    );
    expect(problemas).toEqual([
      "Falta a data do pagamento em 1 linha.",
      "Falta a data da sessão em 2 linhas.",
      "Falta o seu CPF, o mesmo que você usa no Carnê-Leão.",
      "Falta o CPF em 1 recibo.",
      "Há consulta sem valor.",
    ]);
  });
});
