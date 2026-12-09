/**
 * Modelo de prontuário da psicóloga indo ao provedor de IA (auditoria de
 * 07/12/2026, item 8): sai sem CPF, e-mail e telefone, e só entra no prompt
 * quando a conversa é sobre prontuário.
 */
import { describe, expect, it } from "vitest";
import { fetchTherapistFormat } from "./ai/clinical-tools";
import { conversaSobreProntuario } from "./ai/llm";

function bancoCom(linha: { modelo: string | null; templates: Array<{ nome: string; corpo: string }> | null }) {
  const consulta = { from: () => consulta, where: () => consulta, limit: async () => [linha] };
  return { select: () => consulta } as never;
}

const psicologa = { userId: 1, role: "therapist" as const, therapistId: 9 };

describe("formato do prontuário enviado à Luma", () => {
  it("tira CPF, e-mail e telefone do modelo e dos modelos de anotação", async () => {
    const texto = await fetchTherapistFormat(
      psicologa,
      bancoCom({
        modelo: "Identificação: Maria, CPF 123.456.789-09, maria@exemplo.com\nDemanda:",
        templates: [{ nome: "Retorno", corpo: "Contato: (81) 99876-5432\nEvolução:" }],
      }),
    );
    expect(texto).toContain("[CPF retirado]");
    expect(texto).toContain("[e-mail retirado]");
    expect(texto).toContain("[telefone retirado]");
    expect(texto).not.toMatch(/123\.456|maria@|99876/);
    expect(texto).toContain("Demanda:");
    expect(texto).toContain("Evolução:");
  });

  it("sem modelo nem anotações, não manda nada", async () => {
    expect(await fetchTherapistFormat(psicologa, bancoCom({ modelo: "  ", templates: [] }))).toBeNull();
  });

  it("só entra quando uma das últimas falas dela é sobre prontuário", () => {
    expect(conversaSobreProntuario([{ role: "user", content: "monte um modelo de evolução para mim" }])).toBe(true);
    expect(
      conversaSobreProntuario([
        { role: "user", content: "me ajuda com o prontuário?" },
        { role: "assistant", content: "Claro. Quer o modelo em branco?" },
        { role: "user", content: "sim" },
      ]),
    ).toBe(true);
    expect(conversaSobreProntuario([{ role: "user", content: "qual é o meu próximo paciente?" }])).toBe(false);
    expect(conversaSobreProntuario([{ role: "assistant", content: "Posso ajudar com o prontuário." }])).toBe(false);
  });
});
