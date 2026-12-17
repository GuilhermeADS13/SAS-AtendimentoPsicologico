import { TRPCError } from "@trpc/server";
import { and, count, eq, gt, gte, inArray, or, sql } from "drizzle-orm";
import {
  aiAuditEvents,
  aiConversations,
  aiMessages,
  appointmentParticipants,
  appointments,
  assinaturas,
  chatMessages,
  documents,
  patients,
  sessionNotes,
  sessions,
  therapists,
  users,
} from "../drizzle/schema";
import {
  MENSAGEM_ASSINATURA_VENCIDA,
  decidirTesteEFundador,
  ehCortesia,
  fimDoTeste,
  normalizarDocumento,
  situacaoDaAssinatura,
} from "../shared/assinatura";
import { DIAS_PARA_O_PRIMEIRO_PACIENTE, planoEfetivo, planoPorId, valorDoPlano } from "../shared/precos";
import type { getDb } from "./db";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

/**
 * Pacientes que entram na conta (decisão de 2026-10-26): os cadastrados, menos
 * os inativos/arquivados e menos quem SÓ participa de chamada em grupo (o cônjuge,
 * o outro responsável) — está em appointmentParticipants e não tem consulta própria.
 *
 * A exceção é só para acompanhante (auditoria de 07/12/2026, item 15): se a
 * psicóloga usa com a pessoa algo individual (sessão, anotação, documento ou
 * chat), ela conta. Sem isso, dava para cadastrar pacientes como "participantes"
 * e ficar num plano menor.
 */
export async function contarPacientesCobrados(db: Db, therapistId: number): Promise<number> {
  const [linha] = await db
    .select({ n: count() })
    .from(patients)
    .where(
      and(
        eq(patients.therapistId, therapistId),
        inArray(patients.status, ["active", "pending"]),
        sql`NOT (
          EXISTS (SELECT 1 FROM ${appointmentParticipants} WHERE ${appointmentParticipants.patientId} = ${patients.id})
          AND NOT EXISTS (SELECT 1 FROM ${appointments} WHERE ${appointments.patientId} = ${patients.id})
          AND NOT EXISTS (SELECT 1 FROM ${sessions} WHERE ${sessions.patientId} = ${patients.id})
          AND NOT EXISTS (SELECT 1 FROM ${sessionNotes} WHERE ${sessionNotes.patientId} = ${patients.id})
          AND NOT EXISTS (SELECT 1 FROM ${documents} WHERE ${documents.patientId} = ${patients.id})
          AND NOT EXISTS (SELECT 1 FROM ${chatMessages} WHERE ${chatMessages.patientId} = ${patients.id})
        )`,
      ),
    );
  return Number(linha?.n ?? 0);
}

/** Meia-noite de hoje em Brasília (UTC−3; o Brasil não tem mais horário de verão). */
export function inicioDoDiaEmBrasilia(agora: Date = new Date()): Date {
  const TRES_HORAS = 3 * 60 * 60 * 1000;
  const DIA = 24 * 60 * 60 * 1000;
  return new Date(Math.floor((agora.getTime() - TRES_HORAS) / DIA) * DIA + TRES_HORAS);
}

/** Perguntas feitas hoje à Luma clínica por esta conta. */
export async function perguntasDaLumaHoje(db: Db, userId: number): Promise<number> {
  const [linha] = await db
    .select({ n: count() })
    .from(aiMessages)
    .innerJoin(aiConversations, eq(aiConversations.id, aiMessages.conversationId))
    .where(
      and(
        eq(aiConversations.userId, userId),
        eq(aiMessages.role, "user"),
        gte(aiMessages.createdAt, inicioDoDiaEmBrasilia()),
      ),
    );
  return Number(linha?.n ?? 0);
}

/**
 * Perguntas de hoje em que a Luma falhou (provedor fora do ar, tempo esgotado).
 * Não gastam a cota, mas cada uma já chamou o provedor de IA, cuja cota grátis é
 * dividida entre todas: elas têm um teto próprio, do mesmo tamanho da cota
 * (auditoria de 07/12/2026).
 */
