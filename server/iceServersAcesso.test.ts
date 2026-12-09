import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";

/**
 * Auditoria de 07/12/2026, item 11: as credenciais TURN iam para qualquer conta
 * logada. Agora só para quem tem acesso aprovado à sala pedida.
 */
const acesso = vi.hoisted(() => ({ resolver: vi.fn() }));
vi.mock("./db", async (original) => ({ ...(await original<typeof import("./db")>()), getDb: async () => ({}) }));
vi.mock("./roomAccess", async (original) => ({
  ...(await original<typeof import("./roomAccess")>()),
  resolverAcessoSala: acesso.resolver,
}));

const { appRouter } = await import("./routers");
const { limparCacheTurn } = await import("./turn");

function contexto(): TrpcContext {
  return {
    user: {
      id: 1, openId: "sb:teste", email: "p@example.com", name: "P", loginMethod: "supabase",
      role: "user", createdAt: new Date(), updatedAt: new Date(), lastSignedIn: new Date(),
    },
    req: { protocol: "https", headers: {} } as TrpcContext["req"],
    res: { clearCookie: () => {} } as TrpcContext["res"],
  };
}

const temTurn = (servers: { urls: string | string[] }[]) => servers.some(s => JSON.stringify(s.urls).includes("turn:"));

describe("credenciais TURN só para quem está na sala", () => {
  beforeEach(() => {
    vi.stubEnv("METERED_DOMAIN", "exemplo.metered.live");
    vi.stubEnv("METERED_API_KEY", "chave-de-teste");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [{ urls: "turn:teste.metered.live:80", username: "abc", credential: "xyz" }],
    }));
  });
  afterEach(() => {
    limparCacheTurn();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    acesso.resolver.mockReset();
  });

  it("sem acesso à sala, recebe só o STUN público", async () => {
    acesso.resolver.mockResolvedValue(null);
    const { iceServers } = await appRouter.createCaller(contexto()).videoCalls.iceServers({ roomId: "apt1-alheia" });
    expect(temTurn(iceServers)).toBe(false);
    expect(acesso.resolver).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: 1 }), "apt1-alheia");
  });

  it("com acesso aprovado, recebe o TURN", async () => {
    acesso.resolver.mockResolvedValue({ role: "patient", appointmentId: 1, patientId: 2, scheduledAt: new Date(), duration: 50 });
    const { iceServers } = await appRouter.createCaller(contexto()).videoCalls.iceServers({ roomId: "apt1-dele" });
    expect(temTurn(iceServers)).toBe(true);
  });
});
