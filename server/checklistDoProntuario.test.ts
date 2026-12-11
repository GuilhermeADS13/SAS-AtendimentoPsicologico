/**
 * Checklist grátis "Seu prontuário está em dia?" (/prontuario-em-dia, 11/12/2026),
 * com base na Resolução CFP nº 001/2009.
 */
import { describe, expect, it } from "vitest";
import { ITENS_DO_CHECKLIST, resultadoDoChecklist } from "../shared/checklistDoProntuario";

const todos = (resposta: "sim" | "nao") => Object.fromEntries(ITENS_DO_CHECKLIST.map((i) => [i.id, resposta]));

describe("checklist do prontuário", () => {
  it("cada item tem id próprio e diz onde a regra está na resolução", () => {
    const ids = ITENS_DO_CHECKLIST.map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const item of ITENS_DO_CHECKLIST) expect(item.onde).toMatch(/^art\. \d+º/);
  });

  it("sem resposta, nada está em dia nem faltando", () => {
    const r = resultadoDoChecklist({});
    expect(r).toMatchObject({ emDia: 0, aplicaveis: ITENS_DO_CHECKLIST.length, semResposta: ITENS_DO_CHECKLIST.length });
    expect(r.faltam).toEqual([]);
  });

  it("conta o que está em dia e lista o que falta, na ordem da tela", () => {
    const r = resultadoDoChecklist({ ...todos("sim"), evolucao: "nao", guarda: "nao" });
    expect(r.emDia).toBe(ITENS_DO_CHECKLIST.length - 2);
    expect(r.semResposta).toBe(0);
    expect(r.faltam.map((i) => i.id)).toEqual(["evolucao", "guarda"]);
  });

  it("'não se aplica' tira o item da conta, mas só nos itens que podem não se aplicar", () => {
    const r = resultadoDoChecklist({ ...todos("sim"), grupo: "nao-se-aplica", identificacao: "nao-se-aplica" });
    // Grupo sai da conta; identificação vale para todo mundo, então fica sem resposta.
    expect(r.aplicaveis).toBe(ITENS_DO_CHECKLIST.length - 1);
    expect(r.emDia).toBe(ITENS_DO_CHECKLIST.length - 2);
    expect(r.semResposta).toBe(1);
  });
});
