import { tool } from "langchain";
import { z } from "zod";
import { nanoid } from "nanoid";
import { and, desc, eq, gte, inArray, lte, ne, sql, type SQL } from "drizzle-orm";
import { appointments, patients, therapists, users } from "../../drizzle/schema";
import { getDb } from "../db";
import type { AiAccessContext } from "./access";
import { issuePendingAction, type PendingActionParams } from "./action-confirmation";
import { mascararParaIA } from "./data-loss-prevention";
import { formatarBRL } from "../../shared/dinheiro";
import { motivoParaNaoMarcarPaga } from "../../shared/situacaoDaConsulta";
import { DESLOCAMENTO_BR } from "../../shared/datas";
import { pendenciasDoProntuario } from "../../shared/prontuario";
import { rodarCicloDeNotificacoes } from "../notifications";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

export async function resolveAiAccessContext(
  db: Db,
  user: { id: number; role: AiAccessContext["role"] },
): Promise<AiAccessContext> {
  if (user.role === "admin") {
    // Admin que TAMBÉM atende (tem perfil de psicóloga) usa a Luma clínica como
    // psicóloga — com o PRÓPRIO therapistId, então todas as travas de escopo
    // continuam valendo: só os pacientes dele, nunca os de outra profissional.
    // Admin sem perfil de psicóloga segue sem acesso clínico (decisão do
    // Guilherme em 2026-10-07; antes todo admin era barrado).
    const perfil = await db.select({ id: therapists.id }).from(therapists)
      .where(eq(therapists.userId, user.id)).limit(1);
    if (perfil[0]) return { userId: user.id, role: "therapist", therapistId: perfil[0].id };
    return { userId: user.id, role: user.role };
  }
  if (user.role === "therapist") {
    const therapistRows = await db.select({ id: therapists.id }).from(therapists)
      .where(eq(therapists.userId, user.id)).limit(1);
    return { userId: user.id, role: user.role, therapistId: therapistRows[0]?.id ?? null };
  }
  const patientRows = await db.select({ id: patients.id }).from(patients)
    .where(eq(patients.userId, user.id)).limit(1);
  return { userId: user.id, role: user.role, patientId: patientRows[0]?.id ?? null };
}

async function authorizedPatient(
  db: Db,
  ctx: AiAccessContext,
  requestedPatientId?: number,
) {
  if (ctx.role === "admin") throw new Error("Administrador não possui acesso clínico pelo agente");

  if (ctx.role === "therapist") {
    if (requestedPatientId == null || ctx.therapistId == null) {
      throw new Error("A ferramenta exige patientId para terapeuta");
    }
    const rows = await db.select().from(patients).where(
      and(eq(patients.id, requestedPatientId), eq(patients.therapistId, ctx.therapistId)),
    ).limit(1);
    if (!rows.length) throw new Error("Paciente não pertence à terapeuta autenticada");
    return rows[0];
  }

  const rows = await db.select().from(patients).where(eq(patients.userId, ctx.userId)).limit(1);
  if (!rows.length) throw new Error("Paciente autenticado não encontrado");
  if (requestedPatientId != null && requestedPatientId !== rows[0].id) {
    throw new Error("Paciente não autorizado");
  }
  return rows[0];
}

