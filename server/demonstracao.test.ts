/**
 * Demonstração sem cadastro (client/src/lib/demonstracao.ts): as telas da
 * psicóloga leem estas rotas; sem dado, a tela quebra ou aparece vazia.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { respostaDaDemonstracao } from "../client/src/lib/dadosDaDemonstracao";
import { AVISO_DA_DEMONSTRACAO, entrarNaDemonstracao } from "../client/src/lib/demonstracao";
import { removeAvatarFile, uploadAvatarFile, uploadChatFile, uploadDocumentFile, uploadModelFile } from "../client/src/lib/supabase";

/** sessionStorage de mentira; `bloqueado` imita a aba privada que recusa gravar. */
function abaCom(marcas: Record<string, string>, bloqueado = false) {
  vi.stubGlobal("sessionStorage", {
    getItem: (k: string) => {
      if (bloqueado) throw new Error("SecurityError");
      return marcas[k] ?? null;
    },
    setItem: (k: string, v: string) => {
      if (bloqueado) throw new Error("SecurityError");
      marcas[k] = v;
    },
  });
}

describe("demonstração não grava na conta de verdade (auditoria de 07/12/2026)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("os arquivos não sobem nem são apagados do Storage", async () => {
    abaCom({ "vozinterior-demonstracao": "1" });
    const foto = new File(["x"], "foto.png", { type: "image/png" });
    for (const tentativa of [
      () => uploadDocumentFile(101, foto),
      () => uploadChatFile(foto),
      () => uploadModelFile(foto),
      () => uploadAvatarFile(foto),
      () => removeAvatarFile("uid/avatar.png"),
    ]) {
      await expect(tentativa()).rejects.toThrow(AVISO_DA_DEMONSTRACAO);
    }
  });

  it("com o armazenamento bloqueado, o botão não abre o painel (seria a conta real)", () => {
    const location = { href: "/" };
    vi.stubGlobal("window", { location });
    abaCom({}, true);
    expect(entrarNaDemonstracao()).toBe(false);
    expect(location.href).toBe("/");

    abaCom({});
    expect(entrarNaDemonstracao()).toBe(true);
    expect(location.href).toBe("/dashboard");
  });
});

describe("dados da demonstração", () => {
  it("responde as rotas que o painel, a agenda, os pacientes e o financeiro leem", () => {
    for (const rota of ["auth.me", "therapists.me", "patients.list", "appointments.list", "assinatura.minha", "me.avisosPorEmail", "me.contato", "listaDeEspera.listar", "ferias.listar", "indicacao.minha"]) {
      expect(respostaDaDemonstracao(rota, undefined), rota).not.toBeNull();
    }
    // Financeiro > "Gerar arquivo do mês": as consultas pagas do ano, sem CPF (a tela pede).
    const recibos = respostaDaDemonstracao("appointments.recibosParaReceitaSaude", { ano: new Date().getFullYear() }) as { cpf: string | null }[];
    expect(Array.isArray(recibos)).toBe(true);
    expect(recibos.every((r) => r.cpf === null)).toBe(true);
    expect(respostaDaDemonstracao("patients.get", { id: 101 })).toMatchObject({ id: 101, firstName: "Ana Beatriz" });
    expect(respostaDaDemonstracao("patients.get", { id: 999 })).toBeNull();
  });

  it("a Luma: histórico vazio no formato da API e aviso em vez de falha ao enviar", () => {
    // A tela faz `data.messages.flatMap`: com [] ela quebrava ao escolher o paciente.
    expect(respostaDaDemonstracao("ai.history", { patientId: 101 })).toEqual({ conversationId: undefined, messages: [] });
    const luma = readFileSync(new URL("../client/src/pages/Luma.tsx", import.meta.url), "utf8");
    expect(luma).toMatch(/content: emDemonstracao\(\)\s*\? "Nesta demonstração eu não respondo/);
  });

  it("a conta da demonstração é psicóloga com aparelho liberado", () => {
    expect(respostaDaDemonstracao("auth.me", undefined)).toMatchObject({ role: "therapist", aparelhoVerificado: true, cadastroPendente: false });
  });

  it("a agenda tem consulta hoje, pagamento pendente e Pix avisado, em ordem", () => {
    const agenda = respostaDaDemonstracao("appointments.list", undefined) as { scheduledAt: Date; paid: boolean; pagamentoInformadoEm: Date | null; status: string }[];
    const hoje = new Date().toDateString();
    expect(agenda.some((a) => new Date(a.scheduledAt).toDateString() === hoje)).toBe(true);
    expect(agenda.some((a) => !a.paid && a.status === "completed")).toBe(true);
    expect(agenda.some((a) => a.pagamentoInformadoEm)).toBe(true);
    expect(agenda.map((a) => +new Date(a.scheduledAt))).toEqual([...agenda.map((a) => +new Date(a.scheduledAt))].sort((x, y) => x - y));
  });

  it("o cliente só troca o link HTTP pelo da demonstração quando a aba está marcada", () => {
    const main = readFileSync(new URL("../client/src/main.tsx", import.meta.url), "utf8");
    expect(main).toMatch(/links: emDemonstracao\(\) \? \[linkDaDemonstracao\] : \[/);
    const link = readFileSync(new URL("../client/src/lib/demonstracao.ts", import.meta.url), "utf8");
    // Toda gravação fora da lista silenciosa é recusada.
    expect(link).toContain('op.type === "mutation" && !SILENCIOSAS.has(op.path)');
  });
});
