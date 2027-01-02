import { describe, expect, it } from "vitest";
import {
  tiposDeDadoPessoal,
  mascararParaIA,
  minimizeTelemetryMetadata,
  redactForTelemetry,
} from "./ai/data-loss-prevention";
import { montarPixEstatico, pixComValor } from "../shared/pix";

describe("DLP e minimização de telemetria", () => {
  it("detecta identificadores comuns sem salvar o valor original", () => {
    const kinds = tiposDeDadoPessoal("CPF 123.456.789-09, contato teste@example.com e telefone (11) 99999-9999");
    expect(kinds).toEqual(expect.arrayContaining(["cpf", "email", "phone"]));
    expect(kinds).toHaveLength(3);
  });

  it("detecta em chamadas repetidas (não vaza por lastIndex do regex /g)", () => {
    // O bug: regex global compartilhado guarda lastIndex entre chamadas, então a
    // 2ª/3ª detecção começava adiantada e dava falso negativo. Cada chamada tem
    // que ser independente.
    expect(tiposDeDadoPessoal("cpf 123.456.789-09")).toContain("cpf");
    expect(tiposDeDadoPessoal("111.222.333-44")).toContain("cpf");
    expect(tiposDeDadoPessoal("222.333.444-55")).toContain("cpf");
    expect(tiposDeDadoPessoal("outro@dominio.com")).toContain("email");
    expect(tiposDeDadoPessoal("mais.um@teste.com")).toContain("email");
  });

  it("mascara segredos conhecidos", () => {
    expect(redactForTelemetry("token sk_live_123456789abc")).toBe("token [REDACTED]");
  });

  it("tira CPF, e-mail, telefone e chave antes de ir à IA, e mantém o que a agenda usa", () => {
    const texto = mascararParaIA(
      "Agende a Ana Souza dia 05/11 às 14h, R$ 150,00. CPF 123.456.789-09, ana@example.com, (81) 99999-9999, chave gsk_abcdefgh12345678",
    );
    expect(texto).toBe(
      "Agende a Ana Souza dia 05/11 às 14h, R$ 150,00. CPF [CPF retirado], [e-mail retirado], [telefone retirado], chave [chave retirada]",
    );
  });

  it("tira o Pix copia e cola inteiro: a chave, o nome e a cidade de quem recebe", () => {
    const estatico = montarPixEstatico({ chave: "ana@example.com", nome: "Ana Souza", cidade: "Recife" });
    for (const codigo of [estatico, pixComValor(estatico, 15000)]) {
      expect(mascararParaIA(`pague com ${codigo} até sexta`)).toBe("pague com [chave Pix retirada] até sexta");
      expect(tiposDeDadoPessoal(codigo)).toEqual(["pix"]);
    }
  });

  it.each([
    ["JWT", ["eyJhbGciOiJIUzI1NiJ9", "eyJzdWIiOiIxMjM0NTY3ODkwIn0", "dozjgNryP4J3jVmNHl0w5N_XgL0n3I9P"].join(".")],
    ["cabeçalho Bearer", `Bearer ${"a1B2".repeat(6)}==`],
    ["chave de acesso da AWS", `AKIA${"IOSFODNN7EXAMPLE"}`],
    ["segredo da AWS", `aws_secret_access_key = ${"wJalrXUtnFEMI/K7MDENG/"}${"bPxRfiCYEXAMPLEKEY"}`],
  ])("tira %s", (_nome, chave) => {
    expect(mascararParaIA(`o erro mostra ${chave} na tela`)).toBe("o erro mostra [chave retirada] na tela");
    expect(tiposDeDadoPessoal(chave)).toEqual(["secret"]);
  });

  it("tira o cartão escrito com pontos, e só se for cartão", () => {
    expect(mascararParaIA("cartão 4111.1111.1111.1111")).toBe("cartão [cartão retirado]");
    expect(mascararParaIA("cartão 3782.822463.10005")).toBe("cartão [cartão retirado]");
    expect(tiposDeDadoPessoal("protocolo 1234.5678.9012.3456")).not.toContain("card");
  });

  it("limita tamanho e mascara apenas metadata permitido", () => {
    const result = minimizeTelemetryMetadata({
      reason: "contato teste@example.com",
      latencyMs: 42,
      long: "x".repeat(300),
    });
    expect(result.reason).toBe("contato [REDACTED]");
    expect(result.latencyMs).toBe(42);
    expect(String(result.long)).toHaveLength(160);
  });
});
