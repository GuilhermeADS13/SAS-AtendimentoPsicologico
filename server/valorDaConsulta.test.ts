import { describe, expect, it } from "vitest";
import { ajudaDoValorDaConsulta, valorInicialDaConsulta } from "../shared/valorDaConsulta";

/** QA de 09/12/2026: "150,00" em cinza no campo vazio parecia valor aplicado. */
describe("valor de uma consulta nova", () => {
  it("com preço padrão salvo, o campo já vem preenchido e a ajuda diz o valor", () => {
    expect(valorInicialDaConsulta(15000)).toBe("150,00");
    expect(ajudaDoValorDaConsulta({ editando: false, precoPadraoCentavos: 15000 })).toMatch(/R\$\s?150,00/);
  });

  it("sem preço padrão, o campo fica vazio e a ajuda avisa que a consulta fica sem valor", () => {
    for (const vazio of [null, undefined, 0]) {
      expect(valorInicialDaConsulta(vazio)).toBe("");
      const ajuda = ajudaDoValorDaConsulta({ editando: false, precoPadraoCentavos: vazio });
      expect(ajuda).toMatch(/sem valor/);
      expect(ajuda).not.toMatch(/Já veio/);
    }
  });

  it("ao editar, a ajuda não fala de preço padrão", () => {
    expect(ajudaDoValorDaConsulta({ editando: true, precoPadraoCentavos: 15000 })).not.toMatch(/padrão/);
  });

  it("nenhum campo de valor usa número de exemplo como placeholder", async () => {
    const { readFileSync } = await import("node:fs");
    for (const arquivo of ["../client/src/pages/Appointments.tsx", "../client/src/pages/Profile.tsx"]) {
      const fonte = readFileSync(new URL(arquivo, import.meta.url), "utf8");
      expect(fonte, arquivo).not.toMatch(/placeholder="150,00"/);
    }
  });
});
