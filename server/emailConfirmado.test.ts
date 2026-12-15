/**
 * emailConfirmado (revisão de 15/12/2026): o convite do paciente só vale se a conta do
 * Supabase tem ESTE e-mail confirmado. Antes bastava ter algum e-mail confirmado, e a
 * resposta ficava guardada para sempre.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const supabase = vi.hoisted(() => ({
  conta: { email: "paula@teste.local", email_confirmed_at: "2026-12-01T00:00:00Z" } as { email: string; email_confirmed_at: string | null },
  chamadas: 0,
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: {
      admin: {
        getUserById: async () => {
          supabase.chamadas++;
          return { data: { user: { ...supabase.conta } }, error: null };
        },
      },
    },
  }),
}));

describe("emailConfirmado", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("SUPABASE_URL", "https://exemplo.supabase.co");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "chave-de-teste");
    supabase.conta = { email: "paula@teste.local", email_confirmed_at: "2026-12-01T00:00:00Z" };
    supabase.chamadas = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("aceita o e-mail confirmado da conta, sem diferença de maiúscula ou espaço", async () => {
    const { emailConfirmado } = await import("./supabaseAdmin");
    expect(await emailConfirmado("sb:uid-1", "  Paula@Teste.local ")).toBe(true);
  });

  it("recusa quando o e-mail confirmado da conta é outro", async () => {
    const { emailConfirmado } = await import("./supabaseAdmin");
    expect(await emailConfirmado("sb:uid-1", "outra@teste.local")).toBe(false);
  });

  it("recusa e-mail não confirmado, conta fora do Supabase e serviço sem chave", async () => {
    supabase.conta.email_confirmed_at = null;
    const { emailConfirmado } = await import("./supabaseAdmin");
    expect(await emailConfirmado("sb:uid-1", "paula@teste.local")).toBe(false);
    expect(await emailConfirmado("manus:uid-1", "paula@teste.local")).toBe(false);
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    supabase.conta.email_confirmed_at = "2026-12-01T00:00:00Z";
    expect(await emailConfirmado("sb:uid-2", "paula@teste.local")).toBe(false);
  });

  it("guarda a resposta por 10 minutos, por conta e e-mail", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { emailConfirmado } = await import("./supabaseAdmin");
    expect(await emailConfirmado("sb:uid-1", "paula@teste.local")).toBe(true);
    // Trocou de e-mail: o guardado é só do par antigo, o novo pergunta de novo.
    supabase.conta.email = "nova@teste.local";
    expect(await emailConfirmado("sb:uid-1", "paula@teste.local")).toBe(true);
    expect(supabase.chamadas).toBe(1);
    vi.advanceTimersByTime(10 * 60_000 + 1);
    expect(await emailConfirmado("sb:uid-1", "paula@teste.local")).toBe(false);
    expect(supabase.chamadas).toBe(2);
  });
});
