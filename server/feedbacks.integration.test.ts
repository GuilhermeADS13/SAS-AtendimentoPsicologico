/**
 * Feedback das assinantes e avisos periódicos do admin (pedido de 17/12/2026), contra o
 * Postgres real: a psicóloga manda, o paciente não; o limite por dia; só o admin lê e
 * marca como lido; a exportação de dados leva os feedbacks; e cada aviso do Telegram
 * sai uma vez só, voltando a tentar se o envio falhou.
 *
 * O Telegram é de mentira. As datas dos avisos ficam em 2031 para não esbarrar nas
 * marcas de verdade do banco local.
 *
 * Só roda com RUN_INTEGRATION=true e DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const telegram = vi.hoisted(() => ({ enviar: vi.fn(async (_texto: string) => true) }));
vi.mock("./telegram", () => ({ enviarTelegram: telegram.enviar }));

import postgres from "postgres";
import { appRouter } from "./routers";
import type { TrpcContext } from "./_core/context";
import { getDb } from "./db";
import { rodarAvisosDoAdmin } from "./avisosDoAdmin";

const RUN = process.env.RUN_INTEGRATION === "true" && Boolean(process.env.DATABASE_URL);
const ID = { PSI: 990901, ADM: 990902, PAC: 990903 } as const;
const email = (id: number) => `feedback-${id}@teste.local`;
/** "AAAA-MM-DD HH:MM" de Brasília → instante. */
const br = (quando: string) => new Date(`${quando.replace(" ", "T")}:00-03:00`);

function ctx(userId: number, role: "therapist" | "admin" | "user"): TrpcContext {
  return {
    user: {
      id: userId, openId: `sb:feedback-${userId}`, email: email(userId), name: `Feedback ${userId}`,
      loginMethod: "test", role, createdAt: new Date(), updatedAt: new Date(), lastSignedIn: new Date(),
    },
    aparelhoVerificado: true,
    req: { protocol: "https", headers: {}, ip: "127.0.0.1", socket: {} } as unknown as TrpcContext["req"],
    res: { clearCookie: () => {}, cookie: () => {} } as unknown as TrpcContext["res"],
  } as TrpcContext;
}

