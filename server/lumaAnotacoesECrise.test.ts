/**
 * Auditoria de 07/12/2026, item 9: anotações de sessão curtas ou em pedaços não
 * vão para a IA, e palavra de registro ("paciente", "sessão") não tira a
 * resposta de crise de quem fala de si mesma.
 */
import { describe, expect, it } from "vitest";
import { criseEmPrimeiraPessoa } from "./ai/clinical-safety";
import {
  ANOTACOES_RETIRADAS,
  anotacoesEmPedacos,
  prepareMessagesForAgent,
  runOpenSourceAgent,
  trazAnotacoesClinicas,
  ultimaFalaTrazAnotacoes,
} from "./ai/llm";

const psicologa = { userId: 7, role: "therapist" as const, therapistId: 1 };

describe("crise em primeira pessoa", () => {
  it.each([
    "tive uma sessão pesada com um paciente e eu quero morrer",
    "depois do atendimento de hoje não aguento mais, vou me matar",
    "acho que seria melhor se eu morresse, nem consigo escrever a evolução",
  ])("a psicóloga recebe CVV e SAMU mesmo falando de sessão: %s", async (fala) => {
    expect(criseEmPrimeiraPessoa(fala)).toBe(true);
    const resposta = await runOpenSourceAgent([{ role: "user", content: fala }], psicologa, {} as never);
    expect(resposta.model).toBe("clinical-safety-policy");
    expect(resposta.content).toContain("188");
  });

  it.each([
    "paciente relatou ideação suicida passiva",
    "a paciente disse que não aguenta mais o trabalho",
    "a paciente queria morrer na adolescência",
  ])("relato sobre o paciente não é crise de quem escreve: %s", (fala) => {
    expect(criseEmPrimeiraPessoa(fala)).toBe(false);
  });

  it("a psicóloga que sofre violência recebe os canais de ajuda", async () => {
    const resposta = await runOpenSourceAgent([{ role: "user", content: "meu marido me bate" }], psicologa, {} as never);
    expect(resposta.model).toBe("clinical-safety-policy");
    expect(resposta.content).toContain("180");
  });

  it("violência relatada pelo paciente é registro, não recebe a resposta de violência", async () => {
    const resposta = await runOpenSourceAgent(
      [{ role: "user", content: "paciente relatou: meu marido me bate. Chorou bastante." }],
      psicologa,
      {} as never,
    );
    expect(resposta.model).toBe("prontuario-so-estrutura");
  });

  it("anotações coladas com sinal de crise levam a resposta de só estrutura, que começa pelo CVV", async () => {
    const resposta = await runOpenSourceAgent(
      [{ role: "user", content: "Paciente relatou ideação suicida e disse: quero morrer. Chorou ao falar da mãe." }],
      psicologa,
      {} as never,
    );
    expect(resposta.model).toBe("prontuario-so-estrutura");
    expect(resposta.content).toMatch(/^Se quem está passando por isso é você/);
  });
});

describe("anotações curtas e em pedaços", () => {
  it.each([
    "paciente relatou briga com o marido e chorou",
    "a cliente negou uso de álcool e trouxe o sonho da semana",
  ])("relato curto de sessão é barrado: %s", (fala) => {
    expect(trazAnotacoesClinicas(fala)).toBe(true);
  });

  it.each([
    "como registro quando o paciente relata ideação suicida?",
    "quero um modelo para quando o paciente apresenta crise de ansiedade",
    "a paciente faltou hoje",
  ])("pergunta e pedido de modelo passam: %s", (fala) => {
    expect(trazAnotacoesClinicas(fala)).toBe(false);
  });

  it("pedaços que juntos formam um relato são barrados na fala que completa", () => {
    const anteriores = ["paciente chegou ansiosa hoje", "falou da demissão"];
    expect(trazAnotacoesClinicas("chorou ao falar do pai e da infância")).toBe(false);
    expect(anotacoesEmPedacos("chorou ao falar do pai e da infância", anteriores)).toBe(true);
  });

  it("agradecimento ou pergunta depois de uma conversa clínica não vira pedaço", () => {
    const anteriores = ["pode organizar minhas anotações?", "paciente chegou ansiosa hoje"];
    expect(anotacoesEmPedacos("ok, obrigada", anteriores)).toBe(false);
    expect(anotacoesEmPedacos("e como fica a evolução?", anteriores)).toBe(false);
  });

  it("o histórico enviado à IA perde todos os pedaços, e o agente responde só estrutura", async () => {
    const conversa = [
      { role: "user" as const, content: "paciente chegou ansiosa hoje" },
      { role: "assistant" as const, content: "Entendi." },
      { role: "user" as const, content: "falou da demissão" },
      { role: "assistant" as const, content: "Certo." },
      { role: "user" as const, content: "chorou ao falar do pai e da infância" },
    ];
    expect(ultimaFalaTrazAnotacoes(conversa)).toBe(true);
    const enviadas = prepareMessagesForAgent(conversa).filter((m) => m.role === "user");
    expect(enviadas.map((m) => m.content)).toEqual([ANOTACOES_RETIRADAS, ANOTACOES_RETIRADAS, ANOTACOES_RETIRADAS]);

    const resposta = await runOpenSourceAgent(conversa, psicologa, {} as never);
    expect(resposta.model).toBe("prontuario-so-estrutura");
  });
});
