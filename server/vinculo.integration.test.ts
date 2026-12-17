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
// `emailDaConta` simula a conta com outro e-mail no Supabase; `antesDeResponder` roda
// no meio do aceite (entre a lista e a gravação), para simular quem mexe ao mesmo tempo.
const conta = vi.hoisted(() => ({
  confirmado: true,
  emailDaConta: undefined as string | undefined,
  antesDeResponder: undefined as (() => Promise<unknown>) | undefined,
  enviaEmail: true,
}));
vi.mock("./supabaseAdmin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./supabaseAdmin")>()),
  emailConfirmado: async (_openId: string, emailEsperado: string) => {
    await conta.antesDeResponder?.();
    return conta.confirmado && emailEsperado === (conta.emailDaConta ?? emailEsperado);
  },
}));
vi.mock("./mailer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./mailer")>()),
  sendEmail: async () => conta.enviaEmail,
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

  it("conta confirmada, mas com outro e-mail no Supabase, não vê nem aceita o convite (revisão de 15/12/2026)", async () => {
    conta.emailDaConta = "outra-pessoa@teste.local";
    try {
      expect(await p.me.convites()).toEqual([]);
      await expect(p.me.aceitarConvite({ patientId: fichaDaA })).rejects.toThrow(/não está mais disponível/);
      await expect(p.me.recusarConvite({ patientId: fichaDaA })).rejects.toThrow(/não está mais disponível/);
    } finally {
      conta.emailDaConta = undefined;
    }
    const [ficha] = await sql`select "userId", "vinculoRecusadoEm" from patients where id = ${fichaDaA}`;
    expect(ficha).toEqual({ userId: null, vinculoRecusadoEm: null });
  });

  it("ficha arquivada ou e-mail trocado entre a lista e o clique: aviso de mudança, nada ligado", async () => {
    const mexidas = [
      () => sql`update patients set status = 'archived' where id = ${fichaDaA}`,
      () => sql`update patients set email = 'vinculo-trocado@teste.local' where id = ${fichaDaA}`,
    ];
    for (const mexer of mexidas) {
      conta.antesDeResponder = async () => {
        conta.antesDeResponder = undefined;
        await mexer();
      };
      await expect(p.me.aceitarConvite({ patientId: fichaDaA })).rejects.toMatchObject({ code: "CONFLICT" });
      const [ficha] = await sql`select "userId" from patients where id = ${fichaDaA}`;
      expect(ficha.userId).toBeNull();
      await sql`update patients set status = 'pending', email = ${email(ID.P)} where id = ${fichaDaA}`;
    }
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

  it("os limites do convite por e-mail ficam no banco, e o envio que falha não conta nem renova", async () => {
    const enviar = () => a.patients.enviarConvite({ patientId: fichaDaA });
    // O teste anterior acabou de enviar: uma hora de espera (vale mesmo depois de um restart).
    await expect(enviar()).rejects.toThrow(/espere uma hora/);
    await sql`update "convitesEnviados" set "enviadoEm" = now() - interval '2 hours' where "patientId" = ${fichaDaA}`;
    // 3 por dia para o mesmo e-mail, somando os de outras psicólogas.
    await sql`insert into "convitesEnviados" ("therapistId", email, "enviadoEm")
              select ${t.B}, ${email(ID.P)}, now() - interval '3 hours' from generate_series(1, 2)`;
    await expect(enviar()).rejects.toThrow(/3 convites hoje/);
    await sql`delete from "convitesEnviados" where "therapistId" = ${t.B}`;
    // 50 por dia por psicóloga (já há 1 da A).
    await sql`insert into "convitesEnviados" ("therapistId", email, "enviadoEm")
              select ${t.A}, 'lote-' || g || '@teste.local', now() - interval '3 hours' from generate_series(1, 49) g`;
    await expect(enviar()).rejects.toThrow(/50 convites hoje/);
    await sql`delete from "convitesEnviados" where email like 'lote-%'`;
    // 150 por dia no total.
    await sql`insert into "convitesEnviados" ("therapistId", email, "enviadoEm")
              select ${t.B}, 'lote-' || g || '@teste.local', now() - interval '3 hours' from generate_series(1, 149) g`;
    await expect(enviar()).rejects.toThrow(/limite do dia/);
    await sql`delete from "convitesEnviados" where email like 'lote-%'`;

    // A Brevo falha: o envio sai do limite e o prazo volta ao de antes.
    await sql`update patients set "conviteRenovadoEm" = now() - interval '5 days' where id = ${fichaDaA}`;
    const [antes] = await sql`select "conviteRenovadoEm" from patients where id = ${fichaDaA}`;
    conta.enviaEmail = false;
    try {
      await expect(enviar()).rejects.toThrow(/Não foi possível enviar/);
    } finally {
      conta.enviaEmail = true;
    }
    const [depois] = await sql`select "conviteRenovadoEm" from patients where id = ${fichaDaA}`;
    expect(depois.conviteRenovadoEm).toEqual(antes.conviteRenovadoEm);
    const [{ n }] = await sql`select count(*)::int as n from "convitesEnviados" where "patientId" = ${fichaDaA}`;
    expect(n).toBe(1);

    // Envio que sai limpa os registros com mais de 2 dias.
    await sql`insert into "convitesEnviados" ("therapistId", email, "enviadoEm") values (${t.B}, 'antigo@teste.local', now() - interval '3 days')`;
    await enviar();
    const antigos = await sql`select id from "convitesEnviados" where email = 'antigo@teste.local'`;
    expect(antigos).toEqual([]);
    await sql`delete from "convitesEnviados" where "therapistId" in (${t.A}, ${t.B})`;
    await sql`update patients set "conviteRenovadoEm" = null where id = ${fichaDaA}`;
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

  it("dois aceites ao mesmo tempo: um liga, o outro recebe o aviso (nunca erro 500)", async () => {
    await b.patients.create({ firstName: "Paula", lastName: "Corrida", email: email(ID.P) });
    const [fichaDaB] = await sql`select id from patients where "therapistId" = ${t.B}`;
    // O segundo aceite (da B) termina enquanto o primeiro (da A) ainda está no meio.
    conta.antesDeResponder = async () => {
      conta.antesDeResponder = undefined;
      await p.me.aceitarConvite({ patientId: fichaDaB.id });
    };
    await expect(p.me.aceitarConvite({ patientId: fichaDaA })).rejects.toMatchObject({ code: "CONFLICT" });
    const ligadas = await sql`select id from patients where "userId" = ${ID.P}`;
    expect(ligadas.map((f) => f.id)).toEqual([fichaDaB.id]);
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

  it("encerrar o vínculo solta a conta, a ficha fica com ela e só volta se ela cadastrar o e-mail de novo", async () => {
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
    // Encerrar não prende o e-mail (só o "Não sou paciente dela" prende): voltar a ele
    // reabre o convite, como o aviso do encerramento promete (code review de 17/12).
    expect(await sql`select 1 from "recusasDeConvite" where "therapistId" = ${t.A}`).toHaveLength(0);
    await a.patients.update({ id: fichaDaA, email: email(ID.P) });
    const [devolta] = await sql`select "vinculoRecusadoEm" from patients where id = ${fichaDaA}`;
    expect(devolta.vinculoRecusadoEm).toBeNull();
    expect((await p.me.convites()).map((c) => c.patientId)).toEqual([fichaDaA]);
    // Deixa a ficha num e-mail que não é dele, para os testes seguintes.
    await a.patients.update({ id: fichaDaA, email: "vinculo-outro@teste.local" });
  });

  it("'Convidar de novo' reabre o convite de quem encerrou, só para a dona da ficha", async () => {
    await a.patients.update({ id: fichaDaA, email: email(ID.P) });
    await p.me.aceitarConvite({ patientId: fichaDaA });
    await p.me.encerrarVinculo();
    const ficha = await a.patients.get({ id: fichaDaA });
    expect(ficha?.vinculoRecusadoEm).not.toBeNull();
    expect(ficha?.recusaDefinitiva).toBe(false);
    expect(await p.me.convites()).toEqual([]);
    await expect(b.patients.convidarDeNovo({ patientId: fichaDaA })).rejects.toThrow(/não encontrado/);

    await a.patients.convidarDeNovo({ patientId: fichaDaA });
    const [depois] = await sql`select "vinculoRecusadoEm", "conviteRenovadoEm" from patients where id = ${fichaDaA}`;
    expect(depois.vinculoRecusadoEm).toBeNull();
    expect(Date.now() - new Date(depois.conviteRenovadoEm).getTime()).toBeLessThan(60_000);
    expect((await p.me.convites()).map((c) => c.patientId)).toEqual([fichaDaA]);
    // Segundo clique não dá erro.
    await expect(a.patients.convidarDeNovo({ patientId: fichaDaA })).resolves.toEqual({ success: true });
    await a.patients.update({ id: fichaDaA, email: "vinculo-outro@teste.local" });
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
    // Apagar e cadastrar de novo, pela planilha ou à mão, não reabre o convite.
    await b.patients.importar({ pacientes: [{ firstName: "Paula", lastName: "Planilha", email: email(ID.P).toUpperCase() }] });
    const [importada] = await sql`select id, "vinculoRecusadoEm" from patients where "therapistId" = ${t.B}`;
    expect(importada.vinculoRecusadoEm).not.toBeNull();
    await sql`delete from patients where id = ${importada.id}`;
    await b.patients.create({ firstName: "Paula", lastName: "B", email: email(ID.P) });
    const [denovo] = await sql`select id, "vinculoRecusadoEm" from patients where "therapistId" = ${t.B}`;
    expect(denovo.vinculoRecusadoEm).not.toBeNull();
    expect(await p.me.convites()).toEqual([]);
    await expect(b.patients.enviarConvite({ patientId: denovo.id })).rejects.toThrow(/recusou/);
    // A recusa é para sempre: a ficha não oferece "Convidar de novo".
    expect((await b.patients.get({ id: denovo.id }))?.recusaDefinitiva).toBe(true);
    await expect(b.patients.convidarDeNovo({ patientId: denovo.id })).rejects.toThrow(/recusou/);
    // Para o próximo teste: só aqui, à mão, a recusa sai.
    await sql`delete from patients where "therapistId" = ${t.B}`;
    await sql`delete from "recusasDeConvite" where "therapistId" = ${t.B}`;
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
