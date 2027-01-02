/**
 * O horário que a Luma recebe das ferramentas já vai pronto, no horário de Brasília.
 *
 * Em 23/12/2026, no teste com o modelo real, as datas iam em UTC e a Luma respondeu
 * "17:00 (horário de Brasília)" para uma consulta das 14:00: a conta ficava com o
 * modelo, e ele errava.
 */
import { describe, expect, it } from "vitest";
import {
  readPacientesSemRetorno,
  readPatientAppointments,
  readPendenciasFinanceiras,
  readProntuariosIncompletos,
  readTherapistAgenda,
} from "./ai/clinical-tools";
import { clinicalSystemPrompt, linhaDeHoje } from "./ai/llm";

const psicologa = { userId: 7, role: "therapist" as const, therapistId: 11 };

/** Banco de mentira: cada `select` devolve a próxima lista de linhas. */
function banco(...listas: Array<Array<Record<string, unknown>>>) {
  return {
    select: () => {
      const linhas = listas.shift() ?? [];
      const passo: Record<string, unknown> = { then: (ok: (v: unknown) => unknown, erro: (e: unknown) => unknown) => Promise.resolve(linhas).then(ok, erro) };
      for (const m of ["from", "innerJoin", "where", "orderBy", "limit"]) passo[m] = () => passo;
      return passo;
    },
  } as never;
}

const ana = { firstName: "Ana", lastName: "Passos" };
const consulta = (scheduledAt: Date, mais = {}) => ({ id: 1, scheduledAt, duration: 50, status: "scheduled", confirmedAt: null, price: 15000, paid: false, ...mais });
const DATA_EM_UTC = /\d{4}-\d{2}-\d{2}T/;

describe("horário que a Luma recebe", () => {
  it("agenda: 14:00 de Brasília vai como 14:00, com o dia da semana", async () => {
    const agenda = await readTherapistAgenda(psicologa, banco([
      { ...consulta(new Date("2027-12-28T17:00:00Z")), patientId: 1, ...ana },
      // 22:00 de Brasília já é o dia seguinte em UTC.
      { ...consulta(new Date("2027-12-29T01:00:00Z")), patientId: 1, ...ana },
    ]));
    expect(agenda.consultas.map((c) => c.horario)).toEqual([
      "terça-feira, 28 de dezembro de 2027 às 14:00",
      "terça-feira, 28 de dezembro de 2027 às 22:00",
    ]);
    expect(agenda.proximaConsulta?.horario).toBe(agenda.consultas[0].horario);
    expect(agenda.agora).toMatch(/^\S+, \d{1,2} de \S+ de \d{4} às \d{2}:\d{2} \(horário de Brasília\)$/);
    expect(JSON.stringify(agenda)).not.toMatch(DATA_EM_UTC);
  });

  it("consultas de um paciente: a lista, a próxima e a confirmação", async () => {
    const resposta = await readPatientAppointments(psicologa, 1, banco(
      [{ id: 1, therapistId: 11, ...ana }],
      [
        consulta(new Date("2099-12-28T17:00:00Z"), { id: 2, confirmedAt: new Date("2026-12-20T02:30:00Z") }),
        consulta(new Date("2026-12-01T12:00:00Z"), { id: 1, status: "completed" }),
      ],
    ));
    expect(resposta.consultas.map((c) => c.horario)).toEqual([
      "segunda-feira, 28 de dezembro de 2099 às 14:00",
      "terça-feira, 1 de dezembro de 2026 às 09:00",
    ]);
    expect(resposta.proximaConsulta).toEqual({ id: 2, horario: "segunda-feira, 28 de dezembro de 2099 às 14:00", duration: 50 });
    expect(resposta.consultas.map((c) => c.confirmadaEm)).toEqual(["19/12/2026, 23:30", null]);
    expect(JSON.stringify(resposta)).not.toMatch(DATA_EM_UTC);
  });

  it("quem sumiu, pagamentos em aberto e prontuários incompletos", async () => {
    const antiga = new Date("2026-01-06T01:00:00Z"); // 05/01, 22:00 em Brasília
    const paciente = { id: 1, ...ana, createdAt: antiga, dischargedAt: null, dischargeSummary: null };

    const sumidos = await readPacientesSemRetorno(psicologa, 30, banco([paciente], [{ patientId: 1, scheduledAt: antiga, status: "completed" }]));
    expect(sumidos.pacientes[0].ultimaConsulta).toBe("segunda-feira, 5 de janeiro de 2026 às 22:00");

    const pendencias = await readPendenciasFinanceiras(psicologa, banco([{ quantidade: 1, centavos: 15000, semValor: 0 }], [{ id: 1, scheduledAt: antiga, price: 15000, ...ana }]));
    expect(pendencias.consultas[0].horario).toBe("segunda-feira, 5 de janeiro de 2026 às 22:00");

    const prontuarios = await readProntuariosIncompletos(psicologa, banco([{ ...paciente, initialDemand: null, therapeuticGoals: null, tcleSignedAt: null, anamnesis: null }]));
    expect(prontuarios.pacientes[0].cadastradoEm).toBe("05/01/2026, 22:00");

    expect(JSON.stringify([sumidos, pendencias, prontuarios])).not.toMatch(DATA_EM_UTC);
  });
});

