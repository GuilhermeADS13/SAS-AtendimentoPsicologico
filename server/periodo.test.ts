import { describe, expect, it } from "vitest";
import { podeAvancar } from "../client/src/lib/periodo";

const daquiDias = (n: number) => new Date(Date.now() + n * 864e5).toISOString();

// QA de 09/12/2026: "Próxima semana" andava sem fim no Financeiro, só com zeros.
describe("seta para a frente do Financeiro", () => {
  it("sem consulta marcada à frente, não avança; para trás, sempre", () => {
    expect(podeAvancar("semana", 0, [])).toBe(false);
    expect(podeAvancar("mes", 0, [daquiDias(-10)])).toBe(false);
    expect(podeAvancar("mes", -1, [])).toBe(true);
  });

  it("avança até o período da última consulta marcada", () => {
    const daqui100 = [daquiDias(100)];
    expect(podeAvancar("mes", 0, daqui100)).toBe(true);
    expect(podeAvancar("mes", 2, daqui100)).toBe(true);
    expect(podeAvancar("mes", 4, daqui100)).toBe(false);
    expect(podeAvancar("semana", 13, daqui100)).toBe(true);
    expect(podeAvancar("semana", 15, daqui100)).toBe(false);
  });
});