export const ACAO_PERGUNTA_QUE_FALHOU = "chat_failed";
export async function falhasDaLumaHoje(db: Db, userId: number): Promise<number> {
  const [linha] = await db
    .select({ n: count() })
    .from(aiAuditEvents)
    .where(
      and(
        eq(aiAuditEvents.userId, userId),
        eq(aiAuditEvents.action, ACAO_PERGUNTA_QUE_FALHOU),
        gte(aiAuditEvents.createdAt, inicioDoDiaEmBrasilia()),
      ),
    );
  return Number(linha?.n ?? 0);
}

async function perfilDaPsicologa(db: Db, userId: number) {
  const [perfil] = await db.select({ id: therapists.id }).from(therapists).where(eq(therapists.userId, userId)).limit(1);
  return perfil ?? null;
}

/**
 * Tudo o que a tela "Seu plano" mostra e o que os bloqueios decidem. Admin não
 * tem assinatura: é a dona do sistema (liberado e sem cota).
 */
export async function resumoDaAssinatura(db: Db, user: { id: number; role: string }) {
  const perfil = await perfilDaPsicologa(db, user.id);
  const admin = user.role === "admin";
  const [assinatura] = perfil
    ? await db.select().from(assinaturas).where(eq(assinaturas.therapistId, perfil.id)).limit(1)
    : [];
  // Cortesia não paga, mas segue com as cotas do plano; sem cota é só a admin.
  const isento = admin || ehCortesia(assinatura?.pagoAte);
  const pacientes = perfil ? await contarPacientesCobrados(db, perfil.id) : 0;
  // Plano escolhido por ela; o efetivo só é maior se os pacientes já passaram do teto.
  const planoEscolhido = assinatura?.plano ?? "pro";
  const plano = planoEfetivo(planoEscolhido, pacientes);
  // A admin vê a situação real da assinatura dela (para testar a tela), mas
  // nunca é bloqueada: quem decide o bloqueio é exigirAssinaturaAtiva/psicologaLiberada.
  const situacao = situacaoDaAssinatura(assinatura ?? null);
  const ciclo = assinatura?.ciclo ?? "mensal";
  const fundador = assinatura?.fundador ?? false;
  return {
    isento,
    /** Isenta sem ser a admin: a tela esconde o pagamento e fala com ela, não com quem testa. */
    cortesia: isento && !admin,
    pacientes,
    plano,
    planoEscolhido,
    situacao,
    ciclo,
    fundador,
    diaVencimento: assinatura?.diaVencimento ?? null,
    /** Mensalidade combinada pelo admin (sob medida); null = tabela do plano. */
    valorCombinado: assinatura?.valorCombinado ?? null,
    valorCentavos: valorDoPlano(pacientes, planoEscolhido, { fundador, ciclo, combinado: assinatura?.valorCombinado }),
    lumaHoje: await perguntasDaLumaHoje(db, user.id),
    /** Null = sem limite (admin). No Sob medida manda o combinado; sem ele, a cota do Coro. */
    lumaLimite: admin ? null : limitesDoPlano(plano, assinatura).lumaPorDia,
    anexoMaxMb: admin ? null : limitesDoPlano(plano, assinatura).anexoMb,
    recursos: recursosDoPlano(plano, admin, situacao.motivo === "teste"),
  };
}

/**
 * Cota da Luma e teto do anexo. Combinado SÓ no plano Sob medida (decisão de
 * 2026-10-27, quando ele se chamava Coro): vale o que o admin combinou, e sem nada
 * combinado, o do maior plano da tabela (o Coro). Os da tabela usam sempre os do plano.
 */
export function limitesDoPlano(
  plano: { ate: number | null; perguntasLumaPorDia: number | null; anexoMaxMb: number | null },
  sobMedida: { lumaPorDia: number | null; anexoMb: number | null } | null | undefined,
) {
  const combinado = plano.ate === null;
  const maiorDaTabela = planoPorId("coro");
  return {
    lumaPorDia: (combinado ? sobMedida?.lumaPorDia : null) ?? plano.perguntasLumaPorDia ?? maiorDaTabela.perguntasLumaPorDia ?? 25,
    anexoMb: (combinado ? sobMedida?.anexoMb : null) ?? plano.anexoMaxMb ?? maiorDaTabela.anexoMaxMb ?? 20,
  };
}

