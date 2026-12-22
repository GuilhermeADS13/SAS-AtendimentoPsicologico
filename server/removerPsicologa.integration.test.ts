/**
 * "Remover psicóloga" contra o Postgres real: o que é apagado, o que fica guardado
 * (prontuário, CFP 001/2009) e o que não pode ser tocado (outra psicóloga, conta do paciente).
 *
 * Só roda com RUN_INTEGRATION=true e DATABASE_URL (CI ou Postgres de teste).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import type { User } from "../drizzle/schema";
import type { TrpcContext } from "./_core/context";
import { registrarPedidoDoCadastro } from "./pedidoProfissional";
import { appRouter } from "./routers";

const RUN = process.env.RUN_INTEGRATION === "true" && Boolean(process.env.DATABASE_URL);
const ID = { ADMIN: 991701, ANA: 991702, OUTRA: 991703, PAC: 991704 } as const;
const DIA = 24 * 60 * 60 * 1000;

describe.runIf(RUN)("remover psicóloga (Postgres real)", () => {
  let sql: ReturnType<typeof postgres>;
  let ana: number;
  let outra: number;

  const chamar = (id: number, role: "admin" | "therapist") =>
    appRouter.createCaller({
      user: { id, openId: `dev:rem-${id}`, email: `rem-${id}@teste.local`, name: "X", loginMethod: "test", role,
        createdAt: new Date(), updatedAt: new Date(), lastSignedIn: new Date() },
      aparelhoVerificado: true,
      req: { protocol: "https", headers: {}, ip: "127.0.0.1", socket: {} },
      res: { clearCookie: () => {}, cookie: () => {} },
    } as unknown as TrpcContext).admin;
  const remover = (therapistId: number) => chamar(ID.ADMIN, "admin").removerPsicologa({ therapistId, confirmacao: "REMOVER" });

  async function paciente(therapistId: number, nome: string, userId: number | null = null) {
    const [p] = await sql`insert into patients ("therapistId", "firstName", "lastName", email, status, "userId")
      values (${therapistId}, ${nome}, 'Teste', ${`${nome}-${therapistId}@teste.local`}, 'active', ${userId}) returning id`;
    return p.id as number;
  }
  async function consulta(therapistId: number, patientId: number, quando: number, status = "scheduled") {
    const [a] = await sql`insert into appointments ("therapistId", "patientId", "scheduledAt", status)
      values (${therapistId}, ${patientId}, ${new Date(Date.now() + quando)}, ${status}) returning id`;
    return a.id as number;
  }
  const existe = async (id: number) => (await sql`select status from patients where id = ${id}`)[0]?.status ?? null;

  async function limpar() {
    const ids = Object.values(ID);
    const ts = (await sql`select id from therapists where "userId" in ${sql(ids)}`).map((t) => t.id as number);
    if (ts.length) {
      const cs = (await sql`select id from appointments where "therapistId" in ${sql(ts)}`).map((c) => c.id as number);
      if (cs.length) await sql`delete from notifications where "appointmentId" in ${sql(cs)}`;
      for (const t of ["sessionNotes", "sessions", "videoCalls", "chatMessages", "appointments", "patients"]) {
        await sql`delete from ${sql(t)} where "therapistId" in ${sql(ts)}`;
      }
      await sql`delete from assinaturas where "therapistId" in ${sql(ts)}`;
      await sql`delete from therapists where id in ${sql(ts)}`;
    }
    await sql`delete from assinaturas where crp = '99917'`;
    await sql`delete from "aiMessages" where "conversationId" in (select id from "aiConversations" where "userId" in ${sql(ids)})`;
    await sql`delete from "aiConversations" where "userId" in ${sql(ids)}`;
    await sql`delete from "therapistRequests" where "userId" in ${sql(ids)}`;
    await sql`delete from users where id in ${sql(ids)}`;
  }

  beforeAll(() => {
    sql = postgres(process.env.DATABASE_URL as string, { prepare: false, max: 1 });
  });
  beforeEach(async () => {
    await limpar();
    for (const [id, role] of [[ID.ADMIN, "admin"], [ID.ANA, "therapist"], [ID.OUTRA, "therapist"], [ID.PAC, "user"]] as const) {
      await sql`insert into users (id, "openId", name, email, role)
        values (${id}, ${`dev:rem-${id}`}, ${`Rem ${id}`}, ${`rem-${id}@teste.local`}, ${role})`;
    }
    ana = (await sql`insert into therapists ("userId", crp, bio, "naBusca") values (${ID.ANA}, '99/917', 'minha bio', true) returning id`)[0].id;
    outra = (await sql`insert into therapists ("userId", crp) values (${ID.OUTRA}, '99/918') returning id`)[0].id;
    await sql`insert into assinaturas ("therapistId", crp) values (${ana}, '99917')`;
    await sql`insert into "therapistRequests" ("userId", "fullName", crp, status) values (${ID.ANA}, 'Ana', '99/917', 'approved')`;
  });
  afterAll(async () => {
    if (!sql) return;
    await limpar();
    await sql.end();
  });

  it("guarda o prontuário, apaga o resto e não toca na outra psicóloga nem na conta do paciente", async () => {
    const comNota = await paciente(ana, "ComNota", ID.PAC);
    const passada = await consulta(ana, comNota, -3 * DIA, "completed");
    const futura = await consulta(ana, comNota, 3 * DIA);
    await sql`insert into "sessionNotes" ("sessionId", "appointmentId", "patientId", "therapistId", notes) values (0, ${passada}, ${comNota}, ${ana}, 'nota')`;
    const semNada = await paciente(ana, "SemNada");
    const futuraSemNada = await consulta(ana, semNada, 4 * DIA);
    // Atendeu e esqueceu de marcar: na dúvida, guarda.
    const esquecida = await paciente(ana, "Esquecida");
    await consulta(ana, esquecida, -2 * DIA);
    // Só a ficha clínica preenchida, sem consulta: também é prontuário.
    const soFicha = await paciente(ana, "SoFicha");
    await sql`update patients set "initialDemand" = 'queixa' where id = ${soFicha}`;
    const alheia = await paciente(outra, "Alheia");
    const conversas = await sql`insert into "aiConversations" ("userId", "therapistId", "patientId")
      values (${ID.ANA}, ${ana}, null), (${ID.ANA}, ${ana}, ${comNota}) returning id, "patientId"`;

    expect(await chamar(ID.ADMIN, "admin").previaDaRemocao({ therapistId: ana })).toMatchObject({
      pacientesArquivados: 3, pacientesApagados: 1, consultasCanceladas: 2,
    });
    expect(await remover(ana)).toMatchObject({ pacientesArquivados: 3, pacientesApagados: 1, contaApagada: false });

    expect(await existe(semNada)).toBeNull();
    expect(await sql`select id from appointments where id = ${futuraSemNada}`).toHaveLength(0);
    for (const id of [comNota, esquecida, soFicha]) expect(await existe(id)).toBe("archived");
    expect(await sql`select id from "sessionNotes" where "patientId" = ${comNota}`).toHaveLength(1);
    expect((await sql`select status from appointments where id = ${futura}`)[0].status).toBe("cancelled");
    expect((await sql`select status from appointments where id = ${passada}`)[0].status).toBe("completed");
    expect(await existe(alheia)).toBe("active");
    expect((await sql`select role from users where id = ${ID.PAC}`)[0].role).toBe("user");
    expect((await sql`select role from users where id = ${ID.OUTRA}`)[0].role).toBe("therapist");

    expect((await sql`select role from users where id = ${ID.ANA}`)[0].role).toBe("user");
    expect((await sql`select crp, bio, "naBusca" from therapists where id = ${ana}`)[0]).toMatchObject({ crp: "99/917", bio: null, naBusca: false });
    const restantes = await sql`select id from "aiConversations" where "userId" = ${ID.ANA}`;
    expect(restantes.map((c) => c.id)).toEqual([conversas.find((c) => c.patientId === comNota)?.id]);
    // O CRP continua registrado: conta nova com ele não ganha outro teste grátis.
    expect((await sql`select "therapistId" from assinaturas where crp = '99917'`)[0].therapistId).toBeNull();
  });

  it("some das solicitações e das assinaturas, e um login ainda válido não recria o pedido", async () => {
    const p = await paciente(ana, "ComConsulta");
    await consulta(ana, p, -DIA, "completed");
    await remover(ana);
    const admin = chamar(ID.ADMIN, "admin");
    expect((await admin.therapistRequests()).some((r) => r.userId === ID.ANA)).toBe(false);
    expect((await admin.assinaturas()).some((a) => a.therapistId === ana)).toBe(false);
    expect((await admin.assinaturas()).some((a) => a.therapistId === outra)).toBe(true);
    const [u] = await sql`select * from users where id = ${ID.ANA}`;
    await registrarPedidoDoCadastro(u as unknown as User, "99/917");
    expect(await sql`select id from "therapistRequests" where "userId" = ${ID.ANA}`).toHaveLength(0);
    await expect(remover(ana)).rejects.toThrow(/já foi removida/);
  });

  it("removida com prontuário guardado não vira \"conta de paciente sem psicóloga\" no verificador", async () => {
    const p = await paciente(ana, "ComConsulta");
    await consulta(ana, p, -DIA, "completed");
    await remover(ana);
    // A regra só olha contas com mais de 7 dias.
    await sql`update users set "createdAt" = now() - interval '30 days' where id = ${ID.ANA}`;
    const r = await chamar(ID.ADMIN, "admin").verificarContas();
    expect(r?.achados.filter((a) => a.id === `conta_sem_psicologa:${ID.ANA}`)).toEqual([]);
  });

  it("sem nenhum prontuário, a conta sai por inteiro", async () => {
    await paciente(ana, "SemNada");
    expect(await remover(ana)).toMatchObject({ contaApagada: true, pacientesApagados: 1, pacientesArquivados: 0 });
    expect(await sql`select id from users where id = ${ID.ANA}`).toHaveLength(0);
    expect(await sql`select id from therapists where id = ${ana}`).toHaveLength(0);
  });

  it("quem também é paciente de outra continua com a conta, só como paciente", async () => {
    const ficha = await paciente(outra, "AnaPaciente", ID.ANA);
    expect(await remover(ana)).toMatchObject({ contaApagada: false, continuaPaciente: true });
    expect((await sql`select role from users where id = ${ID.ANA}`)[0].role).toBe("user");
    expect((await sql`select "userId", status from patients where id = ${ficha}`)[0]).toMatchObject({ userId: ID.ANA, status: "active" });
  });

  it("não remove admin e não aceita quem não é admin", async () => {
    const doAdmin = (await sql`insert into therapists ("userId", crp) values (${ID.ADMIN}, '99/919') returning id`)[0].id as number;
    await expect(remover(doAdmin)).rejects.toThrow(/admin/);
    await expect(chamar(ID.ANA, "therapist").removerPsicologa({ therapistId: outra, confirmacao: "REMOVER" })).rejects.toThrow();
    expect((await sql`select role from users where id = ${ID.OUTRA}`)[0].role).toBe("therapist");
  });
});
