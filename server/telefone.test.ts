import { describe, expect, it } from "vitest";
import { celularValido, mascaraTelefone, numeroDoWhatsApp, telefoneParaExibir } from "@shared/telefone";
import { linkDoWhatsApp } from "@shared/listaDeEspera";

// Auditoria de 07/12/2026, item 17: DDD 55 é do Rio Grande do Sul, não o código do país.
describe("numeroDoWhatsApp", () => {
  it("celular de DDD 55 ganha o código do Brasil", () => {
    expect(numeroDoWhatsApp("(55) 99999-0000")).toBe("5555999990000");
    expect(numeroDoWhatsApp("(55) 3222-1111")).toBe("555532221111");
  });

  it("número que já tem o 55 do país fica como está", () => {
    expect(numeroDoWhatsApp("+55 (81) 99999-0000")).toBe("5581999990000");
    expect(numeroDoWhatsApp("558133334444")).toBe("558133334444");
  });

  it("outros DDDs ganham o 55", () => {
    expect(numeroDoWhatsApp("(81) 99999-0000")).toBe("5581999990000");
  });

  it("sem DDD, vazio ou tamanho estranho não vira link", () => {
    for (const v of ["99999-0000", "", null, undefined, "1234567890123456"]) {
      expect(numeroDoWhatsApp(v), String(v)).toBeNull();
    }
  });

  it("o link da lista de espera usa a mesma regra", () => {
    expect(linkDoWhatsApp("(55) 99999-0000", "oi")).toBe("https://wa.me/5555999990000?text=oi");
  });
});

describe("celularValido", () => {
  it("aceita celular com DDD, com ou sem máscara", () => {
    expect(celularValido("(81) 99999-0000")).toBe(true);
    expect(celularValido("11987654321")).toBe(true);
  });

  it("recusa fixo, sem DDD, curto demais e DDD inválido", () => {
    for (const v of ["(81) 3333-4444", "99999-0000", "8199999000", "", "(01) 99999-0000", "(10) 99999-0000"]) {
      expect(celularValido(v), v).toBe(false);
    }
  });
});

describe("mascaraTelefone", () => {
  it("formata enquanto digita", () => {
    expect(mascaraTelefone("8")).toBe("(8");
    expect(mascaraTelefone("81999")).toBe("(81) 999");
    expect(mascaraTelefone("81999990000")).toBe("(81) 99999-0000");
    expect(mascaraTelefone("8133334444")).toBe("(81) 3333-4444");
  });

  it("corta o que passar de 11 dígitos", () => {
    expect(mascaraTelefone("819999900001234")).toBe("(81) 99999-0000");
  });
});

// QA de 09/12/2026: na mesma lista, um telefone vinha só com dígitos e outro com máscara.
describe("telefoneParaExibir", () => {
  it("mostra sempre no mesmo formato, venha como vier gravado", () => {
    expect(telefoneParaExibir("81999990000")).toBe("(81) 99999-0000");
    expect(telefoneParaExibir("(81) 99999-0000")).toBe("(81) 99999-0000");
    expect(telefoneParaExibir("+55 81 99999-0000")).toBe("(81) 99999-0000");
    expect(telefoneParaExibir("8133330000")).toBe("(81) 3333-0000");
    // DDD 55 (RS) com 11 dígitos não perde o DDD.
    expect(telefoneParaExibir("55999990000")).toBe("(55) 99999-0000");
  });

  it("o que não parece telefone brasileiro fica como foi digitado", () => {
    expect(telefoneParaExibir("+1 415 555 0100")).toBe("+1 415 555 0100");
    expect(telefoneParaExibir("9999")).toBe("9999");
    expect(telefoneParaExibir(null)).toBe("");
  });
});
