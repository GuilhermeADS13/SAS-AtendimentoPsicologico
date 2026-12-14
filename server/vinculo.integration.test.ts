/**
 * Aceite do vínculo (auditoria de 07/12/2026, item 5), contra o Postgres real:
 * a ficha que a psicóloga cadastra pelo e-mail só se liga à conta quando o
 * paciente aceita; ele pode dizer "Não sou paciente dela" e encerrar o vínculo
 * depois; ficha antiga encerrada não bloqueia o convite de outra psicóloga.
 *
 * - A e B: psicólogas.  P: paciente convidado.  X: outra conta (tenta aceitar o convite alheio).
 *
 * Só roda com RUN_INTEGRATION=true e DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// O e-mail confirmado vem do Supabase (admin) e o convite sai pela Brevo: aqui os dois
// são de mentira, para o teste não depender de conta nem mandar e-mail de verdade.
const conta = vi.hoisted(() => ({ confirmado: true }));
vi.mock("./supabaseAdmin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./supabaseAdmin")>()),
  emailConfirmado: async () => conta.confirmado,
}));
vi.mock("./mailer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./mailer")>()),
  sendEmail: async () => true,
}));
import postgres from "postgres";
import { appRouter } from "./routers";
import type { TrpcContext } from "./_core/context";
import { getDb } from "./db";
import { criarAssinaturaNaAprovacao } from "./assinaturas";
import { generoDeQuemAtende } from "./roomAccess";

const RUN = process.env.RUN_INTEGRATION === "true" && Boolean(process.env.DATABASE_URL);
const ID = { A: 990801, B: 990802, P: 990803, X: 990804 } as const;
const email = (id: number) => `vinculo-${id}@teste.local`;

function ctx(userId: number, role: "therapist" | "user" = "user"): TrpcContext {
  return {
    user: {
      id: userId, openId: `sb:vinculo-${userId}`, email: email(userId), name: `Pessoa ${userId}`,
      loginMethod: "test", role, createdAt: new Date(), updatedAt: new Date(), lastSignedIn: new Date(),
    },
    aparelhoVerificado: true,
    req: { protocol: "https", headers: {}, ip: "127.0.0.1", socket: {} } as unknown as TrpcContext["req"],
    res: { clearCookie: () => {}, cookie: () => {} } as unknown as TrpcContext["res"],
  } as TrpcContext;
}

describe.runIf(RUN)("aceite do vínculo paciente ↔ psicóloga (Postgres real)", () => {
  let sql: ReturnType<typeof postgres>;
  const a = appRouter.createCaller(ctx(ID.A, "therapist"));
  const b = appRouter.createCaller(ctx(ID.B, "therapist"));
  const p = appRouter.createCaller(ctx(ID.P));
  const x = appRouter.createCaller(ctx(ID.X));
  const t = { A: 0, B: 0 };
  let fichaDaA = 0;

  async function limpar() {
    for (const userId of [ID.A, ID.B]) {
      const [ter] = await sql`select id from therapists where "userId" = ${userId}`;
      if (!ter) continue;
      await sql`delete from notifications where "appointmentId" in (select id from appointments where "therapistId" = ${ter.id})`;
      await sql`delete from appointments where "therapistId" = ${ter.id}`;
      await sql`delete from patients where "therapistId" = ${ter.id}`;
      await sql`delete from assinaturas where "therapistId" = ${ter.id}`;
      await sql`delete from therapists where id = ${ter.id}`;
    }
    await sql`delete from assinaturas where crp in ('VINCULO01', 'VINCULO02')`;
    await sql`delete from users where id in ${sql(Object.values(ID))}`;
  }

  beforeAll(async () => {
    sql = postgres(process.env.DATABASE_URL as string, { prepare: false, max: 1 });
    await limpar();
    for (const [nome, id] of Object.entries(ID)) {
      await sql`insert into users (id, "openId", name, email, role)
                values (${id}, ${`sb:vinculo-${id}`}, ${`Pessoa ${nome}`}, ${email(id)}, ${nome === "A" || nome === "B" ? "therapist" : "user"})`;
    }
    const db = (await getDb())!;
    for (const [caller, nome, crp] of [[a, "A", "VINCULO01"], [b, "B", "VINCULO02"]] as const) {
      await caller.therapists.upsert({ crp });
      [{ id: t[nome] }] = await sql`select id from therapists where "userId" = ${ID[nome]}`;
      await criarAssinaturaNaAprovacao(db, { therapistId: t[nome], crp, celular: null });
    }
    // A cadastra P pelo e-mail (com letra maiúscula: a chave é normalizada) e agenda.
    await a.patients.create({ firstName: "Paula", lastName: "Convidada", email: email(ID.P).toUpperCase() });
    [{ id: fichaDaA }] = await sql`select id from patients where "therapistId" = ${t.A}`;
    await a.appointments.create({ patientId: fichaDaA, scheduledAt: new Date(Date.now() + 2 * 86_400_000).toISOString(), duration: 50 });
  });

  afterAll(async () => {
    if (!sql) return;
    await limpar();
    await sql.end();
  });

  it("entrar não liga a ficha: o paciente vê o convite e nada da agenda dela", async () => {
    const convites = await p.me.convites();
    expect(convites).toHaveLength(1);
    expect(convites[0]).toMatchObject({ patientId: fichaDaA, therapistCrp: "VINCULO01", firstName: "Paula" });
    expect(await p.me.profile()).toBeNull();
    expect(await p.me.appointments()).toEqual([]);
    const [ficha] = await sql`select "userId", status from patients where id = ${fichaDaA}`;
    expect(ficha).toEqual({ userId: null, status: "pending" });
    await expect(p.me.saveProfile({ firstName: "Paula", lastName: "C", phone: "(81) 99999-9999" })).rejects.toThrow(/Aceite o convite/);
  });

  it("outra conta não aceita nem recusa o convite alheio", async () => {
    await expect(x.me.aceitarConvite({ patientId: fichaDaA })).rejects.toThrow(/não está mais disponível/);
    await expect(x.me.recusarConvite({ patientId: fichaDaA })).rejects.toThrow(/não está mais disponível/);
    const [ficha] = await sql`select "userId", "vinculoRecusadoEm" from patients where id = ${fichaDaA}`;
    expect(ficha).toEqual({ userId: null, vinculoRecusadoEm: null });
  });

  it("e-mail não confirmado não vê, não aceita nem recusa o convite (auditoria de 14/12/2026)", async () => {
    conta.confirmado = false;
    try {
      expect(await p.me.convites()).toEqual([]);
      await expect(p.me.aceitarConvite({ patientId: fichaDaA })).rejects.toThrow(/não está mais disponível/);
      await expect(p.me.recusarConvite({ patientId: fichaDaA })).rejects.toThrow(/não está mais disponível/);
    } finally {
      conta.confirmado = true;
    }
    const [ficha] = await sql`select "userId", "vinculoRecusadoEm" from patients where id = ${fichaDaA}`;
    expect(ficha).toEqual({ userId: null, vinculoRecusadoEm: null });
  });

  it("convite vencido some e não é aceito; enviar de novo renova por 30 dias", async () => {
    await sql`update patients set "createdAt" = now() - interval '31 days' where id = ${fichaDaA}`;
    expect(await p.me.convites()).toEqual([]);
    await expect(p.me.aceitarConvite({ patientId: fichaDaA })).rejects.toThrow(/não está mais disponível/);
    const { conviteVenceEm } = await a.patients.enviarConvite({ patientId: fichaDaA });
    expect(conviteVenceEm.getTime() - Date.now()).toBeGreaterThan(29 * 86_400_000);
    expect((await p.me.convites()).map((c) => c.patientId)).toEqual([fichaDaA]);
    // Renovado há 31 dias também vence.
    await sql`update patients set "conviteRenovadoEm" = now() - interval '31 days' where id = ${fichaDaA}`;
    expect(await p.me.convites()).toEqual([]);
    await sql`update patients set "createdAt" = now(), "conviteRenovadoEm" = null where id = ${fichaDaA}`;
  });

  it("com dois convites, os dois aparecem e ele escolhe qual aceitar", async () => {
    await b.patients.create({ firstName: "Paula", lastName: "Dupla", email: email(ID.P) });
    const [fichaDaB] = await sql`select id from patients where "therapistId" = ${t.B}`;
    expect((await p.me.convites()).map((c) => c.patientId)).toEqual([fichaDaA, fichaDaB.id]);
    // Aceitar o da B (o mais novo) agora funciona: antes só o de menor id podia.
    await p.me.aceitarConvite({ patientId: fichaDaB.id });
    expect(await p.me.convites()).toEqual([]);
    // Volta ao começo: a ficha da B sai e a da A segue esperando.
    await sql`delete from patients where id = ${fichaDaB.id}`;
    expect((await p.me.convites()).map((c) => c.patientId)).toEqual([fichaDaA]);
  });

  it("o gênero escolhido no Perfil chega ao convite e à Luma do paciente (QA de 09/12/2026)", async () => {
    const db = (await getDb())!;
    const usuarioP = ctx(ID.P).user!;
    // Sem escolha: texto neutro.
    expect((await p.me.convites())[0]?.therapistGenero).toBeNull();
    expect(await generoDeQuemAtende(db, usuarioP)).toBeNull();
    await a.therapists.upsert({ crp: "VINCULO01", genero: "masculino" });
    expect((await p.me.convites())[0]?.therapistGenero).toBe("masculino");
    expect(await generoDeQuemAtende(db, usuarioP)).toBe("masculino");
    // Salvar sem o campo (cliente antigo) não apaga a escolha; null volta ao neutro.
    await a.therapists.upsert({ crp: "VINCULO01", bio: "Atendo adultos." });
    expect((await a.therapists.me())?.genero).toBe("masculino");
    await a.therapists.upsert({ crp: "VINCULO01", genero: null });
    expect((await a.therapists.me())?.genero).toBeNull();
    await expect(a.therapists.upsert({ crp: "VINCULO01", genero: "outro" as never })).rejects.toThrow();
  });

  it("aceitar liga a ficha, registra a data e mostra a consulta", async () => {
    await p.me.aceitarConvite({ patientId: fichaDaA });
    const [ficha] = await sql`select "userId", status, "vinculoAceitoEm" from patients where id = ${fichaDaA}`;
    expect(ficha.userId).toBe(ID.P);
    expect(ficha.status).toBe("active");
    expect(ficha.vinculoAceitoEm).not.toBeNull();
    expect(await p.me.appointments()).toHaveLength(1);
    expect(await p.me.convites()).toEqual([]);
  });

  it("depois do aceite, a tela de quem atende traz o gênero escolhido", async () => {
    await a.therapists.upsert({ crp: "VINCULO01", genero: "feminino" });
    expect((await p.me.therapist())?.genero).toBe("feminino");
    expect(await generoDeQuemAtende((await getDb())!, ctx(ID.P).user!)).toBe("feminino");
  });

  it("encerrar o vínculo solta a conta, a ficha fica com ela e não volta como convite", async () => {
    await p.me.encerrarVinculo();
    const [ficha] = await sql`select "userId", "vinculoRecusadoEm" from patients where id = ${fichaDaA}`;
    expect(ficha.userId).toBeNull();
    expect(ficha.vinculoRecusadoEm).not.toBeNull();
    expect(await p.me.appointments()).toEqual([]);
    expect(await p.me.convites()).toEqual([]);
    // A psicóloga vê no sino.
    expect((await a.patients.vinculosRecusados()).map((v) => v.id)).toEqual([fichaDaA]);
    expect(await b.patients.vinculosRecusados()).toEqual([]);
    // Sem convite pendente ele está livre para a Rede.
    expect((await p.conhecer.minhaSituacao()).motivo).not.toBe("vinculado");
    // E-mail novo na ficha é convite novo.
    await a.patients.update({ id: fichaDaA, email: "vinculo-outro@teste.local" });
    const [depois] = await sql`select "vinculoRecusadoEm" from patients where id = ${fichaDaA}`;
    expect(depois.vinculoRecusadoEm).toBeNull();
  });

  it("'Não sou paciente dela' some com o convite e avisa a psicóloga", async () => {
    await b.patients.create({ firstName: "Paula", lastName: "B", email: email(ID.P) });
    const [fichaDaB] = await sql`select id from patients where "therapistId" = ${t.B}`;
    expect((await p.me.convites()).map((c) => c.patientId)).toEqual([fichaDaB.id]);
    await p.me.recusarConvite({ patientId: fichaDaB.id });
    expect(await p.me.convites()).toEqual([]);
    await expect(p.me.aceitarConvite({ patientId: fichaDaB.id })).rejects.toThrow(/não está mais disponível/);
    expect((await b.patients.vinculosRecusados()).map((v) => v.id)).toEqual([fichaDaB.id]);
    await sql`delete from patients where id = ${fichaDaB.id}`;
  });

  it("ficha antiga encerrada não bloqueia o convite de outra psicóloga", async () => {
    // P volta a ser da A e a A encerra (inativa); depois a B convida.
    await sql`update patients set "userId" = ${ID.P}, email = ${email(ID.P)}, status = 'inactive', "vinculoRecusadoEm" = null where id = ${fichaDaA}`;
    await b.patients.create({ firstName: "Paula", lastName: "Nova", email: email(ID.P) });
    const [fichaDaB] = await sql`select id from patients where "therapistId" = ${t.B}`;
    expect((await p.me.convites()).map((c) => c.patientId)).toEqual([fichaDaB.id]);
    await p.me.aceitarConvite({ patientId: fichaDaB.id });
    const fichas = await sql`select id, "userId" from patients where id in (${fichaDaA}, ${fichaDaB.id}) order by id`;
    expect(fichas).toEqual([
      { id: fichaDaA, userId: null },
      { id: fichaDaB.id, userId: ID.P },
    ]);
  });

  it("com psicóloga ativa, o convite de outra espera", async () => {
    await a.patients.update({ id: fichaDaA, email: email(ID.P), status: "active" });
    expect(await p.me.convites()).toEqual([]);
    await expect(p.me.aceitarConvite({ patientId: fichaDaA })).rejects.toThrow(/não está mais disponível/);
  });
});
