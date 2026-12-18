/**
 * Verificador de contas do admin contra o Postgres real: cada regra acha o caso
 * montado aqui e deixa de fora a conta que está certa. O banco de teste pode ter
 * outras contas, então as conferências filtram pelos nomes "Verif ...".
 *
 * Só roda com RUN_INTEGRATION=true e DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import postgres from "postgres";
import { getDb } from "./db";
import { appRouter } from "./routers";
import type { TrpcContext } from "./_core/context";
import { PREFIXO_DO_IGNORADO, verificarContas, type Achado } from "./verificador";

const RUN = process.env.RUN_INTEGRATION === "true" && Boolean(process.env.DATABASE_URL);
const ID = { PSI: 990701, SEM_CADASTRO: 990702, PAC: 990703, SOLTO: 990704, BEM: 990705, ESPERA: 990706, DUPLA_1: 990707, DUPLA_2: 990708 } as const;
const UID = {
  PAC: "c0000000-0000-4000-8000-000000000701",
  SEM_CONFIRMAR: "c0000000-0000-4000-8000-000000000702",
  BEM: "c0000000-0000-4000-8000-000000000703",
};
const DIA = 24 * 60 * 60 * 1000;

describe.runIf(RUN)("verificador de contas (Postgres real)", () => {
  let sql: ReturnType<typeof postgres>;
  let temAuth = false;
  let achados: Achado[] = [];
  const doCaso = (quem: string) => achados.filter((a) => a.quem.startsWith(quem));

  async function limpar() {
    const ts = await sql`select id from therapists where "userId" in ${sql(Object.values(ID))}`;
    const ids = ts.map((t) => t.id as number);
    if (ids.length) {
      await sql`delete from notifications where "appointmentId" in (select id from appointments where "therapistId" in ${sql(ids)})`;
      await sql`delete from "videoCalls" where "therapistId" in ${sql(ids)}`;
      await sql`delete from appointments where "therapistId" in ${sql(ids)}`;
      await sql`delete from patients where "therapistId" in ${sql(ids)}`;
      await sql`delete from assinaturas where "therapistId" in ${sql(ids)}`;
      await sql`delete from therapists where id in ${sql(ids)}`;
    }
    await sql`delete from users where id in ${sql(Object.values(ID))}`;
    if (temAuth) await sql`delete from auth.users where id in ${sql(Object.values(UID))}`;
  }

  beforeAll(async () => {
    sql = postgres(process.env.DATABASE_URL as string, { prepare: false, max: 1 });
    [{ temAuth }] = await sql`select to_regclass('auth.users') is not null and to_regclass('auth.sessions') is not null as "temAuth"`;
    await limpar();
    const antigo = new Date(Date.now() - 10 * DIA);
    const usuarios: [number, string, string, string][] = [
      [ID.PSI, "Verif Psicologa", "therapist", `sb:verif-${ID.PSI}`],
      [ID.SEM_CADASTRO, "Verif Sem Cadastro", "therapist", `sb:verif-${ID.SEM_CADASTRO}`],
      [ID.PAC, "Verif Paciente Sumido", "user", `sb:${UID.PAC}`],
      [ID.SOLTO, "Verif Conta Solta", "user", `sb:verif-${ID.SOLTO}`],
      [ID.BEM, "Verif Paciente Bem", "user", `sb:${UID.BEM}`],
      [ID.ESPERA, "Verif Esperando", "user", `sb:verif-${ID.ESPERA}`],
    ];
    for (const [id, nome, role, openId] of usuarios) {
      await sql`insert into users (id, "openId", name, email, role, "createdAt")
                values (${id}, ${openId}, ${nome}, ${`verif-${id}@teste.local`}, ${role}, ${antigo})`;
    }
    // Mesmo e-mail em duas contas (login apagado e criado de novo), com caixa diferente.
    await sql`insert into users (id, "openId", name, email, role)
              values (${ID.DUPLA_1}, 'sb:verif-dupla-1', 'Verif Dupla', 'verif-dupla@teste.local', 'user'),
                     (${ID.DUPLA_2}, 'sb:verif-dupla-2', 'Verif Dupla', 'Verif-Dupla@teste.local', 'user')`;
    const [t] = await sql`insert into therapists ("userId", crp) values (${ID.PSI}, 'VERIF-01') returning id`;
    // Teste já vencido, plano Sussurro (até 11) com 12 pacientes: passa para o Voz.
    await sql`insert into assinaturas ("therapistId", crp, "testeAte", plano)
              values (${t.id}, 'VERIF-01', ${new Date(Date.now() - 5 * DIA)}, 'pro')`;
    // 8 aqui + 2 ligados + 2 esperando convite = 12 pacientes cobrados.
    for (let i = 0; i < 8; i++) {
      await sql`insert into patients ("therapistId", "firstName", "lastName", email, status)
                values (${t.id}, 'Verif Extra', ${`${i}`}, ${`verif-extra-${i}@teste.local`}, 'active')`;
    }
    const [sumido] = await sql`insert into patients ("therapistId", "firstName", "lastName", email, status, "userId")
                               values (${t.id}, 'Verif Paciente', 'Sumido', ${`verif-${ID.PAC}@teste.local`}, 'active', ${ID.PAC}) returning id`;
    const [bem] = await sql`insert into patients ("therapistId", "firstName", "lastName", email, status, "userId")
                            values (${t.id}, 'Verif Paciente', 'Bem', ${`verif-${ID.BEM}@teste.local`}, 'active', ${ID.BEM}) returning id`;
    await sql`insert into appointments ("therapistId", "patientId", "scheduledAt", duration)
              values (${t.id}, ${bem.id}, ${new Date(Date.now() + 2 * DIA)}, 50)`;
    // Convite vencido (40 dias) e convite aberto para quem já tem conta (5 dias).
    await sql`insert into patients ("therapistId", "firstName", "lastName", email, status, "createdAt")
              values (${t.id}, 'Verif Convite', 'Vencido', 'verif-vencido@teste.local', 'pending', ${new Date(Date.now() - 40 * DIA)})`;
    await sql`insert into patients ("therapistId", "firstName", "lastName", email, status, "createdAt")
              values (${t.id}, 'Verif Convite', 'Aberto', ${`VERIF-${ID.ESPERA}@teste.local`}, 'pending', ${new Date(Date.now() - 5 * DIA)})`;
    // Consulta que passou sem desfecho, chamada que ficou aberta e aviso que falhou.
    const [consulta] = await sql`insert into appointments ("therapistId", "patientId", "scheduledAt", duration)
                                 values (${t.id}, ${sumido.id}, ${new Date(Date.now() - 3 * DIA)}, 50) returning id`;
    await sql`insert into "videoCalls" ("appointmentId", "therapistId", "patientId", "roomId", "startedAt", status, "createdAt")
              values (${consulta.id}, ${t.id}, ${sumido.id}, 'verif-sala', ${new Date(Date.now() - 3 * DIA)}, 'active', ${new Date(Date.now() - 3 * DIA)})`;
    await sql`insert into notifications ("appointmentId", "recipientType", "recipientEmail", "notificationType", status, "errorMessage")
              values (${consulta.id}, 'patient', 'verif-falhou@teste.local', 'appointment_reminder', 'failed', 'caixa cheia')`;
    if (temAuth) {
      await sql`insert into auth.users (id, email, created_at, email_confirmed_at, last_sign_in_at)
                values (${UID.PAC}, ${`verif-${ID.PAC}@teste.local`}, ${antigo}, ${antigo}, ${new Date(Date.now() - 20 * DIA)})`;
      await sql`insert into auth.users (id, email, created_at, raw_user_meta_data)
                values (${UID.SEM_CONFIRMAR}, 'verif-sem-confirmar@teste.local', ${new Date(Date.now() - 3 * DIA)}, ${sql.json({ name: "Verif Sem Confirmar" })})`;
      await sql`insert into auth.users (id, email, created_at, email_confirmed_at, last_sign_in_at)
                values (${UID.BEM}, ${`verif-${ID.BEM}@teste.local`}, ${antigo}, ${antigo}, ${new Date(Date.now() - DIA)})`;
    }
    achados = (await verificarContas((await getDb())!)).achados;
  });

  const marcasIgnoradas: string[] = [];

  afterAll(async () => {
    if (!sql) return;
    if (marcasIgnoradas.length) {
      await sql`delete from "avisosDoAdmin" where chave in ${sql(marcasIgnoradas.map((m) => PREFIXO_DO_IGNORADO + m))}`;
    }
    await limpar();
    await sql.end();
  });

  it("conta e vínculo: sem cadastro, convite vencido, convite aberto para quem tem conta e conta solta", () => {
    expect(doCaso("Verif Sem Cadastro")).toMatchObject([{ grupo: "conta", nivel: "atencao", problema: expect.stringMatching(/não tem o cadastro profissional/) }]);
    expect(doCaso("Verif Convite Vencido")).toMatchObject([{ grupo: "conta", nivel: "aviso", problema: expect.stringMatching(/venceu/) }]);
    expect(doCaso("Verif Convite Aberto")).toMatchObject([{ grupo: "conta", nivel: "atencao", problema: expect.stringMatching(/não aceitou/) }]);
    expect(doCaso("Verif Conta Solta")).toMatchObject([{ grupo: "conta", nivel: "aviso", email: `verif-${ID.SOLTO}@teste.local` }]);
    // Quem tem ficha esperando com o mesmo e-mail não conta como "conta solta".
    expect(doCaso("Verif Esperando")).toEqual([]);
    expect(achados.filter((a) => a.email === "verif-dupla@teste.local" && /mesmo e-mail/.test(a.problema))).toMatchObject([
      { grupo: "conta", nivel: "atencao", quem: "Verif Dupla / Verif Dupla", problema: expect.stringMatching(/^2 contas no sistema com o mesmo e-mail/) },
    ]);
  });

  it("agenda: consulta passada sem desfecho e chamada aberta, agrupadas na psicóloga", () => {
    const daPsicologa = doCaso("Verif Psicologa").filter((a) => a.grupo === "agenda");
    expect(daPsicologa.map((a) => a.nivel)).toEqual(["atencao", "aviso"]);
    expect(daPsicologa[0].problema).toMatch(/já passou e continua “agendada”/);
    expect(daPsicologa[1].problema).toMatch(/1 videochamada ficou aberta/);
  });

  it("e-mails: aviso que falhou traz o erro", () => {
    expect(achados.filter((a) => a.email === "verif-falhou@teste.local")).toMatchObject([
      { grupo: "emails", nivel: "atencao", problema: expect.stringMatching(/1 aviso por e-mail não saiu.*caixa cheia/) },
    ]);
  });

  it("assinatura: teste vencido e plano que subiu pelo número de pacientes", () => {
    const daPsicologa = doCaso("Verif Psicologa").filter((a) => a.grupo === "assinatura");
    expect(daPsicologa.map((a) => a.nivel)).toEqual(["atencao", "aviso"]);
    expect(daPsicologa[0].problema).toMatch(/Acesso vencido desde/);
    expect(daPsicologa[1].problema).toMatch(/Tem 12 pacientes: passou do Sussurro para o Voz/);
  });

  it("logins: e-mail não confirmado e paciente que não entra, sem acusar quem está bem", () => {
    // No Postgres puro do CI não há schema auth: o verificador avisa e segue.
    if (!temAuth) {
      expect(achados.some((a) => a.quem === "Verificador" && /logins/.test(a.problema))).toBe(true);
      return;
    }
    expect(doCaso("Verif Sem Confirmar")).toMatchObject([{ grupo: "conta", nivel: "atencao", problema: expect.stringMatching(/não confirmou o e-mail/) }]);
    expect(doCaso("Verif Paciente Sumido")).toMatchObject([{ grupo: "emails", nivel: "aviso", problema: expect.stringMatching(/Não entra no app desde/) }]);
    expect(doCaso("Verif Paciente Bem")).toEqual([]);
  });
  it("“Já vi, ignorar” tira o item até o problema mudar, e dá para voltar a mostrar", async () => {
    const db = (await getDb())!;
    const adm = appRouter.createCaller({
      user: {
        id: 990799, openId: "sb:verif-admin", email: "verif-admin@teste.local", name: "Verif Admin",
        loginMethod: "test", role: "admin", createdAt: new Date(), updatedAt: new Date(), lastSignedIn: new Date(),
      },
      aparelhoVerificado: true,
      req: { protocol: "https", headers: {}, ip: "127.0.0.1", socket: {} },
      res: { clearCookie: () => {}, cookie: () => {} },
    } as unknown as TrpcContext);
    const [t] = await sql`select id from therapists where "userId" = ${ID.PSI}`;
    const consultas = (lista: Achado[]) => lista.find((a) => a.id === `consultas_sem_desfecho:${t.id}`);
    const chamadas = (lista: Achado[]) => lista.find((a) => a.id === `chamadas_abertas:${t.id}`);

    const antes = consultas(achados);
    expect(antes).toMatchObject({ regra: "consultas_sem_desfecho", quantidade: 1, ignorado: false, marca: expect.stringMatching(/^[0-9a-f]{40}$/) });
    marcasIgnoradas.push(antes!.marca);
    await adm.admin.ignorarAchado({ marca: antes!.marca });
    let agora = (await verificarContas(db)).achados;
    expect(consultas(agora)?.ignorado).toBe(true);
    expect(chamadas(agora)?.ignorado).toBe(false);

    // Mais uma consulta passada sem desfecho: o texto muda e o item volta.
    const [sumido] = await sql`select id from patients where "therapistId" = ${t.id} and "lastName" = 'Sumido'`;
    await sql`insert into appointments ("therapistId", "patientId", "scheduledAt", duration)
              values (${t.id}, ${sumido.id}, ${new Date(Date.now() - 2 * DIA)}, 50)`;
    agora = (await verificarContas(db)).achados;
    expect(consultas(agora)).toMatchObject({ quantidade: 2, ignorado: false, problema: expect.stringMatching(/^2 consultas/) });

    // Ignorar e voltar a mostrar.
    const depois = consultas(agora)!;
    marcasIgnoradas.push(depois.marca);
    await adm.admin.ignorarAchado({ marca: depois.marca });
    expect(consultas((await verificarContas(db)).achados)?.ignorado).toBe(true);
    await adm.admin.voltarAMostrarAchado({ marca: depois.marca });
    expect(consultas((await verificarContas(db)).achados)?.ignorado).toBe(false);

    await expect(adm.admin.ignorarAchado({ marca: "nao-e-marca" })).rejects.toThrow();
  });
});
