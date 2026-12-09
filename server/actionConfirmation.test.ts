import { beforeEach, describe, expect, it } from "vitest";
import {
  clearPendingActions,
  confirmPendingActionByHuman,
  issuePendingAction,
  revokePendingAction,
  type PendingAction,
} from "./ai/action-confirmation";
import { createClinicalTools } from "./ai/clinical-tools";

const acao = (overrides: Partial<PendingAction> = {}): PendingAction => ({
  therapistId: 3,
  toolName: "cancelar_consulta",
  params: { appointmentId: 7 },
  resumo: "Cancelar a consulta de Ana Souza (#7) de 25/08/2026 14:00.",
  ...overrides,
});

describe("confirmação pela terapeuta na interface", () => {
  beforeEach(() => clearPendingActions());

  // O clique autenticado é a prova de consentimento.
  it("executa a ação proposta", () => {
    const code = issuePendingAction(acao());
    const result = confirmPendingActionByHuman(code, 3);
    expect(result.ok).toBe(true);
    expect(result.ok && result.action.toolName).toBe("cancelar_consulta");
  });

  it("devolve os parâmetros registrados na proposta, não os do modelo", () => {
    const code = issuePendingAction(acao({ params: { appointmentId: 7 } }));
    const result = confirmPendingActionByHuman(code, 3);
    expect(result.ok && result.action.params).toEqual({ appointmentId: 7 });
  });

  it("recusa sem código", () => {
    expect(confirmPendingActionByHuman(undefined, 3)).toMatchObject({ ok: false, reason: "missing" });
  });

  it("é de uso único", () => {
    const code = issuePendingAction(acao());
    expect(confirmPendingActionByHuman(code, 3).ok).toBe(true);
    expect(confirmPendingActionByHuman(code, 3)).toMatchObject({ ok: false, reason: "unknown" });
  });

  it("recusa código de outra terapeuta", () => {
    const code = issuePendingAction(acao({ therapistId: 3 }));
    expect(confirmPendingActionByHuman(code, 99)).toMatchObject({ ok: false, reason: "foreign" });
  });

  it("recusa código inventado", () => {
    issuePendingAction(acao());
    expect(confirmPendingActionByHuman("codigo-falso-123", 3)).toMatchObject({ ok: false, reason: "unknown" });
  });

  it("recusa código expirado", () => {
    const code = issuePendingAction(acao(), 0, 60_000);
    expect(confirmPendingActionByHuman(code, 3, 60_001)).toMatchObject({ ok: false, reason: "expired" });
  });

  it("não vaza se o código existe: alheio e inexistente dão a mesma mensagem", () => {
    const code = issuePendingAction(acao({ therapistId: 3 }));
    const alheio = confirmPendingActionByHuman(code, 99);
    const inexistente = confirmPendingActionByHuman("nao-existe-abc", 99);
    expect(alheio.ok).toBe(false);
    expect(inexistente.ok).toBe(false);
    expect((alheio as { message: string }).message).toBe((inexistente as { message: string }).message);
  });
});

// Auditoria de 07/12/2026: "Agora não" só limpava a tela e propostas antigas
// continuavam valendo no servidor.
describe("só vale o cartão que está na tela", () => {
  beforeEach(() => clearPendingActions());

  it("'Agora não' revoga o código", () => {
    const code = issuePendingAction(acao());
    revokePendingAction(code, 3);
    expect(confirmPendingActionByHuman(code, 3)).toMatchObject({ ok: false, reason: "unknown" });
  });

  it("só a dona revoga", () => {
    const code = issuePendingAction(acao({ therapistId: 3 }));
    revokePendingAction(code, 99);
    expect(confirmPendingActionByHuman(code, 3).ok).toBe(true);
  });

  it("proposta nova invalida a anterior da mesma terapeuta", () => {
    const antiga = issuePendingAction(acao({ params: { appointmentId: 7 } }));
    const nova = issuePendingAction(acao({ params: { appointmentId: 8 } }));
    expect(confirmPendingActionByHuman(antiga, 3)).toMatchObject({ ok: false, reason: "unknown" });
    const result = confirmPendingActionByHuman(nova, 3);
    expect(result.ok && result.action.params).toEqual({ appointmentId: 8 });
  });

  it("proposta de outra terapeuta não mexe na dela", () => {
    const dela = issuePendingAction(acao({ therapistId: 3 }));
    issuePendingAction(acao({ therapistId: 99 }));
    expect(confirmPendingActionByHuman(dela, 3).ok).toBe(true);
  });
});