/** Barra o USO NOVO (agendar, chamada, Luma) quando o teste/Pix venceu. */
export async function exigirAssinaturaAtiva(db: Db, user: { id: number; role: string }): Promise<void> {
  if (user.role === "admin") return;
  const perfil = await perfilDaPsicologa(db, user.id);
  if (!perfil) return; // sem perfil, as próprias rotas já recusam
  const [a] = await db.select().from(assinaturas).where(eq(assinaturas.therapistId, perfil.id)).limit(1);
  if (!situacaoDaAssinatura(a ?? null).liberado) {
    throw new TRPCError({ code: "FORBIDDEN", message: MENSAGEM_ASSINATURA_VENCIDA });
  }
}

/** Para a sala de vídeo, que só conhece o therapistId da consulta. */
export async function psicologaLiberada(db: Db, therapistId: number): Promise<boolean> {
  const [linha] = await db
    .select({ role: users.role, testeAte: assinaturas.testeAte, pagoAte: assinaturas.pagoAte, testeAguardando: assinaturas.testeAguardando, createdAt: assinaturas.createdAt, temAssinatura: assinaturas.id })
    .from(therapists)
    .innerJoin(users, eq(users.id, therapists.userId))
    .leftJoin(assinaturas, eq(assinaturas.therapistId, therapists.id))
    .where(eq(therapists.id, therapistId))
    .limit(1);
  return !!linha && liberadaPelaLinha(linha);
}

/** Admin sempre; psicóloga, pela assinatura. A mesma regra na sala de vídeo e na busca de psicólogas. */
export function liberadaPelaLinha(linha: {
  role: string;
  temAssinatura: number | null;
  testeAte: Date | null;
  pagoAte: Date | null;
  testeAguardando: boolean | null;
  createdAt: Date | null;
}): boolean {
  if (linha.role === "admin") return true;
  return situacaoDaAssinatura(
    linha.temAssinatura ? { testeAte: linha.testeAte, pagoAte: linha.pagoAte, testeAguardando: linha.testeAguardando ?? false, createdAt: linha.createdAt } : null,
  ).liberado;
}

/**
 * Plano que vale para esta psicóloga (escolhido, ou maior se os pacientes já
 * passaram do teto), com a contagem. `admin` = isenta de cotas.
 */
export async function planoDaPsicologa(db: Db, therapistId: number) {
  const [linha] = await db
    .select({
      role: users.role,
      escolhido: assinaturas.plano,
      lumaPorDia: assinaturas.lumaPorDia,
      anexoMb: assinaturas.anexoMb,
      testeAte: assinaturas.testeAte,
      pagoAte: assinaturas.pagoAte,
      testeAguardando: assinaturas.testeAguardando,
      createdAt: assinaturas.createdAt,
    })
    .from(therapists)
    .innerJoin(users, eq(users.id, therapists.userId))
    .leftJoin(assinaturas, eq(assinaturas.therapistId, therapists.id))
    .where(eq(therapists.id, therapistId))
    .limit(1);
  const pacientes = await contarPacientesCobrados(db, therapistId);
  const escolhido = linha?.escolhido ?? "pro";
  const plano = planoEfetivo(escolhido, pacientes);
  const admin = linha?.role === "admin";
  const emTeste =
    situacaoDaAssinatura(
      linha ? { testeAte: linha.testeAte, pagoAte: linha.pagoAte, testeAguardando: linha.testeAguardando ?? false, createdAt: linha.createdAt } : null,
    ).motivo === "teste";
  return { admin, escolhido, pacientes, plano, limites: limitesDoPlano(plano, linha), recursos: recursosDoPlano(plano, admin, emTeste) };
}

/**
 * Recursos que dependem do plano (2026-10-28, faixas de 2026-11-12): a Luma no
 * prontuário e o relatório da clínica, os dois do Canto para cima (desde 2026-12-17).
 * No teste grátis vale "tudo liberado", como
 * promete a página de preços; a admin não tem trava.
 */
export function recursosDoPlano(
  plano: { lumaNoProntuario: boolean; relatorioDeGestao: boolean },
  admin: boolean,
  emTeste: boolean,
) {
  const tem = (doPlano: boolean) => admin || emTeste || doPlano;
  return {
    lumaNoProntuario: tem(plano.lumaNoProntuario),
    relatorioDeGestao: tem(plano.relatorioDeGestao),
  };
}

