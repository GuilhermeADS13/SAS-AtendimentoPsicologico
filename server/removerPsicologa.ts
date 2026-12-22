/**
 * "Remover" psicóloga (só admin, tela de Solicitações).
 *
 * Tira o acesso na hora e apaga o que é dela. O prontuário é a exceção: a Resolução
 * CFP 001/2009 manda guardar por 5 anos, então paciente com registro é ARQUIVADO,
 * nunca apagado, e o nome, o e-mail e o CRP dela ficam para dizer de quem é a guarda.
 * Sem nenhum prontuário, a conta sai por inteiro.
 *
 * A conta do PACIENTE é dele: aqui só mexe na ficha.
 */
import { TRPCError } from "@trpc/server";
import { and, eq, gt, inArray, isNull, lte, ne, notInArray, or, sql } from "drizzle-orm";
import {
  aiConversations, aiMemories, aiMessageFeedback, aiMessages, aparelhosConfiaveis, appointmentParticipants,
  appointments, assinaturas, chatMessages, convitesEnviados, documents, ferias, horariosParaConhecer, listaDeEspera,
  notifications, patients, pedidosParaConhecer, recusasDeConvite, sessionNotes, sessions, therapistRequests,
  therapists, users, videoCalls,
} from "../drizzle/schema";
import type { getDb } from "./db";
import { encerrarTodasAsSessoes } from "./sessoesDaConta";
import { removeAvatarFile, removeDocumentFile } from "./storage";
import { uidSupabase } from "./storageKeys";
import { apagarConta, bloquearLogin } from "./supabaseAdmin";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * Apaga fichas SEM prontuário e tudo que é delas. Não há FK no banco para a maioria
 * das tabelas (sem cascade), então cada uma sai aqui. Quem chama já conferiu que a
 * ficha é da psicóloga e que não há registro. Devolve os anexos do chat, para apagar
 * do Storage depois do commit.
 */
export async function apagarFichasSemProntuario(tx: Tx, therapistId: number, ids: number[]): Promise<string[]> {
  if (!ids.length) return [];
  const consultas = tx.select({ id: appointments.id }).from(appointments).where(inArray(appointments.patientId, ids));
  await tx.delete(notifications).where(inArray(notifications.appointmentId, consultas));
  await tx.delete(appointmentParticipants).where(
    or(inArray(appointmentParticipants.appointmentId, consultas), inArray(appointmentParticipants.patientId, ids)),
  );
  await tx.delete(videoCalls).where(inArray(videoCalls.patientId, ids));
  await tx.delete(appointments).where(inArray(appointments.patientId, ids));
  const doChat = await tx
    .delete(chatMessages)
    .where(and(eq(chatMessages.therapistId, therapistId), inArray(chatMessages.patientId, ids)))
    .returning({ fileKey: chatMessages.fileKey });
  const conversas = await tx.select({ id: aiConversations.id }).from(aiConversations)
    .where(and(eq(aiConversations.therapistId, therapistId), inArray(aiConversations.patientId, ids)));
  await apagarConversasDaLuma(tx, conversas.map((c) => c.id));
  await tx.delete(aiMemories).where(and(eq(aiMemories.therapistId, therapistId), inArray(aiMemories.patientId, ids)));
  await tx.delete(patients).where(and(eq(patients.therapistId, therapistId), inArray(patients.id, ids)));
  return doChat.map((m) => m.fileKey).filter((k): k is string => Boolean(k));
}

async function apagarConversasDaLuma(tx: Tx, ids: number[]) {
  if (!ids.length) return;
  await tx.delete(aiMessageFeedback).where(
    inArray(aiMessageFeedback.messageId, tx.select({ id: aiMessages.id }).from(aiMessages).where(inArray(aiMessages.conversationId, ids))),
  );
  await tx.delete(aiMessages).where(inArray(aiMessages.conversationId, ids));
  await tx.delete(aiConversations).where(inArray(aiConversations.id, ids));
}

/**
 * Separa as fichas: `guardar` tem algum registro do atendimento; `apagar` não tem nenhum.
 * Na dúvida, guarda. Por isso conta também o que o "Excluir" da grade não olha: campo
 * clínico preenchido na ficha, chamada feita e consulta que já passou sem ser cancelada
 * (ela pode ter atendido e esquecido de marcar como realizada).
 */