/**
 * As 4 ferramentas de escrita só propõem: nenhuma grava, nem chamada de novo
 * depois de um "sim". O banco falso responde as leituras em ordem e explode em
 * qualquer escrita.
 */
describe("ferramentas de escrita da Luma", () => {
  beforeEach(() => clearPendingActions());

  const consulta = {
    id: 7, therapistId: 3, patientId: 5, scheduledAt: new Date("2030-08-26T17:00:00Z"),
    duration: 50, status: "scheduled", price: 15000, paid: false,
  };
  const paciente = { id: 5, therapistId: 3, firstName: "Ana", lastName: "Souza" };

  function bancoFalso(leituras: unknown[][]) {
    const escrita = () => { throw new Error("a ferramenta tentou gravar"); };
    const consultaEmCadeia = (): unknown => {
      const cadeia: Record<string, unknown> = {};
      for (const metodo of ["from", "where", "limit", "orderBy", "innerJoin", "leftJoin"]) cadeia[metodo] = () => cadeia;
      cadeia.then = (ok: (linhas: unknown[]) => unknown, erro: (e: unknown) => unknown) =>
        Promise.resolve(leituras.shift() ?? []).then(ok, erro);
      return cadeia;
    };
    return { select: consultaEmCadeia, update: escrita, insert: escrita, delete: escrita } as never;
  }

  async function chamar(nome: string, args: Record<string, unknown>, leituras: unknown[][]) {
    const propostas: Array<{ code: string; resumo: string }> = [];
    const ferramentas = createClinicalTools(
      { userId: 1, role: "therapist", therapistId: 3 },
      bancoFalso(leituras),
      p => propostas.push(p),
    ) as unknown as Array<{ name: string; invoke: (a: Record<string, unknown>) => Promise<string> }>;
    const saida = await ferramentas.find(f => f.name === nome)!.invoke(args);
    return { saida, propostas };
  }

  it("cancelar só propõe, com o nome do paciente no resumo", async () => {
    const { saida, propostas } = await chamar("cancelar_consulta", { appointmentId: 7 }, [[consulta], [paciente]]);
    expect(saida).toContain("AINDA NÃO EXECUTADO");
    expect(propostas).toHaveLength(1);
    expect(propostas[0].resumo).toContain("Ana Souza");
  });

  it("pagamento mostra paciente e valor", async () => {
    const { propostas } = await chamar("registrar_pagamento", { appointmentId: 7 }, [[consulta], [paciente]]);
    expect(propostas[0].resumo).toContain("Ana Souza");
    expect(propostas[0].resumo).toMatch(/R\$\s?150,00/);
  });

  it("agendar mostra a observação que vai junto", async () => {
    const { propostas } = await chamar("agendar_consulta", {
      patientId: 5, scheduledAt: "2030-08-26T14:00:00", notes: "trazer exames",
    }, [[paciente], []]);
    expect(propostas[0].resumo).toContain("Ana Souza");
    expect(propostas[0].resumo).toContain("trazer exames");
  });

  it("não aceita mais código de confirmação vindo do modelo", async () => {
    const primeira = await chamar("cancelar_consulta", { appointmentId: 7 }, [[consulta], [paciente]]);
    // O modelo repete a chamada com o código, como fazia depois de um "sim":
    // a ferramenta ignora e só propõe de novo, sem gravar.
    const segunda = await chamar("cancelar_consulta", { appointmentId: 7, codigoConfirmacao: primeira.propostas[0].code }, [[consulta], [paciente]]);
    expect(segunda.saida).toContain("AINDA NÃO EXECUTADO");
    expect(confirmPendingActionByHuman(primeira.propostas[0].code, 3).ok).toBe(false);
    expect(confirmPendingActionByHuman(segunda.propostas[0].code, 3).ok).toBe(true);
  });
});