describe("o que as leituras dizem de cada pessoa", () => {
  it("consultas de um paciente: o nome da psicóloga que pergunta não vai à IA", async () => {
    const resposta = await readPatientAppointments(psicologa, 1, banco(
      [{ id: 1, therapistId: 11, ...ana }],
      [consulta(new Date("2026-12-01T12:00:00Z"), { price: null })],
    ));
    expect(resposta).not.toHaveProperty("psicologoResponsavel");
    expect(resposta.consultas[0].valor).toBe("não definido");
  });

  it("o paciente continua sabendo com quem confirmar o valor", async () => {
    const paciente = { userId: 8, role: "patient" as const, patientId: 1 };
    const resposta = await readPatientAppointments(paciente, 1, banco(
      [{ id: 1, therapistId: 11, ...ana }],
      [{ name: "Beatriz" }],
      [consulta(new Date("2026-12-01T12:00:00Z"), { price: null })],
    ));
    expect(resposta).toHaveProperty("psicologoResponsavel", "Beatriz");
    expect(resposta.consultas[0].valor).toContain("Beatriz");
  });

  it("quem sumiu: duas homônimas que nunca vieram se distinguem pela data do cadastro", async () => {
    const homonima = (id: number, createdAt: string) => ({ id, ...ana, createdAt: new Date(createdAt), dischargedAt: null, dischargeSummary: null });
    const sumidos = await readPacientesSemRetorno(psicologa, 30, banco(
      [homonima(1, "2026-01-06T01:00:00Z"), homonima(2, "2026-03-10T13:00:00Z"), homonima(3, "2026-02-01T13:00:00Z")],
      [{ patientId: 3, scheduledAt: new Date("2026-02-10T13:00:00Z"), status: "completed" }],
    ));
    const porId = new Map(sumidos.pacientes.map((p) => [p.patientId, p]));
    expect(porId.get(1)).toHaveProperty("cadastradoEm", "05/01/2026, 22:00");
    expect(porId.get(2)).toHaveProperty("cadastradoEm", "10/03/2026, 10:00");
    expect(porId.get(3), "quem já veio se distingue pela última consulta").not.toHaveProperty("cadastradoEm");
  });
});

describe("data de hoje", () => {
  it("depois das 21h de Brasília, o dia ainda é o de Brasília, não o do UTC", () => {
    const linha = linhaDeHoje(new Date("2026-12-30T01:30:00Z"));
    expect(linha).toContain("terça-feira, 29 de dezembro de 2026");
    expect(linha).toContain("22:30");
    expect(linha).toContain("(horário de Brasília)");
  });
});

describe("consulta de um paciente pelo nome", () => {
  const linha = (id: number, firstName: string, lastName: string) => ({ ...consulta(new Date("2027-12-28T17:00:00Z")), id, patientId: id, firstName, lastName });

  it("a Luma procura na agenda antes de pedir o seletor", () => {
    expect(clinicalSystemPrompt(psicologa, undefined, true)).toContain("procure primeiro na agenda da própria profissional");
  });

  it("duas Anas: a agenda avisa que são pessoas diferentes", async () => {
    const agenda = await readTherapistAgenda(psicologa, banco([linha(1, "Ana", "Passos"), linha(2, "ana clara", "Lima"), linha(3, "Geraldo", "Leite")]));
    expect(agenda).toHaveProperty("aviso", expect.stringContaining("DIFERENTES"));
  });

  it("o aviso vale também para pagamentos em aberto, quem sumiu e prontuários", async () => {
    const antiga = new Date("2026-01-06T01:00:00Z");
    const pacientes = [linha(1, "Ana", "Passos"), linha(2, "Ana", "Lima")].map((p) => ({ ...p, createdAt: antiga, dischargedAt: null, dischargeSummary: null }));
    const listas = await Promise.all([
      readPendenciasFinanceiras(psicologa, banco([{ quantidade: 2, centavos: 30000, semValor: 0 }], pacientes)),
      readPacientesSemRetorno(psicologa, 30, banco(pacientes, [])),
      readProntuariosIncompletos(psicologa, banco(pacientes)),
    ]);
    for (const lista of listas) expect(lista).toHaveProperty("aviso", expect.stringContaining("DIFERENTES"));
  });

  it("o aviso vale com acento diferente e para homônimas", async () => {
    const comAcento = await readTherapistAgenda(psicologa, banco([linha(1, "José", "Silva"), linha(2, "Jose", "Lima")]));
    expect(comAcento).toHaveProperty("aviso", expect.stringContaining("DIFERENTES"));
    const homonimas = await readTherapistAgenda(psicologa, banco([linha(1, "Ana", "Souza"), linha(2, "Ana", "Souza")]));
    expect(homonimas).toHaveProperty("aviso", expect.stringContaining("data da consulta"));
  });

  it("a mesma Ana em duas consultas não gera aviso", async () => {
    const agenda = await readTherapistAgenda(psicologa, banco([linha(1, "Ana", "Passos"), { ...linha(1, "Ana", "Passos"), id: 9 }, linha(3, "Geraldo", "Leite")]));
    expect(agenda).not.toHaveProperty("aviso");
  });
});