async function separarFichas(tx: Tx | Db, therapistId: number) {
  const fichas = await tx.select().from(patients).where(eq(patients.therapistId, therapistId));
  const ids = fichas.map((f) => f.id);
  if (!ids.length) return { guardar: [] as number[], apagar: [] as number[] };
  const jaPassou = and(ne(appointments.status, "cancelled"), lte(appointments.scheduledAt, sql`now()`));
  const comRegistro = new Set<number>();
  const achados = await Promise.all([
    tx.select({ id: sessions.patientId }).from(sessions).where(inArray(sessions.patientId, ids)),
    tx.select({ id: sessionNotes.patientId }).from(sessionNotes).where(inArray(sessionNotes.patientId, ids)),
    tx.select({ id: documents.patientId }).from(documents).where(inArray(documents.patientId, ids)),
    tx.select({ id: videoCalls.patientId }).from(videoCalls).where(inArray(videoCalls.patientId, ids)),
    tx.select({ id: appointments.patientId }).from(appointments)
      .where(and(inArray(appointments.patientId, ids), or(eq(appointments.status, "completed"), jaPassou))),
    // Participante extra (casal, pais): o registro está na consulta do paciente principal.
    tx.select({ id: appointmentParticipants.patientId }).from(appointmentParticipants)
      .innerJoin(appointments, eq(appointments.id, appointmentParticipants.appointmentId))
      .where(and(inArray(appointmentParticipants.patientId, ids), or(eq(appointments.status, "completed"), jaPassou))),
  ]);
  for (const linhas of achados) for (const l of linhas) comRegistro.add(l.id);
  for (const f of fichas) {
    if (
      f.initialDemand?.trim() || f.therapeuticGoals?.trim() || f.dischargeSummary?.trim() || f.medicalHistory?.trim() ||
      f.anamnesis || f.tcle || f.tcleSignedAt || f.dischargedAt
    ) comRegistro.add(f.id);
  }
  return { guardar: ids.filter((id) => comRegistro.has(id)), apagar: ids.filter((id) => !comRegistro.has(id)) };
}

const consultasFuturas = (therapistId: number) =>
  and(eq(appointments.therapistId, therapistId), eq(appointments.status, "scheduled"), gt(appointments.scheduledAt, sql`now()`));

async function contaDaPsicologa(tx: Tx | Db, therapistId: number) {
  const [conta] = await tx
    .select({ userId: users.id, openId: users.openId, nome: users.name, email: users.email, role: users.role, crp: therapists.crp, photoKey: therapists.photoKey })
    .from(therapists)
    .innerJoin(users, eq(users.id, therapists.userId))
    .where(eq(therapists.id, therapistId))
    .limit(1);
  if (!conta) throw new TRPCError({ code: "NOT_FOUND", message: "Psicóloga não encontrada." });
  if (conta.role === "admin") throw new TRPCError({ code: "BAD_REQUEST", message: "A conta do admin não pode ser removida por aqui." });
  if (conta.role !== "therapist") throw new TRPCError({ code: "BAD_REQUEST", message: "Essa psicóloga já foi removida." });
  return conta;
}

/** O que vai acontecer, para o admin ler antes de confirmar. Só lê. */
export async function previaDaRemocao(db: Db, therapistId: number) {
  const conta = await contaDaPsicologa(db, therapistId);
  const { guardar, apagar } = await separarFichas(db, therapistId);
  const futuras = await db.select({ id: appointments.id }).from(appointments).where(consultasFuturas(therapistId));
  return {
    nome: conta.nome, email: conta.email, crp: conta.crp,
    pacientesArquivados: guardar.length, pacientesApagados: apagar.length, consultasCanceladas: futuras.length,
  };
}