/** Limite de anexo (MB) das conversas desta psicóloga; null = sem limite do plano. */
export async function anexoMaxMbDaPsicologa(db: Db, therapistId: number): Promise<number | null> {
  const p = await planoDaPsicologa(db, therapistId);
  if (p.admin) return null;
  return p.limites.anexoMb;
}

/**
 * Barra cadastrar (ou reativar) um paciente acima do teto do plano ESCOLHIDO —
 * ela sobe de plano na aba Assinatura antes. Admin não tem teto.
 */
export async function exigirVagaNoPlano(db: Db, therapistId: number): Promise<void> {
  const { vagas, plano, ate } = await vagasNoPlano(db, therapistId);
  if (vagas === null || vagas > 0) return;
  throw new TRPCError({
    code: "FORBIDDEN",
    message: `Seu plano ${plano} vai até ${ate} pacientes. Para cadastrar mais, mude de plano na aba Assinatura.`,
  });
}

/**
 * Quantos pacientes ainda cabem no plano ESCOLHIDO. null = sem teto (Sob medida, admin).
 * É a única conta do teto: o cadastro de um (`exigirVagaNoPlano`) e a importação
 * em lote (patients.importar) passam por aqui.
 */
export async function vagasNoPlano(db: Db, therapistId: number): Promise<{ vagas: number | null; plano: string; ate: number | null }> {
  const p = await planoDaPsicologa(db, therapistId);
  const atual = planoPorId(p.escolhido);
  if (p.admin || atual.ate === null) return { vagas: null, plano: atual.nome, ate: atual.ate };
  return { vagas: Math.max(0, atual.ate - p.pacientes), plano: atual.nome, ate: atual.ate };
}

/**
 * Começa a contar os dias do teste: chamada ao cadastrar paciente. Só a primeira
 * chamada muda algo, porque o WHERE deixa de casar assim que `testeAguardando` cai.
 * Fora do prazo não começa: cadastrar paciente não exige assinatura ativa, então
 * sem essa trava um cadastro tardio reabriria o teste de quem já pausou.
 */
export async function iniciarTesteNoPrimeiroPaciente(db: Db, therapistId: number, agora: Date = new Date()): Promise<void> {
  const aprovadaDepoisDe = new Date(agora.getTime() - DIAS_PARA_O_PRIMEIRO_PACIENTE * 24 * 60 * 60 * 1000);
  await db
    .update(assinaturas)
    .set({ testeAte: fimDoTeste(agora), testeAguardando: false })
    .where(and(eq(assinaturas.therapistId, therapistId), eq(assinaturas.testeAguardando, true), gt(assinaturas.createdAt, aprovadaDepoisDe)));
}

/**
 * Cria a assinatura na aprovação com o direito ao teste, a não ser que o CRP ou
 * o celular já tenham usado um (conta nova da mesma pessoa). Idempotente.
 */
export async function criarAssinaturaNaAprovacao(
  db: Db,
  { therapistId, crp, celular }: { therapistId: number; crp: string; celular: string | null },
): Promise<{ ganhouTeste: boolean; fundador: boolean }> {
  const [existente] = await db.select().from(assinaturas).where(eq(assinaturas.therapistId, therapistId)).limit(1);
  if (existente) return { ganhouTeste: !!existente.testeAte || existente.testeAguardando, fundador: existente.fundador };

  const crpLimpo = normalizarDocumento(crp);
  const celularLimpo = normalizarDocumento(celular) || null;
  const anteriores = await db
    .select({ fundador: assinaturas.fundador })
    .from(assinaturas)
    .where(celularLimpo ? or(eq(assinaturas.crp, crpLimpo), eq(assinaturas.celular, celularLimpo)) : eq(assinaturas.crp, crpLimpo));
  const [{ n: fundadoresAtuais }] = await db.select({ n: count() }).from(assinaturas).where(eq(assinaturas.fundador, true));

  const decisao = decidirTesteEFundador({ anteriores, fundadoresAtuais: Number(fundadoresAtuais) });
  await db
    .insert(assinaturas)
    .values({ therapistId, crp: crpLimpo, celular: celularLimpo, testeAguardando: decisao.testeAguardando, fundador: decisao.fundador })
    .onConflictDoNothing({ target: assinaturas.therapistId });
  return { ganhouTeste: decisao.testeAguardando, fundador: decisao.fundador };
}
