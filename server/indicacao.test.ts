/**
 * Indique uma colega (shared/indicacao.ts e server/indicacao.ts), sem banco. A contagem
 * e a lista do suporte, contra o Postgres, estão em indicacao.integration.test.ts.
 */
import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.DATABASE_URL = "";
});

import { ORIGEM_REGEX } from "../shared/entradaNoSite";
import { linkDeIndicacao, mensagemDeIndicacao, origemDeIndicacao, quemIndicou, telaDeIndicacao } from "../shared/indicacao";
import { appRouter } from "./routers";
import type { TrpcContext } from "./_core/context";

describe("código e link da indicação", () => {
  it("o código é o id da conta em base 36 e volta para o id", () => {
    expect(origemDeIndicacao(12345)).toBe("ind-9ix");
    expect(quemIndicou("ind-9ix")).toBe(12345);
  });

  it("cabe na regra das origens do cadastro, mesmo com id grande", () => {
    expect(ORIGEM_REGEX.test(origemDeIndicacao(1))).toBe(true);
    expect(ORIGEM_REGEX.test(origemDeIndicacao(2 ** 31))).toBe(true);
  });

  it("outras origens não são indicação", () => {
    for (const origem of ["instagram", "indicacao-cibelle", "ind-", "ind-ABC", "ind-0", "ind-a-b", null, undefined]) {
      expect(quemIndicou(origem), String(origem)).toBeNull();
    }
  });

  it("link do cadastro de psicóloga com a origem, e a mensagem com o link", () => {
    const link = linkDeIndicacao("https://vozinterior.app.br/", "ind-9ix");
    expect(link).toBe("https://vozinterior.app.br/login?criar=psicologa&origem=ind-9ix");
    const mensagem = mensagemDeIndicacao(link);
    expect(mensagem).toContain(link);
    expect(mensagem).toContain("1 mês grátis");
  });
});

describe("rotas da indicação, sem banco", () => {
  const conta = (role: "therapist" | "admin" | "user"): TrpcContext =>
    ({
      user: {
        id: 12345, openId: "sb:indica", email: "indica@exemplo.com", name: "Psi", loginMethod: "supabase",
        role, createdAt: new Date(), updatedAt: new Date(), lastSignedIn: new Date(),
      },
      aparelhoVerificado: true,
      req: { protocol: "https", headers: {} } as TrpcContext["req"],
      res: { clearCookie: () => {} } as TrpcContext["res"],
    }) as TrpcContext;

  it("a psicóloga recebe o código dela; sem banco, sem contagem", async () => {
    expect(await appRouter.createCaller(conta("therapist")).indicacao.minha()).toEqual({ origem: "ind-9ix", contagem: null });
  });

  it("a lista é só do suporte; sem banco, vem null", async () => {
    expect(await appRouter.createCaller(conta("admin")).admin.indicacoes()).toBeNull();
    await expect(appRouter.createCaller(conta("therapist")).admin.indicacoes()).rejects.toThrow();
    await expect(appRouter.createCaller(conta("user")).indicacao.minha()).rejects.toThrow();
  });

  it("dar o mês é só do suporte; sem banco, não lança nada", async () => {
    await expect(appRouter.createCaller(conta("therapist")).admin.darMesDaIndicacao({ userId: 7 })).rejects.toThrow(/admin|permiss|FORBIDDEN|acesso/i);
    await expect(appRouter.createCaller(conta("admin")).admin.darMesDaIndicacao({ userId: 7 })).rejects.toThrow(/Database not available/);
  });
});

describe("página Indique: carregando, erro e nova tentativa (relatório de 07/12/2026)", () => {
  const base = "https://exemplo.app";

  it("o link sai do id da conta, sem esperar o servidor (é o mesmo que o servidor devolve)", () => {
    const t = telaDeIndicacao(base, { userId: 42, resposta: undefined, erro: false });
    expect(t.link).toBe(linkDeIndicacao(base, origemDeIndicacao(42)));
    expect(t.linkEstado).toBe("pronto");
    expect(t.contagemEstado).toBe("carregando");
  });

  it("servidor fora do ar: o link continua pronto e a contagem vira aviso com nova tentativa", () => {
    const t = telaDeIndicacao(base, { userId: 42, resposta: undefined, erro: true });
    expect(t.linkEstado).toBe("pronto");
    expect(t.contagemEstado).toBe("erro");
  });

  it("sem a conta e com erro: mostra erro, não 'Carregando seu link…' para sempre", () => {
    expect(telaDeIndicacao(base, { userId: null, resposta: undefined, erro: true })).toMatchObject({ link: null, linkEstado: "erro" });
    expect(telaDeIndicacao(base, { userId: null, resposta: undefined, erro: false }).linkEstado).toBe("carregando");
  });

  it("o servidor respondeu mas não conseguiu contar (contagem null): aviso, não silêncio", () => {
    const t = telaDeIndicacao(base, { userId: 42, resposta: { origem: origemDeIndicacao(42), contagem: null }, erro: false });
    expect(t.contagemEstado).toBe("erro");
    const ok = telaDeIndicacao(base, { userId: 42, resposta: { origem: origemDeIndicacao(42), contagem: { criaram: 1, assinaram: 0 } }, erro: false });
    expect(ok).toMatchObject({ contagemEstado: "pronta", contagem: { criaram: 1, assinaram: 0 } });
  });
});