export async function removerPsicologa(db: Db, therapistId: number) {
  const r = await db.transaction(async (tx) => {
    // Trava o perfil: dois cliques não removem duas vezes.
    await tx.select({ id: therapists.id }).from(therapists).where(eq(therapists.id, therapistId)).for("update");
    const conta = await contaDaPsicologa(tx, therapistId);
    const { guardar, apagar } = await separarFichas(tx, therapistId);
    const futuras = await tx.select({ id: appointments.id }).from(appointments).where(consultasFuturas(therapistId));

    const anexos = await apagarFichasSemProntuario(tx, therapistId, apagar);
    // Cancelada, a consulta entra no aviso automático ao paciente (sendCancellationAlerts).
    await tx.update(appointments).set({ status: "cancelled" }).where(consultasFuturas(therapistId));
    if (guardar.length) await tx.update(patients).set({ status: "archived" }).where(inArray(patients.id, guardar));

    // Conversas dela com a Luma, menos as que falam de paciente com prontuário guardado.
    const conversas = await tx.select({ id: aiConversations.id, patientId: aiConversations.patientId })
      .from(aiConversations).where(eq(aiConversations.userId, conta.userId));
    await apagarConversasDaLuma(tx, conversas.filter((c) => c.patientId === null || !guardar.includes(c.patientId)).map((c) => c.id));
    await tx.delete(aiMemories).where(
      and(eq(aiMemories.userId, conta.userId), guardar.length ? or(isNull(aiMemories.patientId), notInArray(aiMemories.patientId, guardar)) : undefined),
    );

    await tx.delete(pedidosParaConhecer).where(eq(pedidosParaConhecer.therapistId, therapistId));
    await tx.delete(horariosParaConhecer).where(eq(horariosParaConhecer.therapistId, therapistId));
    await tx.delete(listaDeEspera).where(eq(listaDeEspera.therapistId, therapistId));
    await tx.delete(convitesEnviados).where(eq(convitesEnviados.therapistId, therapistId));
    await tx.delete(recusasDeConvite).where(eq(recusasDeConvite.therapistId, therapistId));
    await tx.delete(ferias).where(eq(ferias.therapistId, therapistId));
    await tx.delete(aparelhosConfiaveis).where(eq(aparelhosConfiaveis.userId, conta.userId));
    await tx.delete(therapistRequests).where(eq(therapistRequests.userId, conta.userId));
    // A assinatura fica solta, só com CRP e celular: é o que impede um 2º teste grátis.
    await tx.update(assinaturas).set({ therapistId: null }).where(eq(assinaturas.therapistId, therapistId));

    // Ela também é paciente de alguém? Então a conta continua, só como paciente.
    const [comoPaciente] = await tx.select({ id: patients.id }).from(patients).where(eq(patients.userId, conta.userId)).limit(1);
    const contaApagada = !guardar.length && !comoPaciente;
    if (guardar.length) {
      await tx.update(therapists).set({
        specialties: null, bio: null, formacao: null, publicoAtendido: null, sessionPrice: null, photoKey: null, phone: null,
        noteTemplates: null, prontuarioModel: null, prontuarioModelName: null, contratoModelo: null, contratoModeloNome: null,
        pixTipo: null, pixChave: null, pixCidade: null, cpf: null, endereco: null, naBusca: false, abordagem: null,
        modalidade: null, cidade: null, uf: null,
      }).where(eq(therapists.id, therapistId));
    } else {
      await tx.delete(therapists).where(eq(therapists.id, therapistId));
    }
    if (contaApagada) await tx.delete(users).where(eq(users.id, conta.userId));
    else await tx.update(users).set({ role: "user" }).where(eq(users.id, conta.userId));

    return {
      conta, anexos, contaApagada, continuaPaciente: Boolean(comoPaciente),
      pacientesArquivados: guardar.length, pacientesApagados: apagar.length, consultasCanceladas: futuras.length,
    };
  });

  // Fora do banco, depois do commit: uma falha aqui não devolve o acesso (o papel já
  // mudou), mas o admin precisa saber que o login ainda existe.
  for (const fileKey of r.anexos) await removeDocumentFile(fileKey);
  if (r.conta.photoKey && !r.continuaPaciente) await removeAvatarFile(r.conta.photoKey);
  const uid = uidSupabase(r.conta.openId);
  let loginEncerrado = true;
  if (uid && !r.continuaPaciente) {
    await encerrarTodasAsSessoes(uid);
    try {
      await (r.contaApagada ? apagarConta(uid) : bloquearLogin(uid));
    } catch (e) {
      loginEncerrado = false;
      console.warn("[RemoverPsicologa] login não encerrado no Supabase:", e instanceof Error ? e.message : e);
    }
  }
  return {
    nome: r.conta.nome, loginEncerrado, contaApagada: r.contaApagada, continuaPaciente: r.continuaPaciente,
    pacientesArquivados: r.pacientesArquivados, pacientesApagados: r.pacientesApagados, consultasCanceladas: r.consultasCanceladas,
  };
}