describe.runIf(RUN)("feedback das assinantes e avisos do admin (Postgres real)", () => {
  let sql: ReturnType<typeof postgres>;
  const psi = appRouter.createCaller(ctx(ID.PSI, "therapist"));
  const adm = appRouter.createCaller(ctx(ID.ADM, "admin"));
  const pac = appRouter.createCaller(ctx(ID.PAC, "user"));

  async function limpar() {
    await sql`delete from feedbacks where "userId" in ${sql(Object.values(ID))}`;
    await sql`delete from "avisosDoAdmin" where chave like '%2031-%'`;
    await sql`delete from users where id in ${sql(Object.values(ID))}`;
  }

  beforeAll(async () => {
    sql = postgres(process.env.DATABASE_URL as string, { prepare: false, max: 1 });
    await limpar();
    for (const [id, role] of [[ID.PSI, "therapist"], [ID.ADM, "admin"], [ID.PAC, "user"]] as const) {
      await sql`insert into users (id, "openId", name, email, role)
                values (${id}, ${`sb:feedback-${id}`}, ${`Feedback ${id}`}, ${email(id)}, ${role})`;
    }
  });

  afterAll(async () => {
    await limpar();
    await sql.end();
  });

  beforeEach(() => {
    telegram.enviar.mockReset();
    telegram.enviar.mockResolvedValue(true);
  });

  it("a psicóloga manda feedback; o paciente e o texto curto demais, não", async () => {
    await expect(psi.feedbacks.enviar({ tipo: "sugestao", texto: "  Seria ótimo ter lembrete por WhatsApp.  " })).resolves.toEqual({ success: true });
    const [f] = await sql`select tipo, texto, "lidoEm" from feedbacks where "userId" = ${ID.PSI}`;
    expect(f).toMatchObject({ tipo: "sugestao", texto: "Seria ótimo ter lembrete por WhatsApp.", lidoEm: null });

    await expect(pac.feedbacks.enviar({ tipo: "elogio", texto: "Gostei muito do app" })).rejects.toThrow(/restrito/i);
    await expect(psi.feedbacks.enviar({ tipo: "problema", texto: "oi" })).rejects.toThrow();
  });

  it("segura o sexto feedback do dia", async () => {
    for (let i = 0; i < 4; i++) await psi.feedbacks.enviar({ tipo: "problema", texto: `Problema número ${i + 2}` });
    await expect(psi.feedbacks.enviar({ tipo: "problema", texto: "Mais um problema" })).rejects.toThrow(/5 feedbacks hoje/);
  });

  it("só o admin lista e marca como lido, e a exportação de dados leva os feedbacks", async () => {
    await expect(psi.feedbacks.listar()).rejects.toThrow();
    const lista = (await adm.feedbacks.listar()).filter((f) => f.email === email(ID.PSI));
    expect(lista).toHaveLength(5);
    expect(lista[0]).toMatchObject({ nome: `Feedback ${ID.PSI}`, lidoEm: null });

    await adm.feedbacks.marcarLido({ id: lista[0].id, lido: true });
    expect((await adm.feedbacks.listar()).find((f) => f.id === lista[0].id)?.lidoEm).toBeInstanceOf(Date);
    await adm.feedbacks.marcarLido({ id: lista[0].id, lido: false });
    expect((await adm.feedbacks.listar()).find((f) => f.id === lista[0].id)?.lidoEm).toBeNull();
    await expect(psi.feedbacks.marcarLido({ id: lista[0].id, lido: true })).rejects.toThrow();

    const dados = (await psi.me.exportarMeusDados()) as { feedbacksEnviados?: { tipo: string; texto: string }[] };
    expect(dados.feedbacksEnviados).toHaveLength(5);
    expect(dados.feedbacksEnviados?.[0]).toMatchObject({ tipo: "sugestao", texto: "Seria ótimo ter lembrete por WhatsApp." });
  });

  it("o verificador da semana sai uma vez só", async () => {
    const db = await getDb();
    if (!db) throw new Error("sem banco");
    const segunda = br("2031-03-03 10:00");
    const primeira = await rodarAvisosDoAdmin(db, segunda);
    const [marca] = await sql`select chave from "avisosDoAdmin" where chave = 'verificador:2031-03-03'`;
    expect(marca).toBeTruthy();
    if (primeira.length) {
      expect(primeira).toEqual(["verificador:2031-03-03"]);
      expect(telegram.enviar.mock.calls[0][0]).toMatch(/^Verificador semanal do VozInterior\n[\s\S]*\nConfira: .*\/solicitacoes$/);
    }
    telegram.enviar.mockClear();
    expect(await rodarAvisosDoAdmin(db, br("2031-03-04 18:00"))).toEqual([]);
    expect(telegram.enviar).not.toHaveBeenCalled();
  });

  it("o lembrete do dia 5 conta os feedbacks do mês anterior e tenta de novo se falhar", async () => {
    const db = await getDb();
    if (!db) throw new Error("sem banco");
    // Só o aviso do mês nestes testes: as semanas já ficam marcadas.
    await sql`insert into "avisosDoAdmin" (chave) values ('verificador:2031-03-31'), ('verificador:2031-05-05') on conflict do nothing`;
    await sql`insert into feedbacks ("userId", tipo, texto, "createdAt") values
              (${ID.PSI}, 'elogio', 'Março', ${br("2031-03-15 10:00")}),
              (${ID.PSI}, 'elogio', 'Abril', ${br("2031-04-01 00:30")})`;

    expect(await rodarAvisosDoAdmin(db, br("2031-04-05 09:30"))).toEqual(["feedbacks:2031-04"]);
    const texto = telegram.enviar.mock.calls[0][0];
    expect(texto).toMatch(/Em março chegou 1; \d+ ainda sem ler\. Abra: .*\/feedbacks$/);
    expect(texto).not.toMatch(/feedback-990901|Feedback 990901|Março/);

    // Falhou o envio: a marca sai e o próximo ciclo manda.
    telegram.enviar.mockRejectedValueOnce(new Error("Telegram respondeu 502"));
    expect(await rodarAvisosDoAdmin(db, br("2031-05-05 09:30"))).toEqual([]);
    expect(await sql`select 1 from "avisosDoAdmin" where chave = 'feedbacks:2031-05'`).toHaveLength(0);
    expect(await rodarAvisosDoAdmin(db, br("2031-05-05 09:45"))).toEqual(["feedbacks:2031-05"]);
    expect(telegram.enviar.mock.calls.at(-1)?.[0]).toMatch(/Em abril chegou 1;/);
  });
});
