/**
 * Tour da Luma (client/src/components/LumaOnboarding.tsx): cada passo destaca um
 * elemento da tela. Se o alvo some (renomeado, tela refeita), o passo fica sem
 * destaque e ninguém percebe: este teste confere que todo alvo ainda existe.
 */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const raiz = join(__dirname, "../client/src");
const tour = readFileSync(join(raiz, "components/LumaOnboarding.tsx"), "utf8");
const telas = (readdirSync(raiz, { recursive: true }) as string[])
  .filter((a) => /\.tsx$/.test(a) && !a.includes("LumaOnboarding"))
  .map((a) => readFileSync(join(raiz, a), "utf8"))
  .join("\n");

describe("tour da Luma", () => {
  it("todo elemento que o tour destaca existe em alguma tela", () => {
    const alvos = [...tour.matchAll(/target:\s*(?:'([^']+)'|"([^"]+)")/g)].map((m) => m[1] ?? m[2]);
    expect(alvos.length).toBeGreaterThan(20);
    const faltando = alvos.filter((alvo) => {
      const tourAttr = /^\[data-tour="([^"]+)"\]$/.exec(alvo);
      if (tourAttr) return !telas.includes(`data-tour="${tourAttr[1]}"`);
      const id = /^#([\w-]+)$/.exec(alvo);
      if (id) return !telas.includes(`id="${id[1]}"`);
      return true; // seletor de outro tipo: acrescente a regra aqui
    });
    expect(faltando).toEqual([]);
  });

  it("o paciente fica sabendo do convite e a psicóloga, de que a ficha não cria a conta", () => {
    expect(tour).toContain("toque em “Aceitar”");
    expect(tour).toContain("Cadastrar não cria a conta do paciente");
    expect(tour).toContain("Enviar convite por e-mail");
  });
});
