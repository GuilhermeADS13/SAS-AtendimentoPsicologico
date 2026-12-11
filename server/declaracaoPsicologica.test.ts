/**
 * Declaração grátis (/declaracao-de-comparecimento, 11/12/2026): o texto segue o art. 9º
 * da Resolução CFP nº 06/2019 e os modelos do manual do CFP (nov/2025).
 */
import { describe, expect, it } from "vitest";
import {
  dataPorExtenso,
  finalidadeGenerica,
  horaPorExtenso,
  pareceEstadoPsicologico,
  problemasDaDeclaracao,
  textoDaDeclaracao,
  textoDoTermoDeEntrega,
  type DadosDaDeclaracao,
} from "../shared/declaracaoPsicologica";

// 31/05/2025 às 15h em Brasília.
const emitidaEm = new Date("2025-05-31T18:00:00Z");

const base: DadosDaDeclaracao = {
  tipo: "comparecimento",
  nomeAtendido: "Ana Souza",
  finalidade: "comprovação junto à Escola Municipal Crescer",
  modalidade: "presencial",
  endereco: "Rua das Flores, 100, Natal (RN)",
  data: "2025-05-30",
  horaInicio: "16:00",
  horaFim: "16:50",
  nomeProfissional: "Clara Lima",
  crp: "17/1234",
  cidade: "Natal",
  emitidaEm,
};

describe("declaração psicológica", () => {
  it("datas e horas por extenso, sem depender do fuso do aparelho", () => {
    expect(dataPorExtenso("2025-05-30")).toBe("30 de maio de 2025");
    expect(dataPorExtenso("2026-01-01")).toBe("1 de janeiro de 2026");
    expect(horaPorExtenso("16:00")).toBe("16h");
    expect(horaPorExtenso("09:50")).toBe("9h50");
  });

  it("comparecimento: terceira pessoa, finalidade, dia, horário e local, como no modelo do CFP", () => {
    const t = textoDaDeclaracao({ ...base, cpf: "529.982.247-25" });
    expect(t.titulo).toBe("DECLARAÇÃO");
    expect(t.corpo).toEqual([
      "Declara-se, para fins de comprovação junto à Escola Municipal Crescer, que Ana Souza, CPF 529.982.247-25, compareceu ao atendimento psicológico no dia 30 de maio de 2025, das 16h às 16h50, no consultório situado em Rua das Flores, 100, Natal (RN).",
    ]);
    expect(t.local).toBe("Natal, 31 de maio de 2025.");
    expect(t.assinatura).toEqual(["Clara Lima", "CRP 17/1234"]);
  });

  it("acompanhante: a declaração sai em nome de quem acompanha e nomeia quem foi atendido", () => {
    const comparecimento = textoDaDeclaracao({ ...base, acompanhante: "Rita Souza", modalidade: "online" });
    expect(comparecimento.corpo[0]).toBe(
      "Declara-se, para fins de comprovação junto à Escola Municipal Crescer, que Rita Souza acompanhou Ana Souza ao atendimento psicológico no dia 30 de maio de 2025, das 16h às 16h50, na modalidade on-line.",
    );
    const emAndamento = textoDaDeclaracao({
      ...base,
      tipo: "em-andamento",
      acompanhante: "Rita Souza",
      finalidade: "apresentação à Indústria de Alimentos SA",
      inicio: "2025-03-05",
      frequencia: "semanais, às quartas-feiras, das 16h às 17h",
      previsaoDeEncerramento: "2025-08-26",
    });
    expect(emAndamento.corpo[0]).toBe(
      "Declara-se, para fins de apresentação à Indústria de Alimentos SA, que Rita Souza acompanha Ana Souza, que está em acompanhamento psicológico desde 5 de março de 2025, no consultório situado em Rua das Flores, 100, Natal (RN), com sessões semanais, às quartas-feiras, das 16h às 17h, com previsão de encerramento em 26 de agosto de 2025.",
    );
  });

  it("acompanhamento encerrado traz o período inteiro", () => {
    const t = textoDaDeclaracao({ ...base, tipo: "encerrado", inicio: "2024-02-01", fim: "2025-04-30", frequencia: "quinzenais" });
    expect(t.corpo[0]).toBe(
      "Declara-se, para fins de comprovação junto à Escola Municipal Crescer, que Ana Souza esteve em acompanhamento psicológico de 1 de fevereiro de 2024 a 30 de abril de 2025, no consultório situado em Rua das Flores, 100, Natal (RN), com sessões quinzenais.",
    );
  });

  it("a prévia mostra lacunas no que ainda não foi preenchido (nunca 'Invalid Date')", () => {
    const t = textoDaDeclaracao({ ...base, nomeAtendido: "", finalidade: " ", data: "", horaInicio: "", horaFim: "", nomeProfissional: "", crp: "", cidade: "" });
    expect(t.corpo[0]).toBe(
      "Declara-se, para fins de ______, que ______ compareceu ao atendimento psicológico no dia ______, das ______ às ______, no consultório situado em Rua das Flores, 100, Natal (RN).",
    );
    expect(t.local).toBe("______, 31 de maio de 2025.");
    expect(t.assinatura).toEqual(["______", "CRP ______"]);
  });

  it("aponta o que falta antes de gerar", () => {
    expect(problemasDaDeclaracao(base)).toEqual([]);
    expect(problemasDaDeclaracao({ ...base, horaFim: "15:00" })).toEqual(["O horário de fim precisa ser depois do início."]);
    expect(problemasDaDeclaracao({ ...base, cpf: "111.111.111-11" })).toEqual(["O CPF está com número errado."]);
    expect(problemasDaDeclaracao({ ...base, acompanhante: " " })).toEqual(["Falta o nome de quem acompanha."]);
    expect(problemasDaDeclaracao({ ...base, tipo: "encerrado", inicio: "2025-05-01", fim: "2025-04-01" })).toEqual([
      "O encerramento precisa ser depois do início.",
      "Faltam a frequência, os dias e os horários das sessões.",
    ]);
    const vazia = problemasDaDeclaracao({ ...base, nomeAtendido: "", finalidade: "", endereco: "", crp: "123", cidade: "" });
    expect(vazia).toHaveLength(5);
  });

  it("lembra que a declaração não traz sintomas nem 'para os devidos fins'", () => {
    expect(pareceEstadoPsicologico("afastamento por crise de ansiedade")).toBe(true);
    expect(pareceEstadoPsicologico("CID-10 F41")).toBe(true);
    expect(pareceEstadoPsicologico("comprovação junto à Prefeitura da Cidade")).toBe(false);
    expect(pareceEstadoPsicologico("apresentação ao Teatro Municipal")).toBe(false);
    expect(finalidadeGenerica("os devidos fins")).toBe(true);
    expect(finalidadeGenerica("apresentação ao empregador")).toBe(false);
  });

  it("termo de entrega: quem recebe assina pelo uso e pelo sigilo (art. 16, § 1º)", () => {
    const termo = textoDoTermoDeEntrega(base);
    expect(termo.titulo).toBe("TERMO DE ENTREGA");
    expect(termo.corpo[0]).toContain("confirmo ter recebido de Clara Lima, CRP 17/1234, a declaração emitida em 31/05/2025 referente a Ana Souza");
    expect(termo.corpo[0]).toContain("pelo uso e pelo sigilo");
    expect(termo.assinaturas).toEqual(["Assinatura de quem recebeu", "Clara Lima, CRP 17/1234"]);
  });
});
