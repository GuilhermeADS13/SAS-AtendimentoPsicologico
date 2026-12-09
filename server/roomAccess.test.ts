import { describe, it, expect } from "vitest";
import { pacienteDoUsuario, resolverAcessoSala, salaDisponivel } from "./roomAccess";

describe("validade da sala de vídeo", () => {
  const scheduledAt = new Date("2026-11-03T20:00:00Z");
  const consulta = { status: "scheduled", scheduledAt, duration: 60 };
  const em = (iso: string) => new Date(iso);

  it("o paciente entra antes e durante a consulta", () => {
    expect(salaDisponivel(consulta, "patient", em("2026-11-03T19:50:00Z"))).toBe(true);
    expect(salaDisponivel(consulta, "patient", em("2026-11-03T20:30:00Z"))).toBe(true);
  });

  it("a sala aguenta a queda de conexão depois do fim previsto, mas não para sempre", () => {
    expect(salaDisponivel({ ...consulta, status: "completed" }, "patient", em("2026-11-03T22:59:00Z"))).toBe(true);
    expect(salaDisponivel(consulta, "patient", em("2026-11-03T23:01:00Z"))).toBe(false);
    expect(salaDisponivel(consulta, "patient", em("2027-02-01T20:00:00Z"))).toBe(false);
  });

  it("consulta cancelada não abre para ninguém", () => {
    const cancelada = { ...consulta, status: "cancelled" };
    expect(salaDisponivel(cancelada, "patient", em("2026-11-03T20:00:00Z"))).toBe(false);
    expect(salaDisponivel(cancelada, "therapist", em("2026-11-03T20:00:00Z"))).toBe(false);
  });

  it("a psicóloga segue entrando em consulta passada", () => {
    expect(salaDisponivel(consulta, "therapist", em("2027-02-01T20:00:00Z"))).toBe(true);
  });
});

/**
 * A regra de acesso à sala é a barreira da videochamada (sinalização e presença).
 * Aqui garantimos o caminho determinístico: um `roomId` fora do formato
 * `apt<id>-<token>` é recusado ANTES de qualquer consulta — nada de mandar lixo
 * para o banco. A autorização completa (token certo + ser dono/paciente) depende
 * do banco e é exercida pelo E2E de segurança da sinalização.
 */

// Um "db" que explode se for tocado: se algum roomId malformado escapar do
// parsing e chegar a uma query, o teste falha em vez de passar despercebido.
const dbProibido = new Proxy(
  {},
  {
    get() {
      throw new Error("resolverAcessoSala tocou o banco com um roomId inválido");
    },
  },
);

describe("resolverAcessoSala — parsing do roomId", () => {
  const user = { id: 1, email: "paciente@example.com" };

  it("recusa roomId fora do formato apt<id>-<token>, sem tocar o banco", async () => {
    const invalidos = ["", "lixo", "apt", "apt-token", "aptX-token", "12-token", "apt5", "sala/../etc"];
    for (const roomId of invalidos) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      expect(await resolverAcessoSala(dbProibido as any, user, roomId)).toBeNull();
    }
  });
});

/**
 * Desde a auditoria de 07/12/2026 (item 5) o vínculo só fecha quando o paciente
 * aceita o convite (aceitarConvite, testado contra o Postgres em
 * vinculo.integration.test.ts). Ler a ficha não grava nada: antes, o primeiro
 * acesso ligava a ficha sozinho, sem ele saber.
 */
describe("pacienteDoUsuario só lê", () => {
  it("devolve a ficha ligada à conta e nunca grava", async () => {
    const ficha = { id: 9, status: "active", userId: 42 };
    const chain = { from: () => chain, where: () => chain, limit: () => Promise.resolve([ficha]) };
    const db = {
      select: () => chain,
      update: () => {
        throw new Error("pacienteDoUsuario não pode gravar");
      },
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(await pacienteDoUsuario(db as any, { id: 42, email: "paciente@example.com" })).toBe(ficha);
  });

  it("sem ficha ligada, devolve null mesmo havendo convite pelo e-mail", async () => {
    const chain = { from: () => chain, where: () => chain, limit: () => Promise.resolve([]) };
    const db = {
      select: () => chain,
      update: () => {
        throw new Error("pacienteDoUsuario não pode gravar");
      },
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(await pacienteDoUsuario(db as any, { id: 42, email: "paciente@example.com" })).toBeNull();
  });
});