// Um horário sem fuso é de Brasília. DESLOCAMENTO_BR é a mesma constante que a tela
// de Agendamentos usa, para a Luma e a psicóloga nunca gravarem em fusos diferentes.
function parseHorarioSP(raw: string): Date | null {
  const s = raw.trim();
  const iso = /[zZ]|[+-]\d{2}:?\d{2}$/.test(s) ? s : `${s}${DESLOCAMENTO_BR}`;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

// Toda data que a Luma lê passa por aqui. Em UTC, a conta ficava com o modelo, e ele
// dizia "17:00 (horário de Brasília)" para uma consulta das 14:00.
function fmtSP(d: Date, full = true): string {
  return d.toLocaleString("pt-BR", full
    ? { timeZone: "America/Sao_Paulo", dateStyle: "full", timeStyle: "short" }
    : { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
}

// `new RegExp`: o TypeScript do projeto recusa a flag "u" na forma literal.
const ACENTO = new RegExp("\\p{M}", "gu");

/**
 * Com o nome em código, "Ana" é o mesmo [NOME_1] nas duas Anas, e o modelo juntava as
 * duas numa pessoa só. O aviso vai junto dos dados porque, no prompt, ele não seguia.
 * Sem acento, como no Vigia ("Taís" e "Tais" viram o mesmo código), e pelo número do
 * paciente quando há: duas "Ana Lima" diferentes também contam.
 */
function avisoDeNomeRepetido(lista: Array<{ paciente: string; patientId?: number }>): { aviso?: string } {
  const pessoasPorPrimeiroNome = new Map<string, Set<string>>();
  for (const { paciente, patientId } of lista) {
    const nome = paciente.normalize("NFD").replace(ACENTO, "").toLowerCase().trim();
    const primeiro = nome.split(/\s+/)[0];
    const pessoas = pessoasPorPrimeiroNome.get(primeiro) ?? new Set<string>();
    pessoas.add(patientId != null ? `#${patientId}` : nome);
    pessoasPorPrimeiroNome.set(primeiro, pessoas);
  }
  return Array.from(pessoasPorPrimeiroNome.values()).some(pessoas => pessoas.size > 1)
    ? { aviso: "Há pacientes DIFERENTES com o mesmo primeiro nome, às vezes com o nome inteiro igual. Diga sempre o nome completo de cada um e, se o nome completo for igual, também a data da consulta ou do cadastro." }
    : {};
}

/** Devolve o horário conflitante (não cancelado) da terapeuta, ou null. Ignora `ignorarId`. */
export async function horarioEmConflito(
  db: Db, therapistId: number, inicio: Date, durationMin: number, ignorarId?: number,
): Promise<Date | null> {
  const janelaMs = 8 * 60 * 60 * 1000; // cobre a duração máxima (480 min)
  const candidatas = await db.select({ id: appointments.id, scheduledAt: appointments.scheduledAt, duration: appointments.duration })
    .from(appointments)
    .where(and(
      eq(appointments.therapistId, therapistId),
      ne(appointments.status, "cancelled"),
      gte(appointments.scheduledAt, new Date(inicio.getTime() - janelaMs)),
      lte(appointments.scheduledAt, new Date(inicio.getTime() + durationMin * 60_000)),
    ));
  const ini = inicio.getTime();
  const fim = ini + durationMin * 60_000;
  for (const a of candidatas) {
    if (ignorarId != null && a.id === ignorarId) continue;
    const s = a.scheduledAt.getTime();
    const e = s + (a.duration ?? 60) * 60_000;
    if (ini < e && s < fim) return a.scheduledAt;
  }
  return null;
}

/**
 * Trava a agenda DESTA psicóloga até o fim da transação. "Checar conflito e depois
 * gravar" em duas etapas deixava dois agendamentos simultâneos (duas abas, a Luma e
 * a tela, um aceite da busca) passarem pela checagem e gravarem no mesmo horário
 * (auditoria de 07/12/2026, item 3). Com a trava, o segundo espera o primeiro
 * terminar e, ao checar, já vê a consulta dele. Trava de sessão do Postgres: não
 * muda o banco e só segura agendas da mesma psicóloga.
 */
const TRAVA_DA_AGENDA = 7311;
export async function travarAgenda(tx: { execute: (query: SQL) => Promise<unknown> }, therapistId: number): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(${TRAVA_DA_AGENDA}::int4, ${therapistId}::int4)`);
}

/** Roda `fn` numa transação com a agenda da psicóloga travada (ver travarAgenda). */
export async function comAgendaTravada<T>(db: Db, therapistId: number, fn: (tx: Db) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await travarAgenda(tx, therapistId);
    return fn(tx as unknown as Db);
  });
}

type Situacao = (typeof appointments.$inferSelect)["status"];
/**
 * Mudanças de situação permitidas — as mesmas que a tela oferece. Antes qualquer
 * uma valia, inclusive reativar consulta cancelada por cima de outra (item 3).
 * - agendada → realizada, falta ou cancelada (falta só depois do horário);
 * - realizada/falta → agendada ("Desfazer"), checando conflito;
 * - cancelada não volta: marca-se uma nova.
 */
export function mudancaDeSituacaoPermitida(de: Situacao, para: Situacao, inicio: Date, agora = new Date()): string | null {
  if (de === para) return null;
  if (de === "scheduled") {
    if (para === "no_show" && inicio.getTime() > agora.getTime()) return "Só dá para marcar falta depois do horário da consulta.";
    return null;
  }
  if ((de === "completed" || de === "no_show") && para === "scheduled") return null;
  if (de === "cancelled") return "Consulta cancelada não volta a valer. Marque uma nova consulta.";
  return "Essa mudança não vale para esta consulta. Desfaça a situação atual primeiro.";
}

/** Consulta que pertence à terapeuta autenticada (e, se informado, ao paciente no escopo). */
async function findOwnedAppointment(
  db: Db, ctx: AiAccessContext, appointmentId: number, requestedPatientId?: number,
): Promise<{ appt?: typeof appointments.$inferSelect; error?: string }> {
  if (ctx.role !== "therapist" || ctx.therapistId == null) {
    return { error: "Esta ação está disponível apenas para a terapeuta autenticada." };
  }
  const rows = await db.select().from(appointments)
    .where(and(eq(appointments.id, appointmentId), eq(appointments.therapistId, ctx.therapistId))).limit(1);
  if (!rows.length) {
    return { error: `Não encontrei a consulta #${appointmentId} na sua agenda. Confira o número consultando os agendamentos.` };
  }
  if (requestedPatientId != null && rows[0].patientId !== requestedPatientId) {
    return { error: "Essa consulta é de outro paciente. Selecione o paciente correto antes de alterar." };
  }
  return { appt: rows[0] };
}

/** Nome de exibição do paciente no escopo. Não lança: retorna undefined se não autorizado. */
export async function getScopedPatientName(db: Db, ctx: AiAccessContext, patientId?: number): Promise<string | undefined> {
  try {
    const p = await authorizedPatient(db, ctx, patientId);
    const nome = `${p.firstName} ${p.lastName}`.trim();
    return nome || undefined;
  } catch {
    return undefined;
  }
}

/**
 * Memória curta: resume as últimas trocas de conversas ANTERIORES da terapeuta com
 * a Luma sobre este paciente (exclui a conversa atual). Serve de contexto/RAG para
 * dar continuidade. Limitado (~1200 chars) para não estourar o orçamento de tokens.
 * Só terapeuta e só o próprio escopo (userId+therapistId+patientId) — LGPD.
 */
/**
 * Formato de prontuário/anotação DO PROFISSIONAL, para a Luma seguir: o texto do
 * modelo que ele enviou (PDF/DOCX) + os modelos de anotação que ele digitou.
 * Escopo do profissional (ctx.therapistId) — nunca vaza para outro. É só FORMATO,
 * não dado clínico. Devolve null quando não há modelo nem templates.
 */
export async function fetchTherapistFormat(ctx: AiAccessContext, db: Db): Promise<string | null> {
  if (ctx.role !== "therapist" || ctx.therapistId == null) return null;
  const rows = await db
    .select({ modelo: therapists.prontuarioModel, templates: therapists.noteTemplates })
    .from(therapists)
    .where(eq(therapists.id, ctx.therapistId))
    .limit(1);
  const modelo = rows[0]?.modelo?.trim();
  const templates = rows[0]?.templates ?? [];
  const partes: string[] = [];
  if (modelo) partes.push(`Modelo de prontuário enviado pelo profissional:\n${modelo}`);
  if (templates.length) {
    const t = templates.map((m) => `- ${m.nome}:\n${m.corpo}`).join("\n").slice(0, 4000);
    partes.push(`Modelos de anotação do profissional:\n${t}`);
  }
  if (!partes.length) return null;
  // Um modelo pode vir preenchido de exemplo (ou com o cabeçalho dela): CPF, e-mail
  // e telefone não vão ao provedor, como nas mensagens.
  return mascararParaIA(partes.join("\n\n")).slice(0, 8000);
}

/**
 * Agenda da PROFISSIONAL, atravessando todos os pacientes dela.
 *
 * As demais leituras são por paciente (exigem patientId), então não havia como
 * responder "qual é o meu próximo paciente?" — a Luma acabava dizendo que o sistema
 * não tem essa visão e mandava abrir Agendamentos, o que é falso: o dado existe.
 *
 * O escopo é a trava: filtra por `appointments.therapistId = ctx.therapistId`, ou
 * seja só a agenda de quem perguntou. Nomes de paciente aparecem porque são os
 * pacientes dela — nenhum dado clínico (sessão, documento, prontuário) é exposto
 * aqui, só horário, duração, status e valor.
 */
export async function readTherapistAgenda(ctx: AiAccessContext, dbOverride?: Db) {
  if (ctx.role !== "therapist" || ctx.therapistId == null) {
    throw new Error("Agenda do profissional disponível apenas para terapeuta autenticado");
  }
  const db = dbOverride ?? await getDb();
  if (!db) throw new Error("Database not available");

  const agora = new Date();
  const rows = await db.select({
    id: appointments.id,
    scheduledAt: appointments.scheduledAt,
    duration: appointments.duration,
    status: appointments.status,
    confirmedAt: appointments.confirmedAt,
    price: appointments.price,
    paid: appointments.paid,
    patientId: patients.id,
    firstName: patients.firstName,
    lastName: patients.lastName,
  }).from(appointments)
    .innerJoin(patients, eq(patients.id, appointments.patientId))
    .where(and(
      eq(appointments.therapistId, ctx.therapistId),
      eq(appointments.status, "scheduled"),
      gte(appointments.scheduledAt, agora),
    ))
    .orderBy(appointments.scheduledAt)
    .limit(15);

  const consultas = rows.map(({ scheduledAt, price, paid, firstName, lastName, confirmedAt, ...rest }) => ({
    ...rest,
    horario: fmtSP(scheduledAt),
    paciente: `${firstName} ${lastName}`.trim(),
    valor: price != null ? formatarBRL(price) : "não definido",
    pago: paid,
    // Presença confirmada pelo paciente. Deixa a Luma responder "quem ainda não
    // confirmou" sem a profissional ter que abrir a tela e conferir uma a uma.
    confirmadaPeloPaciente: confirmedAt != null,
  }));

  return {
    agora: `${fmtSP(agora)} (horário de Brasília)`,
    ...avisoDeNomeRepetido(consultas),
    proximaConsulta: consultas[0] ?? null,
    totalProximas: consultas.length,
    naoConfirmadas: consultas.filter(c => !c.confirmadaPeloPaciente).length,
    consultas,
  };
}

/**
 * Pacientes ATIVOS sem consulta há um tempo (padrão: 30 dias) e sem nenhuma
 * agendada. É o "quem sumiu": some no dia a dia e tem peso clínico — abandono de
 * tratamento passa despercebido quando a agenda está cheia.
 *
 * Só nomes e datas; nenhum conteúdo clínico. Escopo travado no therapistId de quem
 * pergunta.
 */
/**
 * Decide se um paciente ATIVO "sumiu". Pura de proposito: e a regra que erra facil e
 * precisa de teste, e testa-la pelo banco exigiria producao.
 *
 * Tres casos, nesta ordem:
 *  - tem consulta FUTURA marcada -> o vinculo esta ativo, nao sumiu;
 *  - teve consulta e ela e recente (dentro do corte) -> nao sumiu;
 *  - NUNCA teve consulta -> a referencia vira a data de CADASTRO. Sem isso, quem
 *    acabou de ser cadastrado e ainda nao marcou a primeira sessao aparecia como
 *    sumido: alarme falso bem no comeco do vinculo.
 */
export function avaliarSumico(
  consultasDoPaciente: Array<{ scheduledAt: Date; status: string }>,
  cadastradoEm: Date,
  agora: number,
  corte: number,
): { sumiu: boolean; ultima?: { scheduledAt: Date }; nuncaTeveConsulta: boolean } {
  const temFutura = consultasDoPaciente.some(c => c.status === "scheduled" && c.scheduledAt.getTime() >= agora);
  const ultima = consultasDoPaciente
    .filter(c => c.scheduledAt.getTime() < agora)
    .sort((a, b) => b.scheduledAt.getTime() - a.scheduledAt.getTime())[0];
  const nuncaTeveConsulta = !ultima;
  if (temFutura) return { sumiu: false, ultima, nuncaTeveConsulta };
  if (ultima) return { sumiu: ultima.scheduledAt.getTime() < corte, ultima, nuncaTeveConsulta };
  return { sumiu: cadastradoEm.getTime() < corte, nuncaTeveConsulta };
}

export async function readPacientesSemRetorno(ctx: AiAccessContext, diasSemContato = 30, dbOverride?: Db) {
  if (ctx.role !== "therapist" || ctx.therapistId == null) {
    throw new Error("Disponível apenas para terapeuta autenticado");
  }
  const db = dbOverride ?? await getDb();
  if (!db) throw new Error("Database not available");

  const ativos = await db.select({
    id: patients.id,
    firstName: patients.firstName,
    lastName: patients.lastName,
    dischargeSummary: patients.dischargeSummary,
    dischargedAt: patients.dischargedAt,
    createdAt: patients.createdAt,
  }).from(patients).where(and(eq(patients.therapistId, ctx.therapistId), eq(patients.status, "active")));
  if (!ativos.length) return { diasSemContato, pacientes: [], total: 0 };

  const consultas = await db.select({
    patientId: appointments.patientId,
    scheduledAt: appointments.scheduledAt,
    status: appointments.status,
  }).from(appointments).where(and(
    eq(appointments.therapistId, ctx.therapistId),
    inArray(appointments.patientId, ativos.map(p => p.id)),
  ));

  const agora = Date.now();
  const corte = agora - diasSemContato * 24 * 60 * 60 * 1000;
  const semRetorno = ativos.flatMap(paciente => {
    const avaliacao = avaliarSumico(
      consultas.filter(c => c.patientId === paciente.id),
      paciente.createdAt,
      agora,
      corte,
    );
    if (!avaliacao.sumiu) return [];
    const ultima = avaliacao.ultima;
    return [{
      paciente: `${paciente.firstName} ${paciente.lastName}`.trim(),
      patientId: paciente.id,
      ultimaConsulta: ultima ? fmtSP(ultima.scheduledAt) : null,
      diasSemConsulta: ultima ? Math.floor((agora - ultima.scheduledAt.getTime()) / 86400000) : null,
      // Distingue "parou de vir" de "nunca chegou a marcar a primeira": a conversa
      // com o paciente e outra, e a Luma precisa saber a diferenca.
      nuncaTeveConsulta: avaliacao.nuncaTeveConsulta,
      // Sem consulta, é a única data que separa duas pacientes de nome igual.
      ...(ultima ? {} : { cadastradoEm: fmtSP(paciente.createdAt, false) }),
      // Paciente sumido e ainda ATIVO, sem encerramento registrado, e a lacuna que a
      // Resolucao CFP 001/2009 cobra (registro de encaminhamento ou encerramento).
      // A Luma usa isso para OFERECER o registro -- quem escreve e a profissional.
      encerramentoRegistrado: Boolean(paciente.dischargedAt || paciente.dischargeSummary?.trim()),
    }];
  }).sort((a, b) => (b.diasSemConsulta ?? Infinity) - (a.diasSemConsulta ?? Infinity));

  return { diasSemContato, total: semRetorno.length, ...avisoDeNomeRepetido(semRetorno), pacientes: semRetorno };
}

/**
 * Consultas JÁ REALIZADAS e ainda não pagas. Responde "quem está devendo" sem a
 * profissional ter que varrer o financeiro. Consulta sem valor definido entra
 * separada, porque ali não há dívida a cobrar — falta definir o preço.
 */
export async function readPendenciasFinanceiras(ctx: AiAccessContext, dbOverride?: Db) {
  if (ctx.role !== "therapist" || ctx.therapistId == null) {
    throw new Error("Disponível apenas para terapeuta autenticado");
  }
  const db = dbOverride ?? await getDb();
  if (!db) throw new Error("Database not available");

  const emAberto = and(
    eq(appointments.therapistId, ctx.therapistId),
    eq(appointments.status, "completed"),
    eq(appointments.paid, false),
  );
  // Os totais contam TODAS as consultas em aberto; só a lista para em 50 (a mais
  // antiga primeiro), para não encher a conversa. Antes os totais saíam da lista
  // e ficavam menores quando havia mais de 50 (auditoria de 07/12/2026, P3).
  const [totais] = await db.select({
    quantidade: sql<number>`count(*)`,
    centavos: sql<number>`coalesce(sum(${appointments.price}), 0)`,
    semValor: sql<number>`count(*) filter (where ${appointments.price} is null)`,
  }).from(appointments).where(emAberto);
  const rows = await db.select({
    id: appointments.id,
    scheduledAt: appointments.scheduledAt,
    price: appointments.price,
    patientId: patients.id,
    firstName: patients.firstName,
    lastName: patients.lastName,
  }).from(appointments)
    .innerJoin(patients, eq(patients.id, appointments.patientId))
    .where(emAberto)
    .orderBy(appointments.scheduledAt)
    .limit(50);

  const total = Number(totais?.quantidade ?? 0);
  const consultas = rows.map(({ scheduledAt, price, firstName, lastName, ...rest }) => ({
    ...rest,
    horario: fmtSP(scheduledAt),
    paciente: `${firstName} ${lastName}`.trim(),
    valor: price != null ? formatarBRL(price) : "não definido",
  }));
  return {
    total,
    totalAReceber: formatarBRL(Number(totais?.centavos ?? 0)),
    semValorDefinido: Number(totais?.semValor ?? 0),
    ...(total > rows.length ? { observacao: `A lista mostra as ${rows.length} mais antigas; os totais contam todas as ${total}.` } : {}),
    ...avisoDeNomeRepetido(consultas),
    consultas,
  };
}

/**
 * Pacientes ATIVOS com prontuário incompleto frente à Resolução CFP nº 001/2009,
 * que exige: identificação, avaliação da demanda, objetivos do trabalho, registro da
 * evolução e registro de encaminhamento/encerramento.
 *
 * Aqui olhamos os dois que costumam ficar em branco na correria e são exatamente o
 * que uma fiscalização do CRP aponta: demanda inicial e objetivos terapêuticos.
 * TCLE e anamnese entram como aviso porque sustentam o consentimento.
 *
 * Só diz O QUE falta — nunca o conteúdo clínico de ninguém.
 */
export async function readProntuariosIncompletos(ctx: AiAccessContext, dbOverride?: Db) {
  if (ctx.role !== "therapist" || ctx.therapistId == null) {
    throw new Error("Disponível apenas para terapeuta autenticado");
  }
  const db = dbOverride ?? await getDb();
  if (!db) throw new Error("Database not available");

  const rows = await db.select({
    id: patients.id,
    firstName: patients.firstName,
    lastName: patients.lastName,
    initialDemand: patients.initialDemand,
    therapeuticGoals: patients.therapeuticGoals,
    tcleSignedAt: patients.tcleSignedAt,
    anamnesis: patients.anamnesis,
    createdAt: patients.createdAt,
  }).from(patients)
    .where(and(eq(patients.therapistId, ctx.therapistId), eq(patients.status, "active")));

  const incompletos = rows.flatMap(p => {
    const faltando = pendenciasDoProntuario(p);
    if (!faltando.length) return [];
    return [{
      patientId: p.id,
      paciente: `${p.firstName} ${p.lastName}`.trim(),
      cadastradoEm: fmtSP(p.createdAt, false),
      faltando,
    }];
  }).sort((a, b) => b.faltando.length - a.faltando.length);

  return {
    total: incompletos.length,
    totalAtivos: rows.length,
    exigencia: "Resolução CFP nº 001/2009",
    ...avisoDeNomeRepetido(incompletos),
    pacientes: incompletos,
  };
}

export async function readPatientAppointments(
  ctx: AiAccessContext,
  requestedPatientId?: number,
  dbOverride?: Db,
) {
  const db = dbOverride ?? await getDb();
  if (!db) throw new Error("Database not available");
  const patient = await authorizedPatient(db, ctx, requestedPatientId);
  // Nome do psicólogo responsável POR ESTE paciente (patients.therapistId), para a
  // Luma dizer com quem confirmar o valor — não é a "Beatriz" chumbada, é quem está
  // vinculado ao paciente que perguntou. Para a psicóloga, não: é ela quem pergunta, e
  // o nome dela iria ao provedor de IA sem servir para nada.
  const daPsicologa = ctx.role === "therapist";
  const responsavel = daPsicologa ? [] : await db.select({ name: users.name })
    .from(therapists).innerJoin(users, eq(users.id, therapists.userId))
    .where(eq(therapists.id, patient.therapistId)).limit(1);
  const psicologoResponsavel = responsavel[0]?.name?.trim() || null;
  const comQuemConfirmar = psicologoResponsavel
    ? `confirmar o valor com ${psicologoResponsavel} (psicólogo(a) responsável)`
    : "confirmar o valor com o(a) psicólogo(a) responsável pelo paciente";

  const rows = await db.select({
    id: appointments.id,
    scheduledAt: appointments.scheduledAt,
    duration: appointments.duration,
    status: appointments.status,
    confirmedAt: appointments.confirmedAt,
    price: appointments.price,
    paid: appointments.paid,
  }).from(appointments)
    .where(and(eq(appointments.patientId, patient.id), eq(appointments.therapistId, patient.therapistId)))
    .orderBy(desc(appointments.scheduledAt)).limit(20);

  // "Próxima consulta": a agendada mais perto de acontecer (>= agora). Deixa a
  // Luma responder direto "quando é a próxima consulta" sem ter que deduzir da lista.
  const agora = Date.now();
  const proxima = rows
    .filter((r) => r.status === "scheduled" && new Date(r.scheduledAt).getTime() >= agora)
    .sort((a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime())[0];

  // Valor: com preço definido, expõe o valor real formatado (dado, sem chute); sem
  // preço, não diz número — orienta a confirmar com o responsável (nomeado). O
  // `price` cru (centavos) sai do retorno para não confundir com reais.
  return {
    ...(daPsicologa ? {} : { psicologoResponsavel }),
    proximaConsulta: proxima
      ? { id: proxima.id, horario: fmtSP(proxima.scheduledAt), duration: proxima.duration }
      : null,
    consultas: rows.map(({ scheduledAt, confirmedAt, price, paid, ...rest }) => ({
      ...rest,
      horario: fmtSP(scheduledAt),
      confirmadaEm: confirmedAt ? fmtSP(confirmedAt, false) : null,
      valor: price != null ? formatarBRL(price) : daPsicologa ? "não definido" : `não definido — ${comQuemConfirmar}`,
      pago: paid,
    })),
  };
}

/** Fonte citada numa resposta. Hoje sempre vazio: a Luma não lê registros clínicos. */
export type AiSourceReference = { sourceType: "patient" | "session" | "document"; sourceId: number; patientId: number; requiresReview: boolean };

/**
 * Execução das ações de escrita na agenda.
 *
 * Fica separada da definição das ferramentas porque há DOIS caminhos até aqui:
 * a própria Luma devolvendo o código numa mensagem seguinte, e o botão de
 * confirmação que a terapeuta clica na interface (routers.ts → ai.confirmAction),
 * que não passa pelo modelo. Como o segundo caminho entra direto, cada ação
 * revalida a autorização aqui — nunca confia no que veio guardado na proposta.
 */

const numeroParam = (params: PendingActionParams, chave: string): number => {
  const valor = Number(params[chave]);
  if (!Number.isFinite(valor)) throw new Error(`Parâmetro "${chave}" inválido na ação confirmada`);
  return valor;
};

const textoParam = (params: PendingActionParams, chave: string): string => String(params[chave] ?? "");

async function executarAgendamento(db: Db, ctx: AiAccessContext, params: PendingActionParams): Promise<string> {
  const patient = await authorizedPatient(db, ctx, numeroParam(params, "patientId"));
  const inicio = new Date(textoParam(params, "scheduledAt"));
  if (Number.isNaN(inicio.getTime())) throw new Error("Data da ação confirmada é inválida");
  const duration = numeroParam(params, "duration");
  const semanas = numeroParam(params, "semanas");
  const notes = textoParam(params, "notes").trim() || null;
  const nome = `${patient.firstName} ${patient.lastName}`.trim();
  const SEMANA_MS = 7 * 24 * 60 * 60 * 1000;

  // Recalcula no momento da execução (a agenda pode ter mudado entre a proposta
  // e a confirmação, que pode demorar até o TTL). Pula slots em conflito E os que
  // já passaram — uma confirmação atrasada não pode inserir consulta no passado.
  const agora = Date.now();
  // Checar e gravar com a agenda travada (auditoria de 07/12/2026, item 3).
  const resultado = await comAgendaTravada(db, patient.therapistId, async (tx) => {
    const livres: Date[] = [];
    let emConflito = 0;
    let passados = 0;
    for (let i = 0; i < semanas; i++) {
      const slot = new Date(inicio.getTime() + i * SEMANA_MS);
      if (slot.getTime() < agora) passados++;
      else if (await horarioEmConflito(tx, patient.therapistId, slot, duration)) emConflito++;
      else livres.push(slot);
    }
    if (!livres.length) return null;
    const criadas = await tx.insert(appointments).values(livres.map(slot => ({
      therapistId: patient.therapistId,
      patientId: patient.id,
      scheduledAt: slot,
      duration,
      notes,
      roomToken: nanoid(16),
    }))).returning({ id: appointments.id });
    return { criadas, livres, emConflito, passados };
  });
  if (!resultado) return "Nenhuma consulta agendada: os horários já estão ocupados ou no passado. Sugira outro horário à terapeuta.";
  const { criadas, livres, emConflito, passados } = resultado;
  // Avisa o paciente na hora, como o agendamento pela tela.
  if (process.env.NOTIFICATIONS_ENABLED === "true") void rodarCicloDeNotificacoes();
  const motivos: string[] = [];
  if (emConflito) motivos.push(`${emConflito} por conflito`);
  if (passados) motivos.push(`${passados} no passado`);
  const puladas = motivos.length ? ` ${motivos.join(" e ")} pulada(s).` : "";
  // "começando" pelo primeiro slot REALMENTE criado, não por `inicio` (que pode
  // ter sido pulado por conflito ou por já ter passado).
  return `AGENDADO: ${criadas.length} consulta(s) para ${nome} (${duration} min), começando ${fmtSP(livres[0])}.${puladas} Os avisos serão enviados automaticamente.`;
}

async function executarRemarcacao(db: Db, ctx: AiAccessContext, params: PendingActionParams): Promise<string> {
  const appointmentId = numeroParam(params, "appointmentId");
  const { appt, error } = await findOwnedAppointment(db, ctx, appointmentId);
  if (error || !appt) return error ?? "Consulta não encontrada.";
  const naoAgendada = soAgendada(appt, "remarcar");
  if (naoAgendada) return naoAgendada;
  const when = new Date(textoParam(params, "novoHorario"));
  if (Number.isNaN(when.getTime())) throw new Error("Data da ação confirmada é inválida");
  // A confirmação pode chegar até o TTL depois da proposta: o horário pode ter passado.
  if (when.getTime() < Date.now()) return "O novo horário já passou. Não remarquei. Sugira outro horário à terapeuta.";
  const duration = numeroParam(params, "duration");
  const conflito = await comAgendaTravada(db, appt.therapistId, async (tx) => {
    const ocupado = await horarioEmConflito(tx, appt.therapistId, when, duration, appt.id);
    if (ocupado) return ocupado;
    // Remarcou: a presença confirmada era do horário antigo, e o paciente recebe o
    // aviso do horário novo (auditoria de 07/12/2026, item 4).
    // now() do banco: o dedup compara com o createdAt dos avisos, que também vem dele.
    await tx.update(appointments).set({ scheduledAt: when, duration, confirmedAt: null, remarcadaEm: sql`now()` })
      .where(and(eq(appointments.id, appt.id), eq(appointments.therapistId, appt.therapistId), eq(appointments.status, "scheduled")));
    return null;
  });
  if (conflito) return `CONFLITO DE HORÁRIO: já existe uma consulta às ${fmtSP(conflito, false)}. Não remarquei. Sugira outro horário.`;
  if (process.env.NOTIFICATIONS_ENABLED === "true") void rodarCicloDeNotificacoes();
  return `REMARCADA: consulta #${appointmentId} agora em ${fmtSP(when)}, ${duration} min. O paciente será avisado do horário novo.`;
}

/** A Luma só remarca ou cancela consulta AGENDADA: realizada, falta ou cancelada não (item 3). */
function soAgendada(appt: typeof appointments.$inferSelect, acao: "remarcar" | "cancelar"): string | null {
  if (appt.status === "scheduled") return null;
  if (appt.status === "cancelled") {
    return acao === "remarcar"
      ? `A consulta #${appt.id} está cancelada; agende uma nova em vez de remarcar.`
      : `A consulta #${appt.id} já está cancelada.`;
  }
  const situacao = appt.status === "completed" ? "realizada" : "marcada como falta";
  return `A consulta #${appt.id} já foi ${situacao}; não dá para ${acao}. Se foi engano, ela desfaz na Agenda.`;
}

async function executarCancelamento(db: Db, ctx: AiAccessContext, params: PendingActionParams): Promise<string> {
  const appointmentId = numeroParam(params, "appointmentId");
  const { appt, error } = await findOwnedAppointment(db, ctx, appointmentId);
  if (error || !appt) return error ?? "Consulta não encontrada.";
  const naoAgendada = soAgendada(appt, "cancelar");
  if (naoAgendada) return naoAgendada;
  await db.update(appointments).set({ status: "cancelled" })
    .where(and(eq(appointments.id, appt.id), eq(appointments.therapistId, appt.therapistId), eq(appointments.status, "scheduled")));
  return `CANCELADA: consulta #${appointmentId} de ${fmtSP(appt.scheduledAt, false)}. O aviso de cancelamento será enviado automaticamente.`;
}

async function executarRegistroPagamento(db: Db, ctx: AiAccessContext, params: PendingActionParams): Promise<string> {
  const appointmentId = numeroParam(params, "appointmentId");
  const { appt, error } = await findOwnedAppointment(db, ctx, appointmentId);
  if (error || !appt) return error ?? "Consulta não encontrada.";
  const marcarPago = params.pago !== false;
  // A mesma regra da Agenda: cancelada ou sem valor não vira "paga" (QA de 09/12/2026).
  const motivo = marcarPago ? motivoParaNaoMarcarPaga(appt) : null;
  if (motivo) return `Não marquei a consulta #${appointmentId} como paga: ${motivo}`;
  await db.update(appointments).set({ paid: marcarPago, paidAt: marcarPago ? new Date() : null })
    .where(and(eq(appointments.id, appt.id), eq(appointments.therapistId, appt.therapistId)));
  return `Consulta #${appointmentId} marcada como ${marcarPago ? "paga" : "pendente"}.`;
}

/** Ponto único de escrita na agenda. Só chegam aqui ações já confirmadas. */
export async function executarAcaoAgenda(
  db: Db,
  ctx: AiAccessContext,
  toolName: string,
  params: PendingActionParams,
): Promise<string> {
  if (ctx.role !== "therapist" || ctx.therapistId == null) {
    throw new Error("Apenas a terapeuta autenticada pode alterar a agenda");
  }
  switch (toolName) {
    case "agendar_consulta": return executarAgendamento(db, ctx, params);
    case "remarcar_consulta": return executarRemarcacao(db, ctx, params);
    case "cancelar_consulta": return executarCancelamento(db, ctx, params);
    case "registrar_pagamento": return executarRegistroPagamento(db, ctx, params);
    default: throw new Error(`Ação de agenda desconhecida: ${toolName}`);
  }
}

export function createClinicalTools(
  ctx: AiAccessContext,
  db: Db,
  /** Entrega a ação pendente à interface, que renderiza o botão de confirmação. */
  onPendingAction?: (pending: { code: string; toolName: string; resumo: string }) => void,
  /**
   * A mensagem pede uma ACAO na agenda? As 4 ferramentas de ESCRITA tem os maiores
   * schemas do conjunto (varios parametros cada) e vao em TODA requisicao junto do
   * prompt -- num plano com teto de tokens por minuto, isso pesa. Quando a pergunta
   * nao e de escrita, elas ficam de fora.
   *
   * Usa o MESMO sinal (pareceAcaoDeAgenda) de que o forcarPropostaDeAgenda ja
   * depende: se o detector errar, a escrita ja degradava antes desta mudanca, entao
   * nao estamos criando um ponto de falha novo. O padrao  mantem o
   * comportamento antigo para quem chamar sem informar.
   */
  incluirEscrita = true,
  /** "Quem sumiu" e "prontuários incompletos": ficam de fora no pedido só de agenda. */
  incluirGestao = true,
) {
  const patientIdSchema = z.object({ patientId: z.number().int().positive().optional() });

  /**
   * Trava única das 4 ferramentas de escrita: nenhuma executa. Registra a ação no
   * servidor e avisa a interface, que mostra o cartão com "Confirmar". Só o clique
   * da terapeuta executa (ai.confirmAction → executarAcaoAgenda); por texto, nem
   * com "sim" (auditoria de 07/12/2026, ver action-confirmation.ts).
   */
  const propor = (toolName: string, therapistId: number, params: PendingActionParams, resumo: string): string => {
    const code = issuePendingAction({ therapistId, toolName, params, resumo });
    onPendingAction?.({ code, toolName, resumo });
    return `AINDA NÃO EXECUTADO. ${resumo} A terapeuta está vendo na tela um cartão com o botão "Confirmar": a ação só acontece quando ELA clicar. Você não executa nada, nem se ela responder "sim" por mensagem.`;
  };

  /** Nome do paciente no resumo: só o número da consulta não diz de quem é. */
  const pacienteDa = async (appt: typeof appointments.$inferSelect) =>
    (await getScopedPatientName(db, ctx, appt.patientId)) ?? "paciente";

  // Ferramentas de ESCRITA, só para terapeuta. TODAS só propõem; quem escreve na
  // agenda é executarAcaoAgenda, chamado pelo clique em "Confirmar". Nenhuma toca
  // em prontuário, sessão ou documento.
  const schedulingTools = ctx.role === "therapist" && incluirEscrita ? [
    // AGENDAR (com recorrência semanal opcional)
    tool(async ({ patientId, scheduledAt, durationMinutes, notes, repetirSemanas }) => {
      const patient = await authorizedPatient(db, ctx, patientId);
      const when = parseHorarioSP(scheduledAt);
      if (!when) return "Data/hora inválida. Peça à terapeuta a data e a hora exatas (ex.: 25/08/2026 às 14:00).";
      if (when.getTime() < Date.now()) return "Esse horário já passou. Confirme uma data e hora futuras antes de agendar.";
      const duration = durationMinutes && durationMinutes > 0 ? Math.min(durationMinutes, 480) : 60;
      const semanas = repetirSemanas && repetirSemanas > 0 ? Math.min(repetirSemanas, 12) : 1;
      const nome = `${patient.firstName} ${patient.lastName}`.trim();
      const params = {
        patientId: patient.id,
        scheduledAt: when.toISOString(),
        duration,
        semanas,
        notes: notes?.trim() || "",
      };

      // Conflitos aqui servem só para enriquecer o resumo que a terapeuta lê; a
      // checagem que vale é refeita na execução, com a agenda do momento.
      const SEMANA_MS = 7 * 24 * 60 * 60 * 1000;
      let emConflito = 0;
      for (let i = 0; i < semanas; i++) {
        if (await horarioEmConflito(db, patient.therapistId, new Date(when.getTime() + i * SEMANA_MS), duration)) emConflito++;
      }
      if (emConflito === semanas) return `Todos os horários pedidos já têm consulta na sua agenda (a partir de ${fmtSP(when)}). Não propus nada: sugira outro horário à terapeuta.`;
      const aviso = emConflito ? ` Atenção: ${emConflito} data(s) já têm consulta e serão puladas.` : "";
      // A observação vai gravada na consulta: ela precisa ver o que vai junto.
      const observacao = params.notes ? ` Observação: "${params.notes}".` : "";
      const resumo = semanas > 1
        ? `Agendar ${semanas} consultas semanais com ${nome}, ${duration} min, a partir de ${fmtSP(when)}.${observacao}${aviso}`
        : `Agendar consulta com ${nome} em ${fmtSP(when)}, ${duration} minutos.${observacao}${aviso}`;

      return propor("agendar_consulta", patient.therapistId, params, resumo);
    }, {
      name: "agendar_consulta",
      description: "Propõe criar uma consulta (ou várias semanais, via repetirSemanas) para o paciente autorizado (ESCRITA). Não executa: a terapeuta vê o resumo num cartão e só o clique dela em 'Confirmar' agenda. Checa conflito. Não define preço nem toca em prontuários.",
      schema: z.object({
        patientId: z.number().int().positive().optional(),
        scheduledAt: z.string().min(10).describe("USO INTERNO — nunca mostre este formato nem o peça à pessoa. Preencha você a data e a hora que ela disser em linguagem natural, como 2026-08-25T14:00:00 (horário de Brasília)."),
        durationMinutes: z.number().int().positive().max(480).optional().describe("Duração em minutos (padrão 60)"),
        notes: z.string().trim().max(500).optional().describe("Observação opcional da consulta"),
        repetirSemanas: z.number().int().min(1).max(12).optional().describe("Recorrência: repetir semanalmente por N semanas (padrão 1)"),
      }),
    }),

    // REMARCAR
    tool(async ({ appointmentId, patientId, novoHorario, novaDuracaoMinutos }) => {
      const { appt, error } = await findOwnedAppointment(db, ctx, appointmentId, patientId);
      if (error || !appt) return error ?? "Consulta não encontrada.";
      const naoAgendada = soAgendada(appt, "remarcar");
      if (naoAgendada) return naoAgendada;
      const when = parseHorarioSP(novoHorario);
      if (!when) return "Novo horário inválido. Peça a data e a hora exatas.";
      if (when.getTime() < Date.now()) return "O novo horário já passou. Escolha uma data futura.";
      const duration = novaDuracaoMinutos && novaDuracaoMinutos > 0 ? Math.min(novaDuracaoMinutos, 480) : (appt.duration ?? 60);
      const conflito = await horarioEmConflito(db, appt.therapistId, when, duration, appt.id);
      if (conflito) return `CONFLITO DE HORÁRIO: já existe uma consulta às ${fmtSP(conflito, false)}. Não remarquei. Sugira outro horário.`;
      const params = { appointmentId: appt.id, novoHorario: when.toISOString(), duration };
      const resumo = `Mover a consulta de ${await pacienteDa(appt)} (#${appointmentId}) de ${fmtSP(appt.scheduledAt, false)} para ${fmtSP(when)}, ${duration} min.`;

      return propor("remarcar_consulta", appt.therapistId, params, resumo);
    }, {
      name: "remarcar_consulta",
      description: "Propõe mudar a data/hora (e opcionalmente a duração) de uma consulta existente (ESCRITA). Descubra o número da consulta consultando os agendamentos. Não executa: só o clique da terapeuta em 'Confirmar' remarca. Checa conflito.",
      schema: z.object({
        appointmentId: z.number().int().positive(),
        patientId: z.number().int().positive().optional(),
        novoHorario: z.string().min(10).describe("USO INTERNO — nunca mostre este formato nem o peça à pessoa. Preencha você o novo horário que ela disser, como 2026-08-25T14:00:00 (horário de Brasília)."),
        novaDuracaoMinutos: z.number().int().positive().max(480).optional(),
      }),
    }),

    // CANCELAR
    tool(async ({ appointmentId, patientId }) => {
      const { appt, error } = await findOwnedAppointment(db, ctx, appointmentId, patientId);
      if (error || !appt) return error ?? "Consulta não encontrada.";
      const naoAgendada = soAgendada(appt, "cancelar");
      if (naoAgendada) return naoAgendada;
      const params = { appointmentId: appt.id };
      const resumo = `Cancelar a consulta de ${await pacienteDa(appt)} (#${appointmentId}) de ${fmtSP(appt.scheduledAt, false)}.`;

      return propor("cancelar_consulta", appt.therapistId, params, resumo);
    }, {
      name: "cancelar_consulta",
      description: "Propõe cancelar uma consulta existente (ESCRITA; marca status cancelada). Descubra o número da consulta consultando os agendamentos. Não executa: só o clique da terapeuta em 'Confirmar' cancela.",
      schema: z.object({
        appointmentId: z.number().int().positive(),
        patientId: z.number().int().positive().optional(),
      }),
    }),

    // REGISTRAR PAGAMENTO
    tool(async ({ appointmentId, patientId, pago }) => {
      const { appt, error } = await findOwnedAppointment(db, ctx, appointmentId, patientId);
      if (error || !appt) return error ?? "Consulta não encontrada.";
      const marcarPago = pago !== false; // padrão: marcar como paga
      const motivo = marcarPago ? motivoParaNaoMarcarPaga(appt) : null;
      if (motivo) return `Não dá para marcar como paga a consulta #${appt.id}: ${motivo}`;
      const params = { appointmentId: appt.id, pago: marcarPago };
      const valor = appt.price != null ? formatarBRL(appt.price) : "sem valor definido";
      const resumo = `Marcar como ${marcarPago ? "paga" : "pendente"} a consulta de ${await pacienteDa(appt)} (#${appointmentId}) de ${fmtSP(appt.scheduledAt, false)}, ${valor}.`;

      return propor("registrar_pagamento", appt.therapistId, params, resumo);
    }, {
      name: "registrar_pagamento",
      description: "Propõe marcar uma consulta como paga ou pendente (ESCRITA; controle financeiro simples). Descubra o número da consulta consultando os agendamentos. Não executa: só o clique da terapeuta em 'Confirmar' registra. pago=false volta para pendente.",
      schema: z.object({
        appointmentId: z.number().int().positive(),
        patientId: z.number().int().positive().optional(),
        pago: z.boolean().optional().describe("true (padrão) marca paga; false volta para pendente"),
      }),
    }),
  ] : [];

  // Agenda da própria profissional (todos os pacientes). Só faz sentido — e só é
  // autorizada — no papel de terapeuta; o paciente usa get_my_appointments.
  const agendaDoProfissional = ctx.role === "therapist" ? [
    tool(async () => JSON.stringify(await readTherapistAgenda(ctx, db)), {
      name: "get_minha_agenda",
      description: "Agenda do PRÓPRIO profissional, todos os pacientes. Para 'meu próximo paciente', 'o que tenho hoje/amanhã/na semana', 'quem não confirmou'. Sem patientId. Retorna proximaConsulta, naoConfirmadas e as próximas consultas (paciente, horário, duração, valor, pago, confirmadaPeloPaciente).",
      schema: z.object({}),
    }),
    ...(incluirGestao ? [tool(async ({ diasSemContato }) => JSON.stringify(await readPacientesSemRetorno(ctx, diasSemContato ?? 30, db)), {
      name: "get_pacientes_sem_retorno",
      description: "Pacientes ATIVOS sem consulta há N dias (padrão 30) e sem nenhuma marcada — o 'quem sumiu'. Sem patientId. Retorna nome, última consulta, dias sem consulta, nuncaTeveConsulta e encerramentoRegistrado. Sem conteúdo clínico.",
      schema: z.object({
        diasSemContato: z.number().int().positive().max(365).optional()
          .describe("Quantos dias sem consulta para considerar sumido (padrão 30)"),
      }),
    }),
    tool(async () => JSON.stringify(await readProntuariosIncompletos(ctx, db)), {
      name: "get_prontuarios_incompletos",
      description: "Pacientes ATIVOS com prontuario incompleto pela Resolucao CFP 001/2009 (falta demanda inicial, objetivos, TCLE ou anamnese). Para 'o que falta preencher', 'estou em dia com o CRP'. Sem patientId. Diz so O QUE falta, nunca conteudo clinico.",
      schema: z.object({}),
    })] : []),
    tool(async () => JSON.stringify(await readPendenciasFinanceiras(ctx, db)), {
      name: "get_pendencias_financeiras",
      description: "Consultas JÁ REALIZADAS e não pagas — 'quem está devendo', 'o que tenho a receber'. Sem patientId. Retorna totalAReceber, semValorDefinido e a lista (paciente, data, valor).",
      schema: z.object({}),
    }),
  ] : [];

  const consultaDeAgendamentos = tool(async ({ patientId }) => JSON.stringify(await readPatientAppointments(ctx, patientId, db)), {
    name: ctx.role === "therapist" ? "get_patient_appointments" : "get_my_appointments",
    description: ctx.role === "therapist"
      ? "Consulta somente leitura os agendamentos de um paciente. Retorna 'consultas' — cada uma com 'valor' (em reais, ou 'não definido') e 'pago'. É a ÚNICA fonte para preço/pagamento — nunca estime um valor. Informe patientId."
      : "Consulta somente leitura os agendamentos autorizados. Retorna 'psicologoResponsavel' (nome do profissional vinculado ao paciente) e 'consultas' — cada uma com 'valor' (em reais quando definido, ou a orientação de confirmar com o responsável, já nomeado, quando não houver) e 'pago'. É a ÚNICA fonte para preço/pagamento — nunca estime um valor.",
    schema: patientIdSchema,
  });

  // Fora do papel de terapeuta, só a própria agenda. O ai.chat já é só da
  // psicóloga; isto é a segunda barreira, para um chamador futuro que monte as
  // ferramentas com outro papel.
  if (ctx.role !== "therapist") return [consultaDeAgendamentos];

  // Nenhuma ferramenta lê CONTEÚDO clínico (sessões, documentos, preparo, busca):
  // a Luma ajuda com a ESTRUTURA do prontuário, não com os dados dos pacientes,
  // que iriam para o provedor de IA nos EUA (decisão de 2026-10-28). A agenda
  // fica: nome, horário e valor, sem conteúdo clínico.
  return [
    ...agendaDoProfissional,
    consultaDeAgendamentos,
    ...schedulingTools,
  ];
}
