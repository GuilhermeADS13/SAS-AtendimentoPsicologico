import { COOKIE_NAME } from "@shared/const";
import { anamneseSchema, tcleSchema, noteTemplatesSchema } from "@shared/prontuario";
import { TAMANHO_MAXIMO_DO_CONTRATO, contratoTextoSchema } from "@shared/contrato";
import { tipoParaPacienteSchema } from "@shared/documentosDoPaciente";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { publicProcedure, contaProcedure, protectedProcedure, therapistProcedure, adminProcedure, router } from "./_core/trpc";
import { z } from "zod";
import { STUN_PADRAO, iceServersParaChamada } from "./turn";
import { getDb } from "./db";
import { aiAuditEvents, aiConversations, aiMemories, aiMessages, aiMessageFeedback, patients, listaDeEspera, appointments, appointmentParticipants, sessions, documents, therapists, sessionNotes, videoCalls, notifications, therapistRequests, users, chatMessages, assinaturas, convitesEnviados, feedbacks, avisosDoAdmin } from "../drizzle/schema";
import { signDocumentUrl, downloadDocumentFile, apagarArquivoDoDocumento, removeDocumentFile as removeStorageFile, assinarFotos } from "./storage";
import { conferirArquivoEnviado } from "./espacoDeArquivos";
import { extractClinicalDocument, textoSemCortes } from "./ai/document-ingestion";
import {
  COOKIE_DO_APARELHO,
  DIAS_DE_APARELHO_CONFIAVEL,
  confirmarCodigoDeAparelho,
  enviarCodigoDeAparelho,
  listarAparelhos,
  mascararEmail,
  removerAparelho,
  removerTodosOsAparelhos,
} from "./aparelhos";
import { nomeDoNavegador } from "../shared/navegador";
import { TIPOS_DE_AVISO, avisosComPadrao } from "../shared/avisosPorEmail";
import { resumirProtecoes } from "../shared/vigia";
import { sendEmail } from "./mailer";
import { celularDaConta, completarCadastroNaConta, gerarLinkDeCadastro, gerarLinkDeRecuperacao, trocarEmailSupabase } from "./supabaseAdmin";
import { registrarPedidoDoCadastro } from "./pedidoProfissional";
import { apagarFichasSemProntuario, previaDaRemocao, removerPsicologa } from "./removerPsicologa";
import { guardarTelefoneDoCadastro } from "./telefoneDoCadastro";
import { encerrarSessao, encerrarTodasAsSessoes, listarSessoes, sessaoDoToken } from "./sessoesDaConta";
import {
  anexoMaxMbDaPsicologa,
  contarPacientesCobrados,
  criarAssinaturaNaAprovacao,
  exigirAssinaturaAtiva,
  exigirVagaNoPlano,
  iniciarTesteNoPrimeiroPaciente,
  limitesDoPlano,
  perguntasDaLumaHoje,
  falhasDaLumaHoje,
  ACAO_PERGUNTA_QUE_FALHOU,
  planoDaPsicologa,
  resumoDaAssinatura,
  vagasNoPlano,
} from "./assinaturas";
import { diaDeVencimentoValido, ehCortesia, novoPagoAte, situacaoDaAssinatura } from "../shared/assinatura";
import { TIPOS_DE_CHAVE_PIX, lerPixCopiaECola, montarPixEstatico, normalizarChavePix } from "../shared/pix";
import { pagamentoDaConsulta } from "../shared/pagamentoDaConsulta";
import { horarioJaPassou, jaComecou, motivoParaNaoMarcarPaga } from "../shared/situacaoDaConsulta";
import { IDS_DA_TABELA, ehPlanoDaTabela, planoEfetivo, planoPara, planoPorId, valorDoPlano } from "../shared/precos";
import { PASSWORD_MAX_LENGTH, validatePassword } from "../shared/passwordPolicy";
import { CRP_REGEX } from "../shared/crp";
import { ORIGEM_REGEX } from "../shared/entradaNoSite";
import { celularValido, mascaraTelefone, soDigitos, telefoneValido } from "../shared/telefone";
import { nascimentoValido } from "../shared/datas";
import { cpfValido, soDigitosDoCpf } from "../shared/recibo";
import { MAX_LINHAS_DA_IMPORTACAO } from "../shared/importarPacientes";
import { IDS_DOS_PERIODOS } from "../shared/listaDeEspera";
import { VALOR_MAXIMO_DA_CONSULTA } from "../shared/dinheiro";
import { FASES_VALORES } from "../shared/evolucao";
import { FREQUENCIA_REGEX } from "../shared/frequencia";
import { GENEROS } from "../shared/genero";
import { conviteVenceEm } from "../shared/convite";
import { MAX_PARTICIPANTES_EXTRAS, motivoParaRecusarParticipante } from "../shared/chamadaEmGrupo";
import { faixaDoHibp, MENSAGEM_SENHA_VAZADA, PREFIXO_HIBP, senhaVazada } from "../shared/senhaVazada";
import { emailComMarca } from "./emailLayout";
import { identificarCliente } from "./_core/seguranca";
import { randomInt, createHash } from "node:crypto";
import { eq, and, or, asc, desc, gte, isNull, isNotNull, ne, inArray, getTableColumns, sql, ilike } from "drizzle-orm";
import { nanoid } from "nanoid";
import { TRPCError } from "@trpc/server";
import { ANOTACOES_RETIRADAS, runOpenSourceAgent, trazAnotacoesClinicas, ultimaFalaTrazAnotacoes } from "./ai/llm";
import { relatorioDaPsicologa } from "./relatorioDeGestao";
import { answerSiteHelp } from "./ai/site-help";
import { mascararParaIA, tiposDeDadoPessoal } from "./ai/data-loss-prevention";
import { comAgendaTravada, executarAcaoAgenda, horarioEmConflito, mudancaDeSituacaoPermitida, resolveAiAccessContext } from "./ai/clinical-tools";
import { confirmPendingActionByHuman, revokePendingAction } from "./ai/action-confirmation";
import { recordAiAuditEvent } from "./ai/audit";
import {
  appUrl,
  avisarPsicologaDoPagamentoInformado,
  emailDeConviteAoPaciente,
  notifyAdminOfTherapistRequest,
  notifyTherapistRequestReviewed,
  rodarCicloDeNotificacoes,
} from "./notifications";

// A regra de acesso à sala e o vínculo paciente↔usuário moram em ./roomAccess,
// compartilhados com a sinalização e a presença do vídeo (mesma barreira nos dois
// lugares). `normalizarEmail`/`pacienteDoUsuario` seguem usados aqui como antes.
import { aceitarConvite, convitesParaAceitar, encerrarVinculo, generoDeQuemAtende, normalizarEmail, pacienteDoUsuario, recusarConvite, recusasDosEmails, resolverAcessoSala } from "./roomAccess";
import { conhecerRouter, dadosDaBuscaParaExportar } from "./conhecer";
import { feriasRouter } from "./ferias";
import { darMesDaIndicacao, indicacaoRouter, listarIndicacoes } from "./indicacao";
import { PREFIXO_DO_IGNORADO, verificarContas } from "./verificador";
import { feedbacksRouter } from "./feedbacks";
import { chavePertenceAoUsuario, fotoPertenceAoUsuario, uidSupabase } from "./storageKeys";
import { pendenciasDoProntuario } from "../shared/prontuario";

// Campos que a psicóloga ou o paciente digitam e que, errados, causam estrago
// real: o valor vai DENTRO do Pix; o telefone é o do botão "Lembrar" no
// WhatsApp; a data de nascimento decide o aviso de paciente menor (LGPD art. 14).
const precoEmCentavos = z
  .number()
  .int()
  .min(0)
  .max(VALOR_MAXIMO_DA_CONSULTA, "Esse valor passou de R$ 50.000 por consulta: confira os números.");
const telefoneOpcional = z
  .string()
  .optional()
  .refine((v) => telefoneValido(v), "Informe o telefone com DDD, por exemplo (81) 99999-0000.");
const nascimentoOpcional = z
  .string()
  .optional()
  .refine((v) => nascimentoValido(v), "Data de nascimento inválida: use uma data entre 1900 e hoje.");
import { idDoGif } from "../shared/gif";
import { podeApagar, podeEditar } from "../shared/chatMensagem";
import { buscarGifs, gifsConfigurados } from "./gifs";
import { registrarEventoDeSeguranca } from "./alertaDeSeguranca";

/**
 * Limite do "esqueci minha senha", que é PÚBLICO: um envio a cada 2 min por
 * e-mail e até 5 a cada 10 min por IP. Em memória (zera no restart — e tudo bem:
 * o objetivo é cortar o disparo em laço, não contabilizar).
 */
const ultimoEnvioPorEmail = new Map<string, number>();
/** Último pedido de código de troca de e-mail, por conta (ver requestEmailChange). */
const ultimoPedidoDeTrocaDeEmail = new Map<number, number>();

/**
 * Contador por janela, em memória: true enquanto `chave` não passou de `maximo`
 * usos nos últimos `janelaMs`. Para os limites que o limitador por IP não cobre
 * (por conta, por conversa, global).
 */
const usosPorChave = new Map<string, number[]>();
export function dentroDoLimite(chave: string, maximo: number, janelaMs: number, agora = Date.now()): boolean {
  const recentes = (usosPorChave.get(chave) ?? []).filter((t) => agora - t < janelaMs);
  const permitido = recentes.length < maximo;
  // Reinsere no fim (o Map guarda a ordem de inserção), inclusive quem foi barrado,
  // e no teto descarta só as chaves usadas há mais tempo. Antes o clear() zerava
  // TODOS os contadores de uma vez, inclusive o de quem estava no limite
  // (auditoria de 07/12/2026, P3).
  usosPorChave.delete(chave);
  usosPorChave.set(chave, permitido ? [...recentes, agora] : recentes);
  while (usosPorChave.size > 20_000) {
    const maisAntiga = usosPorChave.keys().next().value as string | undefined;
    if (maisAntiga === undefined) break;
    usosPorChave.delete(maisAntiga);
  }
  return permitido;
}

/** Ler PDF escaneado roda OCR no servidor: poucos por conta (auditoria de 07/12/2026, item 13). */
function exigirLimiteDeLeituraDePdf(userId: number) {
  if (!dentroDoLimite(`leitura-pdf:${userId}`, 5, 10 * 60_000)) {
    throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Muitos arquivos enviados seguidos. Espere alguns minutos e tente de novo." });
  }
}
const enviosPorIp = new Map<string, number[]>();
/**
 * Hash dos DOIS códigos da troca de e-mail (o do e-mail atual e o do novo), juntos: só o
 * par certo confere. Conta sem e-mail atual usa o do atual vazio.
 */
export function hashDaTrocaDeEmail(codigoAtual: string, codigoNovo: string): string {
  return createHash("sha256").update(`${codigoAtual.trim()}:${codigoNovo.trim()}`).digest("hex");
}

export function podeEnviarRecuperacao(email: string, ip: string, agora = Date.now()): boolean {
  if (agora - (ultimoEnvioPorEmail.get(email) ?? 0) < 2 * 60_000) return false;
  const recentes = (enviosPorIp.get(ip) ?? []).filter((t) => agora - t < 10 * 60_000);
  if (recentes.length >= 5) return false;
  // No teto, tira só o que já venceu (não zera quem ainda está dentro da janela).
  if (ultimoEnvioPorEmail.size > 5000) {
    ultimoEnvioPorEmail.forEach((t, chave) => { if (agora - t >= 2 * 60_000) ultimoEnvioPorEmail.delete(chave); });
  }
  if (enviosPorIp.size > 5000) {
    enviosPorIp.forEach((ts, chave) => { if (ts.every((t) => agora - t >= 10 * 60_000)) enviosPorIp.delete(chave); });
  }
  ultimoEnvioPorEmail.set(email, agora);
  enviosPorIp.set(ip, [...recentes, agora]);
  return true;
}

/**
 * Corre uma promessa contra um timeout e SEMPRE limpa o timer. O `Promise.race`
 * cru deixava o setTimeout pendurado por 35s mesmo quando o agente respondia
 * antes (vazamento de timer). O agente em si não é cancelável (LangChain/Ollama
 * não recebem AbortSignal), então no timeout ele ainda termina em segundo plano;
 * o que evitamos aqui é o acúmulo de timers.
 */
async function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Resolve o thread de chat do usuário logado, dos DOIS lados:
 * - psicóloga: precisa do patientId e ele tem de ser paciente dela;
 * - paciente: o thread é o dele (resolvido pela conta), patientId é ignorado.
 * Devolve null quando o usuário não participa (ex.: admin, ou paciente que a
 * psicóloga tentou acessar sem ser dela).
 */
async function resolverParticipanteChat(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  user: { id: number; email?: string | null },
  patientIdInput?: number,
): Promise<{ therapistId: number; patientId: number; role: "therapist" | "patient" } | null> {
  const t = await db
    .select({ id: therapists.id })
    .from(therapists)
    .where(eq(therapists.userId, user.id))
    .limit(1);
  if (t.length) {
    if (!patientIdInput) return null;
    const owned = await db
      .select({ id: patients.id })
      .from(patients)
      .where(and(eq(patients.id, patientIdInput), eq(patients.therapistId, t[0].id)))
      .limit(1);
    if (!owned.length) return null;
    return { therapistId: t[0].id, patientId: patientIdInput, role: "therapist" };
  }
  const paciente = await pacienteDoUsuario(db, { id: user.id, email: user.email });
  if (paciente) return { therapistId: paciente.therapistId, patientId: paciente.id, role: "patient" };
  return null;
}

/**
 * Uma mensagem, só se for da conversa de QUEM pede (mesma psicóloga e paciente).
 * Editar/apagar checa o resto (dono e prazo) em shared/chatMensagem.
 */
async function mensagemDoThread(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  user: { id: number; email?: string | null },
  patientIdInput: number | undefined,
  messageId: number,
) {
  const part = await resolverParticipanteChat(db, user, patientIdInput);
  if (!part) return null;
  const rows = await db
    .select()
    .from(chatMessages)
    .where(
      and(
        eq(chatMessages.id, messageId),
        eq(chatMessages.therapistId, part.therapistId),
        eq(chatMessages.patientId, part.patientId),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}

/**
 * A consulta citada numa sessão/anotação tem de ser DESTA psicóloga e DESTE
 * paciente. Sem isso, dava para gravar a sessão "pendurada" na consulta de outra
 * pessoa (não vazava dado, mas sujava o vínculo do prontuário). 0 = sem consulta.
 */
async function exigirConsultaDoPaciente(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  appointmentId: number,
  therapistId: number,
  patientId: number,
) {
  if (!appointmentId) return null;
  const linhas = await db
    .select({ id: appointments.id, scheduledAt: appointments.scheduledAt })
    .from(appointments)
    .where(and(eq(appointments.id, appointmentId), eq(appointments.therapistId, therapistId), eq(appointments.patientId, patientId)))
    .limit(1);
  if (!linhas.length) throw new Error("Consulta não encontrada para este paciente.");
  return linhas[0];
}

/**
 * Tamanhos máximos dos textos que chegam do navegador (auditoria de 07/12/2026).
 * O corpo da requisição já para em 1 MB; estes limites deixam cada campo no
 * tamanho que ele tem de verdade, com folga.
 */
const NOME_MAX = 120;
const TEXTO_CLINICO_MAX = 50_000;

/** Chave da trava (pg_advisory_xact_lock) do registro de sessão; o segundo número é a psicóloga. */
const TRAVA_DAS_SESSOES = 5813;

// Estado efêmero de "digitando" por thread (em memória; reseta no restart, e o
// TTL cobre um deploy no meio). key = `${therapistId}:${patientId}`; guarda o
// último instante em que cada lado sinalizou que está digitando.
const chatTypingState = new Map<string, { therapist: number; patient: number }>();
const CHAT_TYPING_TTL_MS = 5000;

const escHtml = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string);

/** Avisa por e-mail o OUTRO lado (best-effort) que chegou uma mensagem no chat. */
async function notifyNewChatMessage(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  part: { therapistId: number; patientId: number; role: "therapist" | "patient" },
): Promise<void> {
  // UM e-mail a cada 15 min por conversa (e por lado), não um por mensagem. Antes
  // cada mensagem disparava um e-mail: uma conversa normal enchia a caixa da
  // pessoa, e um laço de mensagens esgotava a cota diária da Brevo em segundos —
  // derrubando TODOS os e-mails do sistema (senha, lembretes) até o dia seguinte.
  if (!dentroDoLimite(`aviso-chat:${part.therapistId}:${part.patientId}:${part.role}`, 1, 15 * 60_000)) return;
  const base = process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || "http://localhost:3000";
  const link = `${base}/mensagens`;
  if (part.role === "therapist") {
    // Remetente é a psicóloga → avisa o paciente.
    const p = await db
      .select({ email: patients.email, firstName: patients.firstName })
      .from(patients)
      .where(eq(patients.id, part.patientId))
      .limit(1);
    const to = p[0]?.email;
    if (!to) return;
    await sendEmail(
      to,
      "Nova mensagem da sua psicóloga — VozInterior",
      emailComMarca({
        nome: p[0]?.firstName,
        titulo: "Você tem uma nova mensagem",
        corpo: `<p style="margin:0 0 12px">A sua psicóloga te mandou uma mensagem no VozInterior. Por sigilo, o conteúdo só aparece dentro do sistema.</p>`,
        botao: { texto: "Abrir mensagens", url: link },
        base,
      }),
    );
    return;
  }
  // Remetente é o paciente → avisa a psicóloga (conta vinculada ao therapist).
  const t = await db
    .select({ email: users.email, name: users.name })
    .from(therapists)
    .innerJoin(users, eq(users.id, therapists.userId))
    .where(eq(therapists.id, part.therapistId))
    .limit(1);
  const to = t[0]?.email;
  if (!to) return;
  const p = await db
    .select({ firstName: patients.firstName, lastName: patients.lastName })
    .from(patients)
    .where(eq(patients.id, part.patientId))
    .limit(1);
  const nome = p[0] ? `${p[0].firstName} ${p[0].lastName}`.trim() : "um paciente";
  await sendEmail(
    to,
    `Nova mensagem de ${nome} — VozInterior`,
    emailComMarca({
      nome: t[0]?.name,
      titulo: "Você tem uma nova mensagem",
      corpo: `<p style="margin:0 0 12px"><strong>${escHtml(nome)}</strong> te mandou uma mensagem no VozInterior. Por sigilo, o conteúdo só aparece dentro do sistema.</p>`,
      botao: { texto: "Abrir mensagens", url: link },
      base,
    }),
  );
}

/** Quantas mensagens persistidas a Luma relê por pergunta (o agente ainda compacta as antigas). */
const LUMA_HISTORICO_MAX = 40;

/**
 * Converte as mensagens persistidas da conversa no histórico do agente: só
 * user/assistant, começando por uma fala do usuário, e com falas seguidas do
 * mesmo papel juntadas (ex.: a proposta da Luma seguida do resultado do botão
 * "Confirmar", que também é gravado como assistant) — provedores estritos recusam
 * dois turnos seguidos do mesmo papel.
 */
export function montarHistoricoDoBanco(
  linhas: Array<{ role: string; content: string }>,
): Array<{ role: "user" | "assistant"; content: string }> {
  const historico: Array<{ role: "user" | "assistant"; content: string }> = [];
  for (const linha of linhas) {
    if (linha.role !== "user" && linha.role !== "assistant") continue;
    const content = linha.content.trim();
    if (!content) continue;
    if (!historico.length && linha.role !== "user") continue;
    const anterior = historico[historico.length - 1];
    if (anterior && anterior.role === linha.role) anterior.content = `${anterior.content}\n\n${content}`;
    else historico.push({ role: linha.role, content });
  }
  return historico;
}

/** A consulta, só se for da psicóloga logada (therapistId no WHERE). */
async function consultaDaPsicologa(db: NonNullable<Awaited<ReturnType<typeof getDb>>>, userId: number, appointmentId: number) {
  const therapist = await db.select({ id: therapists.id }).from(therapists).where(eq(therapists.userId, userId)).limit(1);
  if (!therapist.length) return null;
  const linhas = await db
    .select({ id: appointments.id, patientId: appointments.patientId, therapistId: appointments.therapistId })
    .from(appointments)
    .where(and(eq(appointments.id, appointmentId), eq(appointments.therapistId, therapist[0].id)))
    .limit(1);
  return linhas[0] ?? null;
}

export const appRouter = router({
    // if you need to use socket.io, read and register route in server/_core/index.ts, all api should start with '/api/' so that the gateway can route correctly
  system: systemRouter,

  /** Encontrar uma psicóloga: busca pública, perfil do paciente e primeira conversa (server/conhecer.ts). */
  conhecer: conhecerRouter,
  ferias: feriasRouter,
  indicacao: indicacaoRouter,
  feedbacks: feedbacksRouter,

  /**
   * Chat protegido com o modelo open source configurado no servidor.
   * O cliente não pode fornecer system messages nem escolher o modelo.
   */
  ai: router({
    history: protectedProcedure
      .input(z.object({ patientId: z.number().int().positive().optional() }).optional())
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        const accessContext = await resolveAiAccessContext(db, { id: ctx.user.id, role: ctx.user.role });
        const isClinicalHistory = ctx.user.role === "therapist" && input?.patientId != null;
        const scope = isClinicalHistory
          ? and(
              eq(aiConversations.userId, ctx.user.id),
              eq(aiConversations.therapistId, accessContext.therapistId!),
              eq(aiConversations.patientId, input!.patientId!),
            )
          : and(
              eq(aiConversations.userId, ctx.user.id),
              isNull(aiConversations.therapistId),
              isNull(aiConversations.patientId),
            );
        const [conversation] = await db.select({
          id: aiConversations.id,
          patientId: aiConversations.patientId,
          title: aiConversations.title,
        }).from(aiConversations).where(scope).orderBy(desc(aiConversations.updatedAt)).limit(1);
        if (!conversation) return { conversationId: undefined, messages: [] };
        const messages = await db.select({
          id: aiMessages.id,
          role: aiMessages.role,
          content: aiMessages.content,
        }).from(aiMessages).where(eq(aiMessages.conversationId, conversation.id)).orderBy(asc(aiMessages.createdAt));
        return { conversationId: conversation.id, messages };
      }),

    siteHelp: protectedProcedure
      .input(z.object({
        question: z.string().trim().min(1).max(800),
        requestId: z.string().trim().min(16).max(80).optional(),
        conversationId: z.number().int().positive().optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        // Sem IA aqui, mas cada pergunta grava duas linhas: um laço não enche o banco.
        if (!dentroDoLimite(`luma-site:${ctx.user.id}`, 20, 60_000)) {
          throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Muitas perguntas seguidas. Espere um minuto e tente de novo." });
        }
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        const requestId = input.requestId ?? nanoid(24);
        const assistantRequestId = `${requestId}:assistant`;
        let conversationId = input.conversationId;
        if (conversationId) {
          const existing = await db.select({ id: aiConversations.id }).from(aiConversations).where(and(
            eq(aiConversations.id, conversationId),
            eq(aiConversations.userId, ctx.user.id),
            isNull(aiConversations.therapistId),
            isNull(aiConversations.patientId),
          )).limit(1);
          if (!existing.length) throw new Error("Conversa fora do escopo autorizado");
        } else {
          const existing = await db.select({ id: aiConversations.id }).from(aiConversations).where(and(
            eq(aiConversations.userId, ctx.user.id),
            eq(aiConversations.clientRequestId, requestId),
            isNull(aiConversations.therapistId),
            isNull(aiConversations.patientId),
          )).limit(1);
          if (existing.length) conversationId = existing[0].id;
          else {
            // onConflictDoNothing + reselect: duas requisições simultâneas com o
            // mesmo requestId não podem dar unique-violation (500) no índice
            // (userId, clientRequestId) — a segunda reusa a conversa da primeira.
            const [created] = await db.insert(aiConversations).values({
              userId: ctx.user.id,
              title: "Suporte do site com Luma",
              model: "site-help-deterministic",
              clientRequestId: requestId,
              lastMessageAt: new Date(),
            }).onConflictDoNothing({ target: [aiConversations.userId, aiConversations.clientRequestId] }).returning({ id: aiConversations.id });
            conversationId = created?.id ?? (await db.select({ id: aiConversations.id }).from(aiConversations).where(and(
              eq(aiConversations.userId, ctx.user.id),
              eq(aiConversations.clientRequestId, requestId),
            )).limit(1))[0].id;
          }
        }
        const existingAssistant = await db.select({ id: aiMessages.id, content: aiMessages.content }).from(aiMessages).where(and(
          eq(aiMessages.conversationId, conversationId),
          eq(aiMessages.clientRequestId, assistantRequestId),
          eq(aiMessages.role, "assistant"),
        )).limit(1);
        if (existingAssistant.length) return {
          content: existingAssistant[0].content,
          model: "site-help-deterministic",
          conversationId,
          messageId: existingAssistant[0].id,
          persisted: true,
        };
        await db.insert(aiMessages).values({
          conversationId,
          role: "user",
          content: input.question,
          clientRequestId: requestId,
        }).onConflictDoNothing({ target: [aiMessages.conversationId, aiMessages.clientRequestId] });
        const siteResponse = answerSiteHelp(input.question, await generoDeQuemAtende(db, ctx.user));
        const content = siteResponse.content;
        const [assistantMessage] = await db.insert(aiMessages).values({
          conversationId,
          role: "assistant",
          content,
          clientRequestId: assistantRequestId,
        }).onConflictDoNothing({ target: [aiMessages.conversationId, aiMessages.clientRequestId] }).returning({ id: aiMessages.id });
        const persistedAssistant = assistantMessage ?? (await db.select({ id: aiMessages.id }).from(aiMessages).where(and(
          eq(aiMessages.conversationId, conversationId),
          eq(aiMessages.clientRequestId, assistantRequestId),
        )).limit(1))[0];
        await db.update(aiConversations).set({ lastMessageAt: new Date() }).where(eq(aiConversations.id, conversationId));
        return { ...siteResponse, conversationId, messageId: persistedAssistant.id, persisted: true };
      }),

    // SÓ a psicóloga. A Luma do paciente é a de navegação (ai.siteHelp), sem LLM e
    // sem acesso a prontuário. Antes isto era protectedProcedure e a separação
    // ficava só na interface: um paciente logado que chamasse ai.chat direto pela
    // API recebia as ferramentas de leitura do próprio prontuário — notas
    // clínicas, avaliação SOAP, demanda e objetivos escritos pela psicóloga.
    chat: therapistProcedure
      .input(z.object({
        // Por compatibilidade o cliente ainda manda a conversa inteira, mas só a
        // ÚLTIMA mensagem do usuário é usada: o histórico vem do banco (ver abaixo).
        messages: z.array(z.object({
          role: z.enum(["user", "assistant"]),
          content: z.string().trim().min(1).max(8000),
        })).min(1).max(20),
        patientId: z.number().int().positive().optional(),
        conversationId: z.number().int().positive().optional(),
        requestId: z.string().trim().min(16).max(80).optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        const requestId = input.requestId ?? nanoid(24);
        const assistantRequestId = `${requestId}:assistant`;
        const latestUserMessage = [...input.messages].reverse().find(message => message.role === "user");
        if (!latestUserMessage) throw new Error("A conversa precisa conter uma mensagem do usuário");
        await exigirAssinaturaAtiva(db, ctx.user);
        const accessContext = await resolveAiAccessContext(db, { id: ctx.user.id, role: ctx.user.role });
        const scopedPatientId = input.patientId ?? accessContext.patientId ?? null;
        // Escopo comum da conversa (paciente/terapeuta), reusado abaixo.
        const conversationScope = and(
          scopedPatientId == null ? isNull(aiConversations.patientId) : eq(aiConversations.patientId, scopedPatientId),
          accessContext.therapistId == null ? isNull(aiConversations.therapistId) : eq(aiConversations.therapistId, accessContext.therapistId),
        );

        // Conversa já existente: valida o escopo e faz REPLAY idempotente se esta
        // mesma requisição já tem resposta persistida (retry após resposta perdida).
        let historicoDoBanco: Array<{ role: "user" | "assistant"; content: string }> = [];
        if (input.conversationId) {
          const existingConversation = await db.select({ id: aiConversations.id }).from(aiConversations).where(and(
            eq(aiConversations.id, input.conversationId),
            eq(aiConversations.userId, ctx.user.id),
            conversationScope,
          )).limit(1);
          if (!existingConversation.length) throw new Error("Conversa fora do escopo autorizado");
          const replay = await db.select({ id: aiMessages.id, content: aiMessages.content }).from(aiMessages).where(and(
            eq(aiMessages.conversationId, input.conversationId),
            eq(aiMessages.clientRequestId, assistantRequestId),
            eq(aiMessages.role, "assistant"),
          )).limit(1);
          if (replay.length) return {
            content: replay[0].content,
            model: "persisted-response",
            sources: [],
            conversationId: input.conversationId,
            messageId: replay[0].id,
            persisted: true,
            pendingAction: undefined,
            protegidos: undefined,
          };
          // HISTÓRICO VEM DO BANCO, nunca do cliente. Antes o agente recebia o array
          // `messages` que o navegador mandava — inclusive falas com role
          // "assistant", que qualquer um podia forjar para a Luma "lembrar" de ter
          // dito algo que nunca disse. Do cliente só vale a mensagem nova.
          const persistidas = await db.select({ role: aiMessages.role, content: aiMessages.content })
            .from(aiMessages)
            .where(eq(aiMessages.conversationId, input.conversationId))
            .orderBy(desc(aiMessages.createdAt), desc(aiMessages.id))
            .limit(LUMA_HISTORICO_MAX);
          historicoDoBanco = montarHistoricoDoBanco(persistidas.reverse());
        }
        // Documentos, contatos e chaves não saem para o provedor de IA (ver
        // mascararParaIA), e o nome dos pacientes vai trocado por código (ver Vigia,
        // em runOpenSourceAgent); o histórico no banco guarda o texto original.
        const mensagensDoAgente = montarHistoricoDoBanco([
          ...historicoDoBanco,
          { role: "user", content: latestUserMessage.content },
        ]).map((m) => ({ ...m, content: mascararParaIA(m.content) }));

        // Cota diária do plano (Sussurro 5, Voz 15, Canto 20, Coro 25 — shared/precos.ts). Fica DEPOIS do
        // replay acima: repetir uma pergunta já respondida não gasta cota. A Groq
        // grátis aguenta ~80 perguntas/dia somando todas as clientes.
        // O que a Luma faz depende do plano: prontuário e relatório da clínica, do
        // Canto para cima. Teste grátis e admin têm tudo.
        let recursosDaLuma = { prontuario: true, relatorio: true };
        if (ctx.user.role !== "admin" && accessContext.therapistId) {
          const { plano, limites, recursos } = await planoDaPsicologa(db, accessContext.therapistId);
          recursosDaLuma = {
            prontuario: recursos.lumaNoProntuario,
            relatorio: recursos.relatorioDeGestao,
          };
          const limite = limites.lumaPorDia;
          if ((await perguntasDaLumaHoje(db, ctx.user.id)) >= limite) {
            throw new TRPCError({
              code: "TOO_MANY_REQUESTS",
              message: `Você já fez as ${limite} perguntas de hoje à Luma (plano ${plano.nome}). A cota volta à meia-noite.`,
            });
          }
          if ((await falhasDaLumaHoje(db, ctx.user.id)) >= limite) {
            throw new TRPCError({
              code: "TOO_MANY_REQUESTS",
              message: "A Luma não conseguiu responder várias vezes hoje. Tente de novo amanhã ou fale com o suporte.",
            });
          }
        }

        // Rajada: a cota diária é conferida antes da resposta, então perguntas em
        // paralelo passariam todas. Isto também protege a cota da Groq, que é
        // dividida entre todas as psicólogas.
        if (!dentroDoLimite(`luma:${ctx.user.id}`, 6, 60_000)) {
          throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Muitas perguntas seguidas à Luma. Espere um minuto e tente de novo." });
        }

        // Chama o agente ANTES de qualquer escrita. Se der timeout/erro, o mutation
        // lança e NADA é persistido — sem conversa órfã nem mensagem de usuário
        // pendurada (era o que acumulava lixo a cada retry quando a IA demorava).
        // withTimeout limpa o próprio timer (ver helper).
        const response = await withTimeout(
          runOpenSourceAgent(mensagensDoAgente, accessContext, db, undefined, input.patientId, input.conversationId, recursosDaLuma),
          35_000,
          "AI response timeout",
        ).catch(async (erro: unknown) => {
          // A falha não gasta a cota, mas fica registrada (sem o texto) para o teto
          // de falhas do dia (ver falhasDaLumaHoje).
          await recordAiAuditEvent(db, {
            userId: ctx.user.id,
            conversationId: input.conversationId ?? null,
            action: ACAO_PERGUNTA_QUE_FALHOU,
            metadata: { reason: String(erro).includes("timeout") ? "timeout" : "error" },
          }).catch((e) => console.error("[luma] falha ao registrar pergunta que falhou:", e));
          throw erro;
        });

        // Resposta pronta (crise, relatório) não foi à IA: não há o que mostrar.
        const protegidos = response.protegidos && [...response.protegidos, ...tiposDeDadoPessoal(latestUserMessage.content)];

        // Com a resposta em mãos, persiste tudo. Criação de conversa idempotente:
        // onConflictDoNothing + reselect no índice (userId, clientRequestId) evita
        // 500 por unique-violation em duplicata concorrente.
        let conversationId = input.conversationId;
        if (!conversationId) {
          const existingConversation = await db.select({ id: aiConversations.id }).from(aiConversations).where(and(
            eq(aiConversations.userId, ctx.user.id),
            eq(aiConversations.clientRequestId, requestId),
            conversationScope,
          )).limit(1);
          if (existingConversation.length) conversationId = existingConversation[0].id;
          else {
            const [createdConversation] = await db.insert(aiConversations).values({
              userId: ctx.user.id,
              therapistId: accessContext.therapistId ?? null,
              patientId: scopedPatientId,
              title: "Conversa com Luma",
              clientRequestId: requestId,
              lastMessageAt: new Date(),
            }).onConflictDoNothing({ target: [aiConversations.userId, aiConversations.clientRequestId] }).returning({ id: aiConversations.id });
            conversationId = createdConversation?.id ?? (await db.select({ id: aiConversations.id }).from(aiConversations).where(and(
              eq(aiConversations.userId, ctx.user.id),
              eq(aiConversations.clientRequestId, requestId),
            )).limit(1))[0].id;
          }
        }

        // Anotações de sessão coladas não vão à IA e também não ficam guardadas
        // no histórico da Luma: grava-se só o aviso no lugar delas. Mandadas em
        // pedaços, saem também as duas falas anteriores dela.
        const comAnotacoes = ultimaFalaTrazAnotacoes([...historicoDoBanco, { role: "user", content: latestUserMessage.content }]);
        if (comAnotacoes && !trazAnotacoesClinicas(latestUserMessage.content)) {
          const pedacos = await db.select({ id: aiMessages.id })
            .from(aiMessages)
            .where(and(eq(aiMessages.conversationId, conversationId), eq(aiMessages.role, "user")))
            .orderBy(desc(aiMessages.createdAt), desc(aiMessages.id))
            .limit(2);
          if (pedacos.length) {
            await db.update(aiMessages).set({ content: ANOTACOES_RETIRADAS }).where(inArray(aiMessages.id, pedacos.map((p) => p.id)));
          }
        }
        await db.insert(aiMessages).values({
          conversationId,
          role: "user",
          content: comAnotacoes ? ANOTACOES_RETIRADAS : latestUserMessage.content,
          clientRequestId: requestId,
        }).onConflictDoNothing({ target: [aiMessages.conversationId, aiMessages.clientRequestId] });
        const [assistantMessage] = await db.insert(aiMessages).values({
          conversationId,
          role: "assistant",
          content: response.content,
          clientRequestId: assistantRequestId,
        }).onConflictDoNothing({ target: [aiMessages.conversationId, aiMessages.clientRequestId] }).returning({ id: aiMessages.id });
        const persistedAssistant = assistantMessage ?? (await db.select({ id: aiMessages.id }).from(aiMessages).where(and(
          eq(aiMessages.conversationId, conversationId),
          eq(aiMessages.clientRequestId, assistantRequestId),
        )).limit(1))[0];
        await db.update(aiConversations).set({ model: response.model, lastMessageAt: new Date() }).where(eq(aiConversations.id, conversationId));
        await recordAiAuditEvent(db, {
          userId: ctx.user.id,
          conversationId,
          action: response.model === "clinical-safety-policy" ? "crisis_intercepted" : "agent_response_created",
          resourceType: "ai_message",
          resourceId: persistedAssistant.id,
          metadata: {
            model: response.model,
            safetyIntercepted: response.model === "clinical-safety-policy",
            patientScope: scopedPatientId ?? null,
            ...(protegidos ? { protegidos: protegidos.join(",") } : {}),
          },
        });
        return { ...response, protegidos, conversationId, messageId: persistedAssistant.id, persisted: true };
      }),

    feedback: therapistProcedure
      .input(z.object({
        messageId: z.number().int().positive(),
        rating: z.enum(["helpful", "not_helpful"]),
        reason: z.string().trim().max(80).optional(),
        comment: z.string().trim().max(500).optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");

        const accessContext = await resolveAiAccessContext(db, {
          id: ctx.user.id,
          role: ctx.user.role,
        });
        if (!accessContext.therapistId) {
          throw new Error("Apenas profissionais com escopo de terapeuta podem avaliar respostas");
        }

        const authorizedMessage = await db
          .select({ messageId: aiMessages.id })
          .from(aiMessages)
          .innerJoin(aiConversations, eq(aiConversations.id, aiMessages.conversationId))
          .where(
            and(
              eq(aiMessages.id, input.messageId),
              eq(aiMessages.role, "assistant"),
              eq(aiConversations.therapistId, accessContext.therapistId),
            ),
          )
          .limit(1);

        if (!authorizedMessage.length) {
          throw new Error("Resposta não encontrada ou fora do escopo autorizado");
        }

        await db
          .insert(aiMessageFeedback)
          .values({
            messageId: input.messageId,
            userId: ctx.user.id,
            rating: input.rating,
            reason: input.reason || null,
            comment: input.comment || null,
          })
          .onConflictDoUpdate({
            target: [aiMessageFeedback.messageId, aiMessageFeedback.userId],
            set: {
              rating: input.rating,
              reason: input.reason || null,
              comment: input.comment || null,
              updatedAt: new Date(),
            },
          });

        await recordAiAuditEvent(db, {
          userId: ctx.user.id,
          action: "feedback_recorded",
          resourceType: "ai_message",
          resourceId: input.messageId,
          metadata: {
            rating: input.rating,
            reason: input.reason || null,
          },
        });

        return { success: true as const };
      }),

    // Confirmação HUMANA de uma ação de escrita proposta pela Luma. É o ÚNICO
    // caminho que executa: a execução parte de um clique autenticado da terapeuta e o
    // modelo não participa da decisão. O código é de uso único, tem TTL curto e
    // só vale para quem o recebeu; a ação executada é exatamente a que foi
    // registrada na proposta, não a que o modelo disser agora.
    confirmAction: therapistProcedure
      .input(z.object({
        code: z.string().trim().min(8).max(64),
        conversationId: z.number().int().positive().optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        await exigirAssinaturaAtiva(db, ctx.user);
        const accessContext = await resolveAiAccessContext(db, { id: ctx.user.id, role: ctx.user.role });
        if (!accessContext.therapistId) {
          throw new Error("Apenas profissionais com escopo de terapeuta podem confirmar ações da agenda");
        }

        const confirmed = confirmPendingActionByHuman(input.code, accessContext.therapistId);
        if (!confirmed.ok) throw new Error(confirmed.message);

        const content = await executarAcaoAgenda(db, accessContext, confirmed.action.toolName, confirmed.action.params);

        // Registra o resultado na conversa para o histórico ficar coerente com o
        // que aconteceu. clientRequestId derivado do código (uso único) torna a
        // escrita idempotente se o clique for repetido.
        let messageId: number | undefined;
        if (input.conversationId) {
          const conversation = await db.select({ id: aiConversations.id }).from(aiConversations).where(and(
            eq(aiConversations.id, input.conversationId),
            eq(aiConversations.userId, ctx.user.id),
            eq(aiConversations.therapistId, accessContext.therapistId),
          )).limit(1);
          if (conversation.length) {
            const clientRequestId = `confirm:${input.code}`;
            const [inserted] = await db.insert(aiMessages).values({
              conversationId: input.conversationId,
              role: "assistant",
              content,
              clientRequestId,
            }).onConflictDoNothing({ target: [aiMessages.conversationId, aiMessages.clientRequestId] }).returning({ id: aiMessages.id });
            messageId = inserted?.id ?? (await db.select({ id: aiMessages.id }).from(aiMessages).where(and(
              eq(aiMessages.conversationId, input.conversationId),
              eq(aiMessages.clientRequestId, clientRequestId),
            )).limit(1))[0]?.id;
            await db.update(aiConversations).set({ lastMessageAt: new Date() }).where(eq(aiConversations.id, input.conversationId));
          }
        }

        await recordAiAuditEvent(db, {
          userId: ctx.user.id,
          conversationId: input.conversationId ?? null,
          action: "scheduling_action_confirmed",
          resourceType: "ai_pending_action",
          resourceId: messageId ?? null,
          metadata: { model: "human-confirmation", intent: confirmed.action.toolName },
        });

        return { content, messageId, toolName: confirmed.action.toolName };
      }),

    // "Agora não" no cartão: o código deixa de valer no servidor, não só na tela.
    discardAction: therapistProcedure
      .input(z.object({ code: z.string().trim().min(8).max(64) }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        const accessContext = await resolveAiAccessContext(db, { id: ctx.user.id, role: ctx.user.role });
        if (accessContext.therapistId) revokePendingAction(input.code, accessContext.therapistId);
        return { success: true as const };
      }),

    /** Configurações: o que o Vigia protegeu nas perguntas dela à Luma, nos últimos 30 dias. */
    resumoDoVigia: therapistProcedure.query(async ({ ctx }) => {
      const db = await getDb();
      if (!db) return resumirProtecoes([]);
      const registros = await db.select({ metadata: aiAuditEvents.metadata }).from(aiAuditEvents).where(and(
        eq(aiAuditEvents.userId, ctx.user.id),
        eq(aiAuditEvents.action, "agent_response_created"),
        gte(aiAuditEvents.createdAt, new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)),
      ));
      return resumirProtecoes(registros.map((r) => r.metadata));
    }),
  }),

  auth: router({
    // Lista FECHADA de campos: a linha inteira de `users` levava ao navegador o hash
    // do código de troca de e-mail (sha256 de 6 dígitos, quebrável na hora), e com
    // ele dava para trocar o e-mail da conta para um endereço alheio, sem acesso à
    // caixa, e herdar a ficha de paciente convidado com aquele e-mail.
    me: publicProcedure.query(({ ctx }) =>
      ctx.user
        ? {
            id: ctx.user.id,
            name: ctx.user.name,
            email: ctx.user.email,
            role: ctx.user.role,
            loginMethod: ctx.user.loginMethod,
            createdAt: ctx.user.createdAt,
            lastSignedIn: ctx.user.lastSignedIn,
            aparelhoVerificado: ctx.aparelhoVerificado !== false,
            cadastroPendente: ctx.cadastroPendente === true,
          }
        : null,
    ),

    /**
     * Quem entrou pelo Google completa aqui o que o cadastro por e-mail já pede:
     * aceite dos Termos e da Privacidade (LGPD), celular e, se for psicóloga, o
     * CRP. Grava na conta do Supabase (como o cadastro por e-mail) e já registra o
     * telefone e o pedido de CRP. A tela renova a sessão em seguida, e o token novo
     * libera a API (ver shared/cadastroPendente.ts).
     */
    completarCadastro: contaProcedure
      .input(z.object({
        celular: z.string().trim().max(20).refine(celularValido, "Informe um celular com DDD, por exemplo (81) 99999-0000."),
        crp: z.string().trim().regex(CRP_REGEX).optional(),
        origem: z.string().regex(ORIGEM_REGEX).optional(),
        aceitouPolitica: z.literal(true),
      }))
      .mutation(async ({ ctx, input }) => {
        if (!ctx.cadastroPendente) throw new Error("Seu cadastro já está completo.");
        if (!ctx.user.openId.startsWith("sb:")) throw new Error("Conta sem login do Supabase.");
        const dados: Record<string, string> = { telefone: soDigitos(input.celular), aceite_politica_em: new Date().toISOString() };
        if (input.crp) dados.crp_solicitado = input.crp;
        if (input.origem) dados.origem = input.origem;
        await completarCadastroNaConta(ctx.user.openId.slice(3), dados);
        await guardarTelefoneDoCadastro(ctx.user, dados.telefone);
        if (input.crp) await registrarPedidoDoCadastro(ctx.user, input.crp);
        return { success: true } as const;
      }),

    /**
     * "Esqueci minha senha" com o NOSSO e-mail (marca, logo e o nome da pessoa)
     * em vez do e-mail padrão do Supabase. O link é o mesmo de antes (gerado pelo
     * Supabase) e abre /redefinir-senha.
     *
     * Responde SEMPRE igual, exista a conta ou não (não revela quem tem cadastro),
     * e limita os envios — por e-mail e por IP — para ninguém usar isto para lotar
     * a caixa de outra pessoa.
     */
    requestPasswordReset: publicProcedure
      .input(z.object({ email: z.string().trim().toLowerCase().email().max(320) }))
      .mutation(async ({ ctx, input }) => {
        if (!podeEnviarRecuperacao(input.email, identificarCliente(ctx.req))) return { ok: true } as const;
        // Teto GLOBAL: com muitos IPs, os limites por e-mail/IP não seguram, e a
        // cota diária da Brevo é pequena — esgotada, ninguém mais recebe e-mail
        // (nem lembrete de consulta). Uso real de "esqueci a senha" fica muito abaixo.
        if (!dentroDoLimite("recuperacao:global", 30, 10 * 60_000)) return { ok: true } as const;
        const base = process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || "http://localhost:3000";
        // Sem `await`: se a resposta esperasse o envio, demoraria mais para quem tem
        // conta, e o tempo revelaria quem tem cadastro, mesmo com a resposta igual.
        // Num site de psicologia, isso é dizer quem faz terapia.
        void (async () => {
          const link = await gerarLinkDeRecuperacao(input.email, `${base}/redefinir-senha`);
          if (!link) return;
          const db = await getDb();
          const nome = db
            ? (await db.select({ name: users.name }).from(users).where(eq(users.email, input.email)).limit(1))[0]?.name ?? null
            : null;
          await sendEmail(
            input.email,
            "Redefinir sua senha — VozInterior",
            emailComMarca({
              nome,
              titulo: "Redefinir sua senha",
              corpo: `<p style="margin:0 0 12px">Recebemos um pedido para redefinir a senha da sua conta no VozInterior. Toque no botão para criar uma senha nova.</p>`,
              botao: { texto: "Criar nova senha", url: link },
              observacao: "O link vale por 1 hora e só funciona uma vez. Se não foi você que pediu, ignore este e-mail: sua senha continua a mesma.",
              base,
            }),
          );
        })().catch((e) => console.warn("[Recuperacao] envio falhou:", e instanceof Error ? e.name : "erro"));
        return { ok: true } as const;
      }),
    /**
     * Cadastro com CONFIRMAÇÃO de e-mail pelo NOSSO e-mail (Brevo, com a marca).
     *
     * Por que existe: o paciente é ligado à conta PELO E-MAIL. Com o cadastro indo
     * direto ao Supabase e "Confirm email" desligado, qualquer um criava conta com
     * o e-mail de um paciente já cadastrado pela psicóloga e virava ele — via
     * consultas, mensagens e entrava na sala de vídeo. Ligar a confirmação só no
     * painel não basta: no plano grátis o e-mail padrão do Supabase só chega a quem
     * é da equipe, e o paciente nunca receberia o link.
     *
     * Responde sempre igual (não revela quem já tem conta) e tem limite por
     * e-mail, por IP e global, como o "esqueci a senha".
     */
    signUp: publicProcedure
      .input(z.object({
        email: z.string().trim().toLowerCase().email().max(320),
        senha: z.string().min(1).max(PASSWORD_MAX_LENGTH),
        nome: z.string().trim().min(2).max(120),
        // Celular (profissional e paciente): contato e, quando o SMS for ligado,
        // outro jeito de recuperar o acesso. Vai nos dados da conta — ver
        // server/telefoneDoCadastro.ts.
        celular: z.string().trim().max(20).refine(celularValido, "Informe um celular com DDD, por exemplo (81) 99999-0000."),
        // Psicóloga: o pedido de acesso profissional sai no 1º login confirmado
        // (ver pedidoDeCrpPendente em _core/context.ts).
        crp: z.string().trim().regex(CRP_REGEX).optional(),
        // De onde a pessoa veio (?origem= no link da bio de cada rede), para saber
        // qual rede traz cadastro. Ver shared/entradaNoSite.ts.
        origem: z.string().regex(ORIGEM_REGEX).optional(),
        // LGPD: dado de saúde exige consentimento explícito.
        aceitouPolitica: z.literal(true),
      }))
      .mutation(async ({ ctx, input }) => {
        // A política de senha agora vale de verdade (antes era só o formulário).
        const erroSenha = validatePassword(input.senha);
        if (erroSenha) throw new Error(erroSenha);
        // Senha já vazada na internet (HIBP, por k-anonimato — ver shared/senhaVazada).
        if (await senhaVazada(input.senha)) throw new Error(MENSAGEM_SENHA_VAZADA);
        if (!podeEnviarRecuperacao(`cadastro:${input.email}`, identificarCliente(ctx.req))) return { ok: true } as const;
        if (!dentroDoLimite("cadastro:global", 30, 10 * 60_000)) return { ok: true } as const;

        const base = process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || "http://localhost:3000";
        const dados: Record<string, string> = { name: input.nome, telefone: soDigitos(input.celular) };
        if (input.crp) dados.crp_solicitado = input.crp;
        if (input.origem) dados.origem = input.origem;
        // Sem `await`, como no "esqueci a senha": o caminho de quem JÁ tem conta faz mais
        // trabalho (mais uma chamada ao Supabase e uma ao banco), e esperar por ele fazia a
        // resposta demorar mais só nesse caso. O tempo revelaria quem faz terapia aqui.
        void (async () => {
          const link = await gerarLinkDeCadastro(input.email, input.senha, dados, `${base}/login?confirmado=1`);
          // E-mail já cadastrado: a TELA não diz isso (num site de psicologia, revelaria
          // a qualquer um que a pessoa faz terapia), mas o DONO do e-mail é avisado, no
          // próprio e-mail, com o botão de criar nova senha. Antes não recebia nada e
          // ficava esperando uma confirmação que nunca chegava.
          if (!link) {
            const recuperar = await gerarLinkDeRecuperacao(input.email, `${base}/redefinir-senha`);
            // Sem link de recuperação = não era "já cadastrado" (outro erro): nada a avisar.
            if (!recuperar) return;
            const db = await getDb();
            const nome = db
              ? (await db.select({ name: users.name }).from(users).where(eq(users.email, input.email)).limit(1))[0]?.name ?? null
              : null;
            await sendEmail(
              input.email,
              "Você já tem conta no VozInterior",
              emailComMarca({
                nome,
                titulo: "Você já tem conta",
                corpo:
                  `<p style="margin:0 0 12px">Alguém (provavelmente você) tentou criar uma conta nova com este e-mail, mas ele já está cadastrado no VozInterior.</p>` +
                  `<p style="margin:0 0 12px">Para entrar, use sua senha de sempre. Se não lembra a senha, toque no botão para criar uma nova.</p>`,
                botao: { texto: "Criar nova senha", url: recuperar },
                observacao: "O link vale por 1 hora e só funciona uma vez. Se não foi você, ignore este e-mail: ninguém entra na sua conta sem a sua senha.",
                base,
              }),
            );
            return;
          }

          await sendEmail(
            input.email,
            "Confirme seu e-mail — VozInterior",
            emailComMarca({
              nome: input.nome,
              titulo: "Confirme seu e-mail",
              corpo: `<p style="margin:0 0 12px">Falta só um passo para criar sua conta no VozInterior: confirme que este e-mail é seu.</p>`,
              botao: { texto: "Confirmar e entrar", url: link },
              observacao: "Se não foi você que criou a conta, ignore este e-mail: sem a confirmação, ninguém entra com ele.",
              base,
            }),
          );
        })().catch((e) => console.warn("[Cadastro] envio falhou:", e instanceof Error ? e.name : "erro"));
        return { ok: true } as const;
      }),

    /**
     * Faixa do HIBP para a checagem de senha vazada FEITA NO NAVEGADOR (redefinir
     * e trocar senha vão direto ao Supabase). Recebe só os 5 primeiros caracteres
     * do hash — nunca a senha — e devolve a lista para o navegador comparar.
     * Passa pelo servidor para o HIBP não ver o IP de quem está trocando a senha.
     */
    faixaDeSenhasVazadas: publicProcedure
      .input(z.object({ prefixo: z.string().regex(PREFIXO_HIBP) }))
      .query(({ input }) => faixaDoHibp(input.prefixo)),

    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return {
        success: true,
      } as const;
    }),
  }),

  // Confirmação de aparelho novo por código no e-mail (ver server/aparelhos.ts).
  aparelho: router({
    enviarCodigo: contaProcedure.mutation(async ({ ctx }) => {
      if (ctx.aparelhoVerificado !== false) return { enviado: false, destino: "" };
      const destino = mascararEmail(ctx.user.email ?? "");
      // A tela pede um código ao abrir; recarregar não pode gerar outro e invalidar
      // o que já está a caminho. O limite global protege a cota diária da Brevo.
      if (!dentroDoLimite(`aparelho:${ctx.user.id}`, 1, 60_000)) return { enviado: false, destino };
      if (!dentroDoLimite(`aparelho-hora:${ctx.user.id}`, 6, 60 * 60_000) || !dentroDoLimite("aparelho:global", 60, 10 * 60_000)) {
        throw new Error("Muitos códigos pedidos. Espere um pouco e tente de novo.");
      }
      await enviarCodigoDeAparelho(ctx.user);
      return { enviado: true, destino };
    }),

    confirmarCodigo: contaProcedure
      .input(z.object({ codigo: z.string().trim().regex(/^\d{6}$/, "Digite os 6 números do código."), lembrar: z.boolean() }))
      .mutation(async ({ ctx, input }) => {
        const token = await confirmarCodigoDeAparelho(
          ctx.user.id, input.codigo, input.lembrar, new Date(), nomeDoNavegador(ctx.req.headers["user-agent"]),
        );
        ctx.res.cookie(COOKIE_DO_APARELHO, token, {
          ...getSessionCookieOptions(ctx.req),
          // Lax e só em /api: o navegador manda nas chamadas e no WebSocket do
          // próprio site, e não o expõe às páginas nem a outros sites.
          sameSite: "lax",
          path: "/api",
          // Sem "lembrar", o cookie não tem validade própria e o banco corta em 12 h.
          ...(input.lembrar ? { maxAge: DIAS_DE_APARELHO_CONFIAVEL * 24 * 60 * 60 * 1000 } : {}),
        });
        return { success: true } as const;
      }),

    /** Configurações → Aparelhos conectados: os confirmados desta conta, com o atual marcado. */
    listar: protectedProcedure.query(({ ctx }) => listarAparelhos(ctx.user.id, ctx.req.headers.cookie)),

    /** Tira um aparelho desta conta (perdeu o celular, usou um computador alheio). */
    remover: protectedProcedure
      .input(z.object({ id: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        if (!(await removerAparelho(ctx.user.id, input.id))) throw new Error("Aparelho não encontrado.");
        return { success: true } as const;
      }),

    /**
     * "Sair de todos os aparelhos": nenhum aparelho segue confiável, nem este. A
     * tela, em seguida, encerra as sessões no Supabase (signOut global).
     */
    sairDeTodos: protectedProcedure.mutation(async ({ ctx }) => {
      const removidos = await removerTodosOsAparelhos(ctx.user.id);
      ctx.res.clearCookie(COOKIE_DO_APARELHO, { ...getSessionCookieOptions(ctx.req), path: "/api" });
      return { removidos };
    }),

    /** Paciente (não confirma aparelho): as sessões abertas da conta, com o navegador e o último uso. */
    sessoes: protectedProcedure.query(({ ctx }) =>
      ctx.user.openId.startsWith("sb:")
        ? listarSessoes(ctx.user.openId.slice(3), sessaoDoToken(ctx.req.headers.authorization))
        : [],
    ),

    /** Tira o login de um aparelho desta conta. */
    encerrarSessao: protectedProcedure
      .input(z.object({ id: z.string().uuid() }))
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user.openId.startsWith("sb:") || !(await encerrarSessao(ctx.user.openId.slice(3), input.id))) {
          throw new Error("Aparelho não encontrado.");
        }
        return { success: true } as const;
      }),
  }),

  // Área do PACIENTE: só o próprio cadastro e as próprias consultas.
  // Qualquer usuário autenticado pode usar (não expõe dados de outros).
  me: router({
    /**
     * O cadastro PESSOAL do paciente — só o que a tela dele usa.
     *
     * Devolvia a linha inteira de `patients`, e nela moram os campos CLÍNICOS
     * que a psicóloga escreve (demanda inicial, objetivos terapêuticos, anamnese,
     * histórico, resumo de alta, TCLE). A tela não mostrava, mas chegavam ao
     * navegador do paciente: as anotações de trabalho dela ficavam a um F12 de
     * distância, sem ela decidir compartilhar.
     */
    profile: protectedProcedure.query(async ({ ctx }) => {
      const db = await getDb();
      if (!db) return null;

      const p = await pacienteDoUsuario(db, ctx.user);
      if (!p) return null;
      return {
        id: p.id,
        firstName: p.firstName,
        lastName: p.lastName,
        email: p.email,
        phone: p.phone,
        address: p.address,
        dateOfBirth: p.dateOfBirth,
        photoKey: p.photoKey,
        status: p.status,
      };
    }),

    /**
     * Tour de boas-vindas: a marca fica na CONTA, não no navegador. Com
     * localStorage, a mesma pessoa via o tour de novo a cada dispositivo.
     * Sem banco, devolve `visto: true` — melhor não mostrar do que insistir.
     */
    onboarding: protectedProcedure.query(async ({ ctx }) => {
      const db = await getDb();
      if (!db) return { visto: true };
      const linhas = await db
        .select({ onboardingSeenAt: users.onboardingSeenAt })
        .from(users)
        .where(eq(users.id, ctx.user.id))
        .limit(1);
      return { visto: linhas[0]?.onboardingSeenAt != null };
    }),

    completeOnboarding: protectedProcedure.mutation(async ({ ctx }) => {
      const db = await getDb();
      if (!db) return { ok: false };
      await db
        .update(users)
        .set({ onboardingSeenAt: new Date() })
        .where(eq(users.id, ctx.user.id));
      return { ok: true };
    }),

    /**
     * Dados da aba Configurações: e-mail da conta e telefone de contato.
     *
     * O telefone mora em tabelas diferentes conforme o papel (`therapists` ou
     * `patients`), então a tela não precisa saber disso — pergunta aqui e recebe
     * um valor só. O e-mail vem de `ctx.user`, que o contexto já sincroniza a
     * cada requisição a partir do token do Supabase.
     */
    /** Avisos de consulta por e-mail que a pessoa escolheu (Configurações). */
    avisosPorEmail: protectedProcedure.query(async ({ ctx }) => {
      const db = await getDb();
      if (!db) return avisosComPadrao(null);
      const [linha] = await db.select({ avisos: users.avisosPorEmail }).from(users).where(eq(users.id, ctx.user.id)).limit(1);
      return avisosComPadrao(linha?.avisos);
    }),

    definirAvisosPorEmail: protectedProcedure
      .input(z.object(Object.fromEntries(TIPOS_DE_AVISO.map(({ id }) => [id, z.boolean()])) as Record<(typeof TIPOS_DE_AVISO)[number]["id"], z.ZodBoolean>))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        await db.update(users).set({ avisosPorEmail: avisosComPadrao(input) }).where(eq(users.id, ctx.user.id));
        return { success: true } as const;
      }),

    /**
     * "Baixar meus dados" (LGPD, art. 18): o que o sistema guarda DESTA conta. Os
     * dados dos pacientes de uma psicóloga não entram: são de outras pessoas, e a
     * psicóloga os vê e exporta em cada prontuário.
     */
    exportarMeusDados: protectedProcedure.mutation(async ({ ctx }) => {
      const db = await getDb();
      if (!db) throw new Error("Database not available");
      const [conta] = await db
        .select({ nome: users.name, email: users.email, papel: users.role, criadaEm: users.createdAt, ultimoAcesso: users.lastSignedIn, avisos: users.avisosPorEmail })
        .from(users)
        .where(eq(users.id, ctx.user.id))
        .limit(1);
      const dados: Record<string, unknown> = {
        geradoEm: new Date().toISOString(),
        conta: { ...conta, avisosPorEmail: avisosComPadrao(conta?.avisos), avisos: undefined },
        aparelhosConectados: (await listarAparelhos(ctx.user.id, undefined)).map(({ navegador, confirmadoEm, ultimoUsoEm, expiraEm }) => ({
          navegador, confirmadoEm, ultimoUsoEm, expiraEm,
        })),
      };
      const [perfil] = await db.select().from(therapists).where(eq(therapists.userId, ctx.user.id)).limit(1);
      if (perfil) {
        const [assinatura] = await db.select().from(assinaturas).where(eq(assinaturas.therapistId, perfil.id)).limit(1);
        dados.perfilProfissional = {
          crp: perfil.crp, especialidades: perfil.specialties, bio: perfil.bio, formacao: perfil.formacao,
          publicoAtendido: perfil.publicoAtendido, valorDaSessaoCentavos: perfil.sessionPrice, telefone: perfil.phone,
          aparecerNaBusca: perfil.naBusca, abordagem: perfil.abordagem, modalidade: perfil.modalidade,
          cidade: perfil.cidade, uf: perfil.uf,
        };
        dados.assinatura = assinatura
          ? { plano: assinatura.plano, ciclo: assinatura.ciclo, pagoAte: assinatura.pagoAte, testeAte: assinatura.testeAte, fundadora: assinatura.fundador, criadaEm: assinatura.createdAt }
          : null;
        // Os avisos que o sistema mandou a ela (tipo e data; o paciente não aparece).
        dados.avisosRecebidos = await db
          .select({ tipo: notifications.notificationType, situacao: notifications.status, enviadoEm: notifications.sentAt, criadoEm: notifications.createdAt })
          .from(notifications)
          .innerJoin(appointments, eq(appointments.id, notifications.appointmentId))
          .where(and(eq(appointments.therapistId, perfil.id), eq(notifications.recipientType, "therapist")))
          .orderBy(desc(notifications.createdAt));
      }
      // Conversas desta conta com a Luma: o que a pessoa escreveu e o que a Luma
      // respondeu (anotações clínicas coladas já não ficam guardadas).
      const conversasComALuma = await db
        .select({ id: aiConversations.id, titulo: aiConversations.title, criadaEm: aiConversations.createdAt })
        .from(aiConversations)
        .where(eq(aiConversations.userId, ctx.user.id))
        .orderBy(asc(aiConversations.createdAt));
      const falasComALuma = conversasComALuma.length
        ? await db
            .select({ conversa: aiMessages.conversationId, quem: aiMessages.role, texto: aiMessages.content, em: aiMessages.createdAt })
            .from(aiMessages)
            .where(and(inArray(aiMessages.conversationId, conversasComALuma.map((c) => c.id)), inArray(aiMessages.role, ["user", "assistant"])))
            .orderBy(asc(aiMessages.createdAt))
        : [];
      dados.conversasComALuma = conversasComALuma.map((c) => ({
        titulo: c.titulo,
        criadaEm: c.criadaEm,
        mensagens: falasComALuma
          .filter((m) => m.conversa === c.id)
          .map((m) => ({ quem: m.quem === "user" ? "você" : "Luma", texto: m.texto, em: m.em })),
      }));
      // O que ela mandou pelo item "Feedback" do menu.
      dados.feedbacksEnviados = await db
        .select({ tipo: feedbacks.tipo, texto: feedbacks.texto, enviadoEm: feedbacks.createdAt })
        .from(feedbacks)
        .where(eq(feedbacks.userId, ctx.user.id))
        .orderBy(asc(feedbacks.createdAt));
      // Só para quem não é psicóloga: pacienteDoUsuario também fecha o vínculo de um
      // convite pelo e-mail, e isso não pode acontecer por um clique em "Baixar dados".
      const paciente = perfil ? null : await pacienteDoUsuario(db, ctx.user);
      if (paciente) {
        dados.cadastroDePaciente = {
          nome: paciente.firstName, sobrenome: paciente.lastName, email: paciente.email, telefone: paciente.phone,
          endereco: paciente.address, nascimento: paciente.dateOfBirth,
        };
        dados.consultas = (
          await db
            .select({ data: appointments.scheduledAt, duracaoMin: appointments.duration, situacao: appointments.status, valorCentavos: appointments.price, paga: appointments.paid })
            .from(appointments)
            .where(eq(appointments.patientId, paciente.id))
            .orderBy(desc(appointments.scheduledAt))
        );
        dados.documentosRecebidos = await db
          .select({ arquivo: documents.fileName, tipo: documents.tipoParaPaciente, compartilhadoEm: documents.compartilhadoEm })
          .from(documents)
          .where(and(eq(documents.patientId, paciente.id), isNotNull(documents.tipoParaPaciente)));
        // A conversa dela com a psicóloga em Mensagens (mensagem apagada fica sem texto).
        dados.mensagensComAPsicologa = (
          await db
            .select({ de: chatMessages.senderRole, texto: chatMessages.content, anexo: chatMessages.fileName, em: chatMessages.createdAt, apagadaEm: chatMessages.deletedAt })
            .from(chatMessages)
            .where(eq(chatMessages.patientId, paciente.id))
            .orderBy(asc(chatMessages.createdAt))
        ).map((m) => ({ ...m, de: m.de === "patient" ? "você" : "psicóloga" }));
        dados.avisosRecebidos = await db
          .select({ tipo: notifications.notificationType, situacao: notifications.status, enviadoEm: notifications.sentAt, criadoEm: notifications.createdAt })
          .from(notifications)
          .innerJoin(appointments, eq(appointments.id, notifications.appointmentId))
          .where(and(eq(appointments.patientId, paciente.id), eq(notifications.recipientType, "patient")))
          .orderBy(desc(notifications.createdAt));
      }
      // Perfil e pedidos da busca de psicólogas: existem mesmo sem ficha de paciente.
      if (!perfil) Object.assign(dados, await dadosDaBuscaParaExportar(db, ctx.user.id));
      return dados;
    }),

    contato: protectedProcedure.query(async ({ ctx }) => {
      const db = await getDb();
      const email = ctx.user.email ?? "";
      if (!db) return { email, phone: "" };

      if (ctx.user.role === "therapist" || ctx.user.role === "admin") {
        const linhas = await db
          .select({ phone: therapists.phone })
          .from(therapists)
          .where(eq(therapists.userId, ctx.user.id))
          .limit(1);
        return { email, phone: linhas[0]?.phone ?? "" };
      }

      const paciente = await pacienteDoUsuario(db, ctx.user);
      if (paciente) return { email, phone: paciente.phone ?? "", temFicha: true };
      // Sem ficha (a psicóloga ainda não cadastrou): o celular mora na conta, como
      // no cadastro. Quando a ficha nascer, ele é copiado para lá.
      const daConta = ctx.user.openId.startsWith("sb:") ? await celularDaConta(ctx.user.openId.slice(3)) : null;
      return { email, phone: daConta ? mascaraTelefone(daConta) : "", temFicha: false };
    }),

    /**
     * Grava só o telefone, no lugar certo para o papel de quem chamou.
     *
     * Separado do `saveProfile` de propósito: aquele exige nome e sobrenome e é
     * do cadastro do paciente. Aqui a pessoa só quer trocar o contato — e a
     * psicóloga nem tem cadastro de paciente para salvar.
     */
    updatePhone: protectedProcedure
      .input(z.object({ phone: z.string().trim().max(20) }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        // Campo vazio limpa o telefone em vez de gravar string vazia.
        const phone = input.phone || null;

        if (ctx.user.role === "therapist" || ctx.user.role === "admin") {
          const atualizadas = await db
            .update(therapists)
            .set({ phone })
            .where(eq(therapists.userId, ctx.user.id))
            .returning({ id: therapists.id });
          if (!atualizadas.length) {
            throw new Error("Complete seu perfil profissional antes de salvar o telefone.");
          }
          return { ok: true };
        }

        const paciente = await pacienteDoUsuario(db, ctx.user);
        if (!paciente) {
          // Ainda sem ficha: grava na conta (user_metadata.telefone), como o cadastro.
          if (!celularValido(input.phone)) throw new Error("Informe um celular com DDD, por exemplo (81) 99999-0000.");
          if (!ctx.user.openId.startsWith("sb:")) throw new Error("Conta sem login do Supabase.");
          await completarCadastroNaConta(ctx.user.openId.slice(3), { telefone: soDigitos(input.phone) });
          return { ok: true };
        }
        await db.update(patients).set({ phone }).where(eq(patients.id, paciente.id));
        return { ok: true };
      }),

    /**
     * Troca de e-mail por CÓDIGO (fluxo próprio, sem o e-mail de confirmação do
     * Supabase — que exige SMTP customizado para editar o template). O e-mail é a
     * porta de entrada da conta, então: gera um código de 6 dígitos, manda para os
     * DOIS endereços (o ATUAL confirma que o dono autorizou; o NOVO, que o endereço
     * é válido/seu) e só troca quando o código volta certo (confirmEmailChange).
     */
    requestEmailChange: protectedProcedure
      .input(z.object({ novoEmail: z.string().email().max(320) }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        const novo = input.novoEmail.trim().toLowerCase();
        const atual = (ctx.user.email ?? "").toLowerCase();
        if (novo === atual) throw new Error("Este já é o seu e-mail atual.");
        // Um pedido por minuto por conta: cada pedido manda 2 e-mails, e o endereço
        // "novo" é livre — sem limite, uma conta mandaria e-mail em laço para
        // qualquer pessoa (e gastaria a cota da Brevo).
        if (Date.now() - (ultimoPedidoDeTrocaDeEmail.get(ctx.user.id) ?? 0) < 60_000) {
          throw new Error("Espere um minuto antes de pedir outro código.");
        }
        ultimoPedidoDeTrocaDeEmail.set(ctx.user.id, Date.now());
        const existe = await db
          .select({ id: users.id })
          .from(users)
          .where(eq(users.email, novo))
          .limit(1);
        if (existe.length && existe[0].id !== ctx.user.id) {
          throw new Error("Este e-mail já está em uso por outra conta.");
        }
        // DOIS códigos, um por e-mail, e a troca exige os dois. Com um código só, mandado
        // aos dois endereços, quem estivesse com a sessão aberta de outra pessoa trocava o
        // e-mail para um seu (recebia o código lá) e tomava a conta. O do e-mail atual
        // prova que é o dono; o do novo, que o endereço é dele (o paciente é ligado à
        // conta pelo e-mail: um endereço não conferido podia "pegar" o convite de outro).
        const gerar = () => String(randomInt(0, 1_000_000)).padStart(6, "0");
        const codigoAtual = atual ? gerar() : "";
        const codigoNovo = gerar();
        await db
          .update(users)
          .set({
            emailChangeNew: novo,
            emailChangeCodeHash: hashDaTrocaDeEmail(codigoAtual, codigoNovo),
            emailChangeExpires: new Date(Date.now() + 15 * 60_000),
            emailChangeAttempts: 0,
          })
          .where(eq(users.id, ctx.user.id));
        const base = process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || "http://localhost:3000";
        const caixaDoCodigo = (codigo: string) =>
          `<p style="margin:8px 0 4px;font-size:30px;font-weight:700;letter-spacing:6px;color:#215756">${codigo}</p>`;
        if (atual) {
          await sendEmail(
            atual,
            "Pedido para trocar o e-mail da sua conta — VozInterior",
            emailComMarca({
              nome: ctx.user.name,
              titulo: "Pedido para trocar seu e-mail",
              corpo: `<p style="margin:0 0 12px">Pediram para trocar o e-mail da sua conta para <strong>${escHtml(novo)}</strong>. Se foi você, digite este código em Configurações, junto com o que chegou no e-mail novo:</p>${caixaDoCodigo(codigoAtual)}`,
              observacao: "Vale por 15 minutos. Se não foi você, não passe este código a ninguém: sem ele o e-mail não muda. E troque sua senha, porque alguém pode estar com a sua conta aberta.",
              base,
            }),
          );
        }
        await sendEmail(
          novo,
          "Código para confirmar seu novo e-mail — VozInterior",
          emailComMarca({
            nome: ctx.user.name,
            titulo: "Confirme seu novo e-mail",
            corpo: `<p style="margin:0 0 12px">Digite este código em Configurações para confirmar este endereço como o novo e-mail da sua conta no VozInterior${atual ? ", junto com o que chegou no seu e-mail atual" : ""}:</p>${caixaDoCodigo(codigoNovo)}`,
            observacao: "Vale por 15 minutos. Se você não pediu isso, ignore este e-mail.",
            base,
          }),
        );
        return { ok: true, precisaDoAtual: Boolean(atual) } as const;
      }),

    confirmEmailChange: protectedProcedure
      .input(z.object({
        /** Do e-mail ATUAL; vazio só para conta sem e-mail. */
        codigoAtual: z.string().trim().max(10).default(""),
        /** Do e-mail NOVO. */
        codigoNovo: z.string().trim().min(4).max(10),
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        const linhas = await db
          .select({
            novo: users.emailChangeNew,
            hash: users.emailChangeCodeHash,
            expira: users.emailChangeExpires,
            tentativas: users.emailChangeAttempts,
          })
          .from(users)
          .where(eq(users.id, ctx.user.id))
          .limit(1);
        const p = linhas[0];
        const limpar = () =>
          db
            .update(users)
            .set({
              emailChangeNew: null,
              emailChangeCodeHash: null,
              emailChangeExpires: null,
              emailChangeAttempts: 0,
            })
            .where(eq(users.id, ctx.user.id));

        if (!p?.novo || !p.hash || !p.expira) {
          throw new Error("Nenhuma troca de e-mail pendente. Peça o código de novo.");
        }
        if (p.expira.getTime() < Date.now()) {
          await limpar();
          throw new Error("O código expirou. Peça um novo.");
        }
        if (p.tentativas >= 5) {
          await limpar();
          throw new Error("Muitas tentativas. Peça um novo código.");
        }
        // A tentativa conta ANTES de comparar, numa só operação (como o código de
        // aparelho): ler, comparar e gravar "tentativas + 1" depois deixava chamadas em
        // paralelo lerem o mesmo número e ganharem palpites a mais.
        const [contada] = await db
          .update(users)
          .set({ emailChangeAttempts: sql`${users.emailChangeAttempts} + 1` })
          .where(and(eq(users.id, ctx.user.id), sql`${users.emailChangeAttempts} < 5`))
          .returning({ id: users.id });
        if (!contada) throw new Error("Muitas tentativas. Peça um novo código.");
        if (hashDaTrocaDeEmail(input.codigoAtual, input.codigoNovo) !== p.hash) {
          registrarEventoDeSeguranca("codigoErrado");
          throw new Error("Código incorreto. Confira os dois códigos: o do e-mail atual e o do novo.");
        }
        // Código certo: troca no Supabase (admin, já confirmado) e no nosso banco.
        const authUid = ctx.user.openId.startsWith("sb:") ? ctx.user.openId.slice(3) : null;
        if (!authUid) throw new Error("Conta inválida para troca de e-mail.");
        try {
          await trocarEmailSupabase(authUid, p.novo);
        } catch {
          throw new Error("Não foi possível concluir a troca. O e-mail pode já estar em uso.");
        }
        await db
          .update(users)
          .set({
            email: p.novo,
            emailChangeNew: null,
            emailChangeCodeHash: null,
            emailChangeExpires: null,
            emailChangeAttempts: 0,
          })
          .where(eq(users.id, ctx.user.id));
        return { ok: true, email: p.novo } as const;
      }),

    saveProfile: protectedProcedure
      .input(z.object({
        firstName: z.string().min(1).max(NOME_MAX),
        lastName: z.string().min(1).max(NOME_MAX),
        // Obrigatório: é por ele que a psicóloga avisa/lembra o paciente pelo
        // WhatsApp (ver whatsappHref em Appointments/Financeiro). Exige DDD +
        // número (>= 10 dígitos), senão o link wa.me não abre uma conversa real.
        phone: z
          .string()
          .refine((v) => v.replace(/\D/g, "").length >= 10, {
            message: "Informe um telefone com DDD (ex.: (81) 99999-9999) — é por ele que sua psicóloga te contata no WhatsApp.",
          }),
        dateOfBirth: nascimentoOpcional,
        address: z.string().max(300).optional(),
        /** Path no bucket `avatars`. "" remove a foto. Opcional. */
        photoKey: z.string().max(500).optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        const photoKey = input.photoKey === undefined ? undefined : input.photoKey || null;
        // Só a foto da própria pasta (a lista da psicóloga já confere ao ler; aqui não
        // deixa nem gravar o caminho de outra pessoa).
        if (photoKey && !fotoPertenceAoUsuario(photoKey, ctx.user.openId)) {
          throw new Error("Foto inválida. Envie a foto de novo.");
        }
        const db = await getDb();
        if (!db) throw new Error("Database not available");

        const dob = input.dateOfBirth ? new Date(input.dateOfBirth) : null;

        // Acha a ficha ligada à conta (o vínculo nasce do aceite do convite). Não
        // existe auto-cadastro: quem não foi cadastrado por ninguém não vira paciente
        // sozinho, senão qualquer um entraria na grade clínica de uma psicóloga que
        // nunca o aceitou.
        const paciente = await pacienteDoUsuario(db, ctx.user);

        if (!paciente) {
          if ((await convitesParaAceitar(db, ctx.user)).length) {
            throw new Error("Aceite o convite da sua psicóloga, no topo da página, para completar o cadastro.");
          }
          throw new Error(
            "Seu cadastro precisa ser feito pela sua psicóloga. Peça a ela para cadastrar este e-mail e tente de novo.",
          );
        }

        await db
          .update(patients)
          .set({
            firstName: input.firstName,
            lastName: input.lastName,
            phone: input.phone,
            address: input.address,
            dateOfBirth: dob,
            ...(photoKey !== undefined && { photoKey }),
          })
          .where(eq(patients.id, paciente.id));

        // O nome da CONTA (users.name) é o que aparece no topo/menu. Mantém em dia
        // com o cadastro para não ficar mostrando o nome antigo do Supabase.
        const nomeCompleto = `${input.firstName} ${input.lastName}`.trim();
        if (nomeCompleto) {
          await db.update(users).set({ name: nomeCompleto }).where(eq(users.id, ctx.user.id));
        }

        return { success: true, action: "updated" as const };
      }),

    // Situação da solicitação de acesso profissional do usuário logado.
    therapistRequest: protectedProcedure.query(async ({ ctx }) => {
      const db = await getDb();
      if (!db) return null;

      const rows = await db
        .select()
        .from(therapistRequests)
        .where(eq(therapistRequests.userId, ctx.user.id))
        .limit(1);

      return rows[0] ?? null;
    }),

    /**
     * Solicita acesso como psicóloga. NÃO promove ninguém: apenas registra o
     * pedido e avisa o admin por e-mail. A aprovação é manual (o CRP é público,
     * então o número não prova identidade).
     */
    requestTherapist: protectedProcedure
      .input(z.object({
        fullName: z.string().min(3, "Informe o nome completo").max(NOME_MAX),
        crp: z
          .string()
          .regex(/^\d{2}\/\d{3,6}$/, "CRP inválido. Use o formato 06/123456"),
        message: z.string().max(500).optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");

        const existing = await db
          .select()
          .from(therapistRequests)
          .where(eq(therapistRequests.userId, ctx.user.id))
          .limit(1);

        if (existing.length && existing[0].status === "pending") {
          return { success: true, status: "pending" as const, alreadyRequested: true };
        }

        let requestId: number;

        if (existing.length) {
          await db
            .update(therapistRequests)
            .set({
              fullName: input.fullName,
              crp: input.crp,
              message: input.message,
              status: "pending",
              reviewedAt: null,
              notifiedAt: null, // reenviado: é um pedido novo para o admin
            })
            .where(eq(therapistRequests.id, existing[0].id));
          requestId = existing[0].id;
        } else {
          const inserido = await db
            .insert(therapistRequests)
            .values({
              userId: ctx.user.id,
              fullName: input.fullName,
              crp: input.crp,
              email: ctx.user.email ?? "",
              message: input.message,
            })
            .returning({ id: therapistRequests.id });
          requestId = inserido[0].id;
        }

        // Avisa o admin em segundo plano: o SMTP pode levar dezenas de segundos
        // e não deve segurar a resposta (o pedido já está salvo de qualquer forma).
        // Se falhar — inclusive se o container morrer aqui, num deploy —, o
        // `notifiedAt` fica nulo e o agendador reenvia no próximo ciclo.
        void notifyAdminOfTherapistRequest(requestId).catch((error) => {
          console.warn("[TherapistRequest] falha ao notificar admin:", error);
        });

        return { success: true, status: "pending" as const, alreadyRequested: false };
      }),

    /**
     * Os convites que o paciente pode aceitar: a psicóloga cadastrou o e-mail dele e a
     * ficha espera o aceite (auditoria de 07/12/2026, item 5). Ele NÃO escolhe
     * psicóloga por aqui: aceita ou diz "Não sou paciente dela". Lista desde
     * 14/12/2026 (era `invitation`, um só): com mais de um, ele escolhe.
     */
    convites: protectedProcedure.query(async ({ ctx }) => {
      const db = await getDb();
      if (!db) return [];
      return convitesParaAceitar(db, ctx.user);
    }),

    /** "Aceitar": só agora a ficha se liga à conta, com a data do aceite. */
    aceitarConvite: protectedProcedure
      .input(z.object({ patientId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        return aceitarConvite(db, ctx.user, input.patientId);
      }),

    /** "Não sou paciente dela": a ficha fica com ela, marcada, e ela é avisada no sino. */
    recusarConvite: protectedProcedure
      .input(z.object({ patientId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        return recusarConvite(db, ctx.user, input.patientId);
      }),

    /** O paciente encerra o vínculo (Configurações). A ficha e o prontuário ficam com ela. */
    encerrarVinculo: protectedProcedure.mutation(async ({ ctx }) => {
      const db = await getDb();
      if (!db) throw new Error("Database not available");
      return encerrarVinculo(db, ctx.user);
    }),

    /**
     * Perfil da psicóloga que atende o paciente logado.
     *
     * Só o que é profissional e público por natureza (nome, CRP, especialidades,
     * bio, foto) — nada de e-mail ou dados de outros pacientes dela.
     */
    therapist: protectedProcedure.query(async ({ ctx }) => {
      const db = await getDb();
      if (!db) return null;

      const paciente = await pacienteDoUsuario(db, ctx.user);
      if (!paciente) return null;

      const rows = await db
        .select({
          id: therapists.id,
          nome: users.name,
          crp: therapists.crp,
          specialties: therapists.specialties,
          bio: therapists.bio,
          photoKey: therapists.photoKey,
          formacao: therapists.formacao,
          publicoAtendido: therapists.publicoAtendido,
          genero: therapists.genero,
        })
        .from(therapists)
        .innerJoin(users, eq(users.id, therapists.userId))
        .where(eq(therapists.id, paciente.therapistId))
        .limit(1);

      return rows[0] ?? null;
    }),

    // Consultas do paciente logado (para ele ver/entrar na sala).
    appointments: protectedProcedure.query(async ({ ctx }) => {
      const db = await getDb();
      if (!db) return [];

      // Vincula o convite se ainda não tiver sido: a psicóloga pode ter
      // cadastrado E agendado antes de o paciente abrir o cadastro dele.
      const paciente = await pacienteDoUsuario(db, ctx.user);
      if (!paciente) return [];

      // Consultas em que ele é paciente EXTRA (chamada em grupo).
      const extras = await db
        .select({ id: appointmentParticipants.appointmentId })
        .from(appointmentParticipants)
        .where(eq(appointmentParticipants.patientId, paciente.id));
      const idsExtras = extras.map((e) => e.id);

      // Traz o nome da psicóloga junto: sem isso a tela mostraria só data e
      // hora, e o paciente não saberia com quem é a consulta.
      const linhas = await db
        .select({
          id: appointments.id,
          patientId: appointments.patientId,
          therapistId: appointments.therapistId,
          scheduledAt: appointments.scheduledAt,
          duration: appointments.duration,
          status: appointments.status,
          // `notes` NÃO vai: é a observação da psicóloga sobre a consulta (a
          // Luma também escreve ali ao agendar). A tela do paciente não usa.
          confirmedAt: appointments.confirmedAt,
          roomToken: appointments.roomToken,
          therapistName: users.name,
          therapistCrp: therapists.crp,
          price: appointments.price,
          paid: appointments.paid,
          pagamentoInformadoEm: appointments.pagamentoInformadoEm,
        })
        .from(appointments)
        .leftJoin(therapists, eq(therapists.id, appointments.therapistId))
        .leftJoin(users, eq(users.id, therapists.userId))
        .where(
          idsExtras.length
            ? or(eq(appointments.patientId, paciente.id), inArray(appointments.id, idsExtras))
            : eq(appointments.patientId, paciente.id),
        )
        .orderBy(desc(appointments.scheduledAt));
      // `participante`: a consulta é de outro paciente e ele foi adicionado. A
      // tela não oferece "Confirmar presença" (é do paciente principal).
      // `pagamento` só nas que já aconteceram e são dele (shared/pagamentoDaConsulta);
      // valor e situação não vão para quem é só participante.
      return linhas.map(({ price, paid, pagamentoInformadoEm, ...l }) => {
        const participante = l.patientId !== paciente.id;
        return {
          ...l,
          participante,
          pagamento: pagamentoDaConsulta({ ...l, price, paid, pagamentoInformadoEm, participante }),
        };
      });
    }),

    /**
     * Documentos que a psicóloga compartilhou com este paciente. Colunas escolhidas
     * à mão: o caminho no Storage e a descrição interna não saem daqui.
     */
    documentos: protectedProcedure.query(async ({ ctx }) => {
      const db = await getDb();
      if (!db) return [];
      const paciente = await pacienteDoUsuario(db, ctx.user);
      if (!paciente) return [];
      return db
        .select({
          id: documents.id,
          fileName: documents.fileName,
          fileType: documents.fileType,
          tipo: documents.tipoParaPaciente,
          compartilhadoEm: documents.compartilhadoEm,
        })
        .from(documents)
        .where(and(eq(documents.patientId, paciente.id), isNotNull(documents.tipoParaPaciente)))
        .orderBy(desc(documents.compartilhadoEm));
    }),

    // A mesma regra da lista: documento de outro paciente, ou ainda privado, não tem link.
    urlDoDocumento: protectedProcedure
      .input(z.object({ id: z.number(), baixar: z.boolean().optional() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) return { url: null };
        const paciente = await pacienteDoUsuario(db, ctx.user);
        if (!paciente) return { url: null };
        const [doc] = await db
          .select({ fileKey: documents.fileKey, fileName: documents.fileName })
          .from(documents)
          .where(and(eq(documents.id, input.id), eq(documents.patientId, paciente.id), isNotNull(documents.tipoParaPaciente)))
          .limit(1);
        return { url: doc ? await signDocumentUrl(doc.fileKey, 300, input.baixar ? doc.fileName : undefined) : null };
      }),

    /**
     * "Pix copia e cola" da psicóloga do paciente, SEM valor (a tela embute o de
     * cada consulta). Null se ela ainda não cadastrou a chave.
     */
    pixDaPsicologa: protectedProcedure.query(async ({ ctx }) => {
      const db = await getDb();
      if (!db) return { codigo: null };
      const paciente = await pacienteDoUsuario(db, ctx.user);
      if (!paciente) return { codigo: null };
      const [psi] = await db
        .select({ nome: users.name, chave: therapists.pixChave, cidade: therapists.pixCidade })
        .from(therapists)
        .innerJoin(users, eq(users.id, therapists.userId))
        .where(eq(therapists.id, paciente.therapistId))
        .limit(1);
      if (!psi?.chave) return { codigo: null };
      return { codigo: montarPixEstatico({ chave: psi.chave, nome: psi.nome ?? "", cidade: psi.cidade ?? "" }) };
    }),

    /**
     * O paciente avisa que pagou. NÃO marca como pago: a psicóloga confere no
     * banco e confirma (ou recusa) no Financeiro. Avisa a psicóloga por e-mail.
     */
    informarPagamento: protectedProcedure
      .input(z.object({ appointmentId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        const paciente = await pacienteDoUsuario(db, ctx.user);
        if (!paciente) throw new Error("Cadastro não encontrado.");
        const [a] = await db
          .select()
          .from(appointments)
          .where(and(eq(appointments.id, input.appointmentId), eq(appointments.patientId, paciente.id)))
          .limit(1);
        if (!a) throw new Error("Consulta não encontrada.");
        const pagamento = pagamentoDaConsulta({ ...a, participante: false });
        if (!pagamento) throw new Error("Esta consulta não tem pagamento em aberto.");
        if (pagamento.situacao !== "em_aberto") return { situacao: pagamento.situacao };
        await db.update(appointments).set({ pagamentoInformadoEm: new Date() }).where(eq(appointments.id, a.id));
        void avisarPsicologaDoPagamentoInformado(a.id).catch((e) =>
          console.warn("[Pagamento] aviso à psicóloga falhou:", e instanceof Error ? e.message : e),
        );
        return { situacao: "aguardando" as const };
      }),

    /**
     * O paciente confirma que vai comparecer a uma consulta agendada.
     *
     * Protegido (o paciente logado) e só na própria consulta — mais seguro que a
     * confirmação por link da sala, que qualquer um com o link acionaria. Avisa a
     * psicóloga pela sineta (cria a notificação ligada à consulta dela). É
     * idempotente: confirmar de novo não duplica o aviso.
     */
    confirmAppointment: protectedProcedure
      .input(z.object({ appointmentId: z.number() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");

        const paciente = await pacienteDoUsuario(db, ctx.user);
        if (!paciente) throw new Error("Cadastro não encontrado.");

        const appt = await db
          .select()
          .from(appointments)
          .where(
            and(
              eq(appointments.id, input.appointmentId),
              eq(appointments.patientId, paciente.id),
            ),
          )
          .limit(1);

        if (!appt.length) throw new Error("Consulta não encontrada.");
        if (appt[0].status !== "scheduled") {
          throw new Error("Só dá para confirmar uma consulta agendada.");
        }
        // Consulta que já passou continuava "Agendada" e aceitava confirmação (07/12/2026).
        if (jaComecou(appt[0])) {
          throw new Error("O horário desta consulta já passou; não dá mais para confirmar presença.");
        }

        // Já confirmada: não faz nada (nem duplica a notificação).
        if (appt[0].confirmedAt) return { success: true, alreadyConfirmed: true as const };

        await db
          .update(appointments)
          .set({ confirmedAt: new Date() })
          .where(eq(appointments.id, input.appointmentId));

        // Avisa a psicóloga na sineta. A notificação aparece para ela porque o
        // `notifications.list` casa pelo appointmentId → therapistId da consulta.
        const psi = await db
          .select({ email: users.email })
          .from(therapists)
          .innerJoin(users, eq(users.id, therapists.userId))
          .where(eq(therapists.id, appt[0].therapistId))
          .limit(1);

        await db.insert(notifications).values({
          appointmentId: input.appointmentId,
          recipientType: "therapist",
          recipientEmail: psi[0]?.email ?? "",
          notificationType: "appointment_confirmation",
        });

        return { success: true, alreadyConfirmed: false as const };
      }),

    /**
     * Notificações do PACIENTE (lembrete/cancelamento das consultas dele).
     *
     * Feed limpo: só o tipo e a data — nada de status de envio ("falhou") nem
     * e-mail, que só fariam sentido para quem administra a fila. Escopado às
     * consultas do próprio paciente e às notificações a ele destinadas.
     */
    notifications: protectedProcedure.query(async ({ ctx }) => {
      const db = await getDb();
      if (!db) return [];

      const paciente = await pacienteDoUsuario(db, ctx.user);
      if (!paciente) return [];

      return db
        .select({
          id: notifications.id,
          appointmentId: notifications.appointmentId,
          notificationType: notifications.notificationType,
          createdAt: notifications.createdAt,
        })
        .from(notifications)
        .innerJoin(appointments, eq(appointments.id, notifications.appointmentId))
        .where(
          and(
            eq(appointments.patientId, paciente.id),
            eq(notifications.recipientType, "patient"),
            isNull(notifications.dismissedAt),
          ),
        )
        .orderBy(desc(notifications.createdAt))
        .limit(50);
    }),

    /** Oculta UMA notificação do paciente (mesma lógica de dismiss da psicóloga). */
    dismissNotification: protectedProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");

        const paciente = await pacienteDoUsuario(db, ctx.user);
        if (!paciente) throw new Error("Cadastro não encontrado.");

        const rows = await db
          .select({ id: notifications.id })
          .from(notifications)
          .innerJoin(appointments, eq(appointments.id, notifications.appointmentId))
          .where(
            and(
              eq(notifications.id, input.id),
              eq(appointments.patientId, paciente.id),
              eq(notifications.recipientType, "patient"),
            ),
          )
          .limit(1);
        if (!rows.length) throw new Error("Notificação não encontrada.");

        await db
          .update(notifications)
          .set({ dismissedAt: new Date() })
          .where(eq(notifications.id, input.id));
        return { success: true } as const;
      }),

    /** Oculta TODAS as notificações do paciente de uma vez. */
    dismissAllNotifications: protectedProcedure.mutation(async ({ ctx }) => {
      const db = await getDb();
      if (!db) throw new Error("Database not available");

      const paciente = await pacienteDoUsuario(db, ctx.user);
      if (!paciente) throw new Error("Cadastro não encontrado.");

      const minhasConsultas = db
        .select({ id: appointments.id })
        .from(appointments)
        .where(eq(appointments.patientId, paciente.id));

      await db
        .update(notifications)
        .set({ dismissedAt: new Date() })
        .where(
          and(
            inArray(notifications.appointmentId, minhasConsultas),
            eq(notifications.recipientType, "patient"),
            isNull(notifications.dismissedAt),
          ),
        );
      return { success: true } as const;
    }),
  }),

  /**
   * Área do admin (a dona da clínica). Só `admin`: um `therapist` aprovado não
   * pode aprovar os próximos — senão o primeiro aprovado vira porta de entrada
   * para qualquer um.
   */
  admin: router({
    therapistRequests: adminProcedure.query(async () => {
      const db = await getDb();
      if (!db) return [];

      // Celular e teste só existem depois da aprovação: é o que o botão de avisar no
      // WhatsApp usa. therapists.phone cobre quem foi aprovada sem celular na assinatura.
      return db
        .select({
          ...getTableColumns(therapistRequests),
          celular: assinaturas.celular,
          telefone: therapists.phone,
          testeAguardando: assinaturas.testeAguardando,
        })
        .from(therapistRequests)
        .leftJoin(therapists, eq(therapists.userId, therapistRequests.userId))
        .leftJoin(assinaturas, eq(assinaturas.therapistId, therapists.id))
        .orderBy(desc(therapistRequests.createdAt));
    }),

    /**
     * Aprova ou recusa uma solicitação.
     *
     * Aprovar promove o usuário a `therapist` e cria o perfil profissional com
     * o CRP informado. A conferência do CRP no CNP (cadastro.cfp.org.br) é sua,
     * fora do sistema: o número é público, então não prova identidade sozinho.
     */
    reviewTherapistRequest: adminProcedure
      .input(z.object({
        id: z.number(),
        action: z.enum(["approve", "reject"]),
      }))
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");

        const found = await db
          .select()
          .from(therapistRequests)
          .where(eq(therapistRequests.id, input.id))
          .limit(1);

        if (!found.length) throw new Error("Solicitação não encontrada.");
        const req = found[0];
        // Só pedido pendente. Recusar um já aprovado marcava "recusado" e deixava a
        // psicóloga com o acesso e o perfil, como se tivesse sido tirada.
        if (req.status !== "pending") throw new Error("Essa solicitação já foi analisada.");

        if (input.action === "reject") {
          await db
            .update(therapistRequests)
            .set({ status: "rejected", reviewedAt: new Date() })
            .where(eq(therapistRequests.id, req.id));

          void notifyTherapistRequestReviewed({
            email: req.email ?? "",
            fullName: req.fullName,
            approved: false,
          }).catch((e) => console.warn("[TherapistRequest] e-mail de recusa falhou:", e));

          return { action: "rejected" as const };
        }

        await db
          .update(users)
          .set({ role: "therapist" })
          .where(eq(users.id, req.userId));

        // Sem perfil profissional a psicóloga não tem therapistId, e sem ele
        // nenhum paciente/agendamento dela existe. Cria junto com a aprovação.
        const perfil = await db
          .select({ id: therapists.id })
          .from(therapists)
          .where(eq(therapists.userId, req.userId))
          .limit(1);

        const therapistId = perfil.length
          ? perfil[0].id
          : (await db.insert(therapists).values({ userId: req.userId, crp: req.crp }).returning({ id: therapists.id }))[0].id;

        // Direito ao teste grátis — UM por CRP e por celular (o celular do
        // cadastro mora nos dados da conta do Supabase).
        const [conta] = await db.select({ openId: users.openId }).from(users).where(eq(users.id, req.userId)).limit(1);
        const celular = conta?.openId?.startsWith("sb:")
          ? await celularDaConta(conta.openId.slice(3)).catch(() => null)
          : null;
        const assinatura = await criarAssinaturaNaAprovacao(db, { therapistId, crp: req.crp, celular });

        await db
          .update(therapistRequests)
          .set({ status: "approved", reviewedAt: new Date() })
          .where(eq(therapistRequests.id, req.id));

        void notifyTherapistRequestReviewed({
          email: req.email ?? "",
          fullName: req.fullName,
          approved: true,
          ganhouTeste: assinatura.ganhouTeste,
        }).catch((e) => console.warn("[TherapistRequest] e-mail de aprovação falhou:", e));

        return { action: "approved" as const, ganhouTeste: assinatura.ganhouTeste, fundador: assinatura.fundador };
      }),

    /** Todas as psicólogas com plano, valor e até quando estão liberadas. */
    assinaturas: adminProcedure.query(async () => {
      const db = await getDb();
      if (!db) return [];
      const linhas = await db
        .select({
          therapistId: therapists.id,
          nome: users.name,
          email: users.email,
          role: users.role,
          crp: therapists.crp,
          testeAte: assinaturas.testeAte,
          pagoAte: assinaturas.pagoAte,
          testeAguardando: assinaturas.testeAguardando,
          createdAt: assinaturas.createdAt,
          ciclo: assinaturas.ciclo,
          fundador: assinaturas.fundador,
          planoEscolhido: assinaturas.plano,
          diaVencimento: assinaturas.diaVencimento,
          valorCombinado: assinaturas.valorCombinado,
          lumaPorDia: assinaturas.lumaPorDia,
          anexoMb: assinaturas.anexoMb,
          temAssinatura: assinaturas.id,
        })
        .from(therapists)
        .innerJoin(users, eq(users.id, therapists.userId))
        .leftJoin(assinaturas, eq(assinaturas.therapistId, therapists.id))
        // Removida pelo admin fica com o perfil (guarda do prontuário), mas sem o papel.
        .where(inArray(users.role, ["therapist", "admin"]))
        .orderBy(asc(users.name));
      return Promise.all(linhas.map(async (l) => {
        const pacientes = await contarPacientesCobrados(db, l.therapistId);
        const ciclo = l.ciclo ?? "mensal";
        const fundador = l.fundador ?? false;
        const escolhido = l.planoEscolhido ?? "pro";
        const plano = planoEfetivo(escolhido, pacientes);
        return {
          therapistId: l.therapistId,
          nome: l.nome,
          email: l.email,
          crp: l.crp,
          ehAdmin: l.role === "admin",
          isento: l.role === "admin" || ehCortesia(l.pagoAte),
          pacientes,
          plano: plano.nome,
          planoEscolhido: escolhido,
          ciclo,
          fundador,
          diaVencimento: l.diaVencimento,
          // O "Registrar Pix" devolve este valor: o servidor só soma se ainda for ele.
          pagoAte: l.pagoAte,
          // Sob medida (o que o admin combinou) e o que vale de fato.
          sobMedida: { valorCombinado: l.valorCombinado, lumaPorDia: l.lumaPorDia, anexoMb: l.anexoMb },
          limites: limitesDoPlano(plano, l),
          valorCentavos: valorDoPlano(pacientes, escolhido, { fundador, ciclo, combinado: l.valorCombinado }),
          situacao: situacaoDaAssinatura(l.temAssinatura ? { testeAte: l.testeAte, pagoAte: l.pagoAte, testeAguardando: l.testeAguardando ?? false, createdAt: l.createdAt } : null),
        };
      }));
    }),

    /** O que "Remover" vai apagar e o que vai guardar (server/removerPsicologa.ts). Só lê. */
    previaDaRemocao: adminProcedure
      .input(z.object({ therapistId: z.number().int().positive() }))
      .query(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        return previaDaRemocao(db, input.therapistId);
      }),

    /** Tira o acesso da psicóloga e apaga o que é dela; prontuário fica arquivado (CFP 001/2009). */
    removerPsicologa: adminProcedure
      .input(z.object({ therapistId: z.number().int().positive(), confirmacao: z.literal("REMOVER") }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        const r = await removerPsicologa(db, input.therapistId);
        console.info(`[Admin] psicóloga ${input.therapistId} removida pelo admin ${ctx.user.id}`);
        // Avisa já os pacientes das consultas canceladas, sem esperar o próximo ciclo.
        if (r.consultasCanceladas && process.env.NOTIFICATIONS_ENABLED === "true") void rodarCicloDeNotificacoes();
        return r;
      }),

    /**
     * Registra um Pix recebido: soma 1 mês (ou 12, no anual) ao que já estava pago.
     * `pagoAteVisto` é o "liberada até" que o admin tinha na tela: se mudou, o Pix
     * já foi registrado (duplo clique, requisição repetida, outra aba) e nada soma.
     */
    registrarPix: adminProcedure
      .input(z.object({ therapistId: z.number().int().positive(), ciclo: z.enum(["mensal", "anual"]), pagoAteVisto: z.date().nullable() }))
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        return db.transaction(async (tx) => {
          const [a] = await tx.select().from(assinaturas).where(eq(assinaturas.therapistId, input.therapistId)).for("update").limit(1);
          if ((a?.pagoAte?.getTime() ?? null) !== (input.pagoAteVisto?.getTime() ?? null)) {
            throw new Error("Esse Pix já foi registrado: a data de pagamento mudou. Confira a lista antes de registrar de novo.");
          }
          if (!a) {
            // Psicóloga sem assinatura (aprovada antes de existir a tabela): cria já paga.
            const [perfil] = await tx.select({ crp: therapists.crp, phone: therapists.phone }).from(therapists).where(eq(therapists.id, input.therapistId)).limit(1);
            if (!perfil) throw new Error("Psicóloga não encontrada.");
            const pagoAte = novoPagoAte({ testeAte: null, pagoAte: null }, input.ciclo);
            // therapistId é único: o segundo de dois cliques simultâneos não cria outra.
            const criada = await tx.insert(assinaturas).values({
              therapistId: input.therapistId,
              crp: perfil.crp.replace(/\D/g, ""),
              celular: (perfil.phone ?? "").replace(/\D/g, "") || null,
              pagoAte,
              ciclo: input.ciclo,
            }).onConflictDoNothing({ target: assinaturas.therapistId }).returning({ id: assinaturas.id });
            if (!criada.length) throw new Error("Esse Pix já foi registrado. Confira a lista antes de registrar de novo.");
            return { pagoAte };
          }
          const pagoAte = novoPagoAte(a, input.ciclo);
          await tx.update(assinaturas).set({ pagoAte, ciclo: input.ciclo }).where(eq(assinaturas.id, a.id));
          return { pagoAte };
        });
      }),

    /**
     * Plano Sob medida (mais de 44 pacientes; até 2026-11-12 se chamava Coro):
     * coloca a psicóloga nele com o valor mensal combinado, a cota da Luma e o
     * teto do anexo. `null` em cada campo = padrão (o do Coro; sem valor, o
     * pagamento mostra "combinado"). O anexo para em 20 MB, o teto do bucket.
     */
    definirSobMedida: adminProcedure
      .input(z.object({
        therapistId: z.number().int().positive(),
        valorCombinado: z.number().int().min(0).max(10_000_000).nullable(),
        lumaPorDia: z.number().int().min(1).max(500).nullable(),
        anexoMb: z.number().int().min(1).max(20).nullable(),
      }))
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        const atualizadas = await db
          .update(assinaturas)
          .set({ plano: "unlimited", valorCombinado: input.valorCombinado, lumaPorDia: input.lumaPorDia, anexoMb: input.anexoMb })
          .where(eq(assinaturas.therapistId, input.therapistId))
          .returning({ id: assinaturas.id });
        if (!atualizadas.length) throw new Error("Essa psicóloga ainda não tem assinatura.");
        return { success: true } as const;
      }),

    /**
     * Tira do Sob medida: volta ao plano da tabela que cabe nos pacientes dela
     * (no máximo o Coro) e apaga as condições combinadas.
     */
    tirarDoSobMedida: adminProcedure
      .input(z.object({ therapistId: z.number().int().positive() }))
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        const pacientes = await contarPacientesCobrados(db, input.therapistId);
        const cabe = planoPara(Math.max(1, pacientes)).id;
        const volta = ehPlanoDaTabela(cabe) ? cabe : "coro";
        await db
          .update(assinaturas)
          .set({ plano: volta, valorCombinado: null, lumaPorDia: null, anexoMb: null })
          .where(eq(assinaturas.therapistId, input.therapistId));
        return { plano: planoPorId(volta).nome };
      }),

    /**
     * Quem criou conta por um link de indicação (server/indicacao.ts), com quem indicou e
     * se a indicada já pagou: é com isso que o suporte lança o mês grátis das duas.
     * Null = não deu para ler os cadastros agora.
     */
    indicacoes: adminProcedure.query(() => listarIndicacoes()),

    /** "Verificar contas": o que está fora do lugar em conta, agenda, e-mails e assinatura. Só lê. */
    verificarContas: adminProcedure.query(async () => {
      const db = await getDb();
      if (!db) return null;
      return verificarContas(db);
    }),

    /** "Já vi, ignorar": some da lista e do Telegram até o problema mudar (a marca leva o texto dele). */
    ignorarAchado: adminProcedure
      .input(z.object({ marca: z.string().regex(/^[0-9a-f]{40}$/) }))
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        await db.insert(avisosDoAdmin).values({ chave: `${PREFIXO_DO_IGNORADO}${input.marca}` }).onConflictDoNothing();
        return { success: true } as const;
      }),

    voltarAMostrarAchado: adminProcedure
      .input(z.object({ marca: z.string().regex(/^[0-9a-f]{40}$/) }))
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        await db.delete(avisosDoAdmin).where(eq(avisosDoAdmin.chave, `${PREFIXO_DO_IGNORADO}${input.marca}`));
        return { success: true } as const;
      }),

    /** "Dar 1 mês às duas": o mês grátis da indicação, uma vez, sem mudar o ciclo (server/indicacao.ts). */
    darMesDaIndicacao: adminProcedure
      .input(z.object({ userId: z.number().int().positive() }))
      .mutation(({ input }) => darMesDaIndicacao(input.userId)),

    definirFundador: adminProcedure
      .input(z.object({ therapistId: z.number().int().positive(), fundador: z.boolean() }))
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        const mudou = await db
          .update(assinaturas)
          .set({ fundador: input.fundador })
          .where(eq(assinaturas.therapistId, input.therapistId))
          .returning({ id: assinaturas.id });
        if (!mudou.length) throw new Error("Essa psicóloga ainda não tem assinatura.");
        return { success: true } as const;
      }),

    /**
     * Suporte, passo 1: de quem é a conta deste e-mail. A troca normal pede um código no
     * e-mail atual; quem perdeu o acesso a ele pede ao suporte. A tela mostra nome, papel,
     * CRP e o celular do cadastro para o admin conferir a identidade (fora do sistema:
     * WhatsApp do celular do cadastro, CRP, ou a psicóloga do paciente) antes de trocar.
     */
    contaPorEmail: adminProcedure
      .input(z.object({ email: z.string().trim().toLowerCase().email().max(320) }))
      .query(async ({ input }) => {
        const db = await getDb();
        if (!db) return null;
        const [conta] = await db
          .select({ id: users.id, nome: users.name, email: users.email, papel: users.role, desde: users.createdAt, openId: users.openId, crp: therapists.crp })
          .from(users)
          .leftJoin(therapists, eq(therapists.userId, users.id))
          .where(eq(users.email, input.email))
          .limit(1);
        if (!conta) return null;
        const uid = uidSupabase(conta.openId);
        const celular = uid ? await celularDaConta(uid).catch(() => null) : null;
        const { openId: _openId, ...visivel } = conta;
        return { ...visivel, celular };
      }),

    /**
     * Suporte, passo 2: troca o e-mail da conta (Supabase e banco), encerra as sessões
     * abertas (a pessoa entra de novo, já com o e-mail novo) e avisa os DOIS endereços:
     * o antigo pode estar com outra pessoa, e o dono precisa saber da troca.
     */
    trocarEmailDaConta: adminProcedure
      .input(z.object({
        userId: z.number().int().positive(),
        novoEmail: z.string().trim().toLowerCase().email().max(320),
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        const [conta] = await db
          .select({ id: users.id, nome: users.name, email: users.email, openId: users.openId })
          .from(users)
          .where(eq(users.id, input.userId))
          .limit(1);
        if (!conta) throw new Error("Conta não encontrada.");
        const antigo = normalizarEmail(conta.email);
        if (antigo === input.novoEmail) throw new Error("Esse já é o e-mail da conta.");
        const [emUso] = await db.select({ id: users.id }).from(users).where(eq(users.email, input.novoEmail)).limit(1);
        if (emUso && emUso.id !== conta.id) throw new Error("Este e-mail já está em uso por outra conta.");
        const uid = uidSupabase(conta.openId);
        if (!uid) throw new Error("Esta conta não entra pelo Supabase; não dá para trocar por aqui.");
        try {
          await trocarEmailSupabase(uid, input.novoEmail);
        } catch {
          throw new Error("O Supabase recusou a troca. O e-mail pode já estar em uso.");
        }
        await db
          .update(users)
          .set({ email: input.novoEmail, emailChangeNew: null, emailChangeCodeHash: null, emailChangeExpires: null, emailChangeAttempts: 0 })
          .where(eq(users.id, conta.id));
        const sessoesEncerradas = await encerrarTodasAsSessoes(uid);
        console.info(`[Suporte] e-mail da conta ${conta.id} trocado pelo admin ${ctx.user.id}`);

        const base = process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || "http://localhost:3000";
        const avisos = [
          sendEmail(
            input.novoEmail,
            "O e-mail da sua conta foi trocado — VozInterior",
            emailComMarca({
              nome: conta.nome,
              titulo: "Seu e-mail de acesso mudou",
              corpo: `<p style="margin:0 0 12px">A seu pedido, o suporte do VozInterior trocou o e-mail de acesso da sua conta para este endereço. A partir de agora, entre com ele. A senha continua a mesma.</p>`,
              botao: { texto: "Entrar", url: `${base}/login` },
              observacao: "Se você não pediu essa troca, responda este e-mail ou fale com o suporte agora.",
              base,
            }),
          ),
        ];
        if (antigo) {
          avisos.push(
            sendEmail(
              antigo,
              "O e-mail da sua conta foi trocado — VozInterior",
              emailComMarca({
                nome: conta.nome,
                titulo: "O e-mail de acesso da sua conta mudou",
                corpo: `<p style="margin:0 0 12px">O suporte do VozInterior trocou o e-mail de acesso da sua conta, a pedido de quem se identificou como dono dela. Este endereço não entra mais na conta.</p>`,
                observacao: "Se não foi você que pediu, responda este e-mail ou fale com o suporte agora.",
                base,
              }),
            ),
          );
        }
        await Promise.allSettled(avisos);
        return { ok: true, email: input.novoEmail, sessoesEncerradas } as const;
      }),
  }),

  /** A assinatura da psicóloga logada (tela "Seu plano" e avisos de vencimento). */
  assinatura: router({
    minha: therapistProcedure.query(async ({ ctx }) => {
      const db = await getDb();
      if (!db) return null;
      return resumoDaAssinatura(db, ctx.user);
    }),

    /**
     * Troca de plano ("como a Netflix"): os bônus valem na hora; o novo valor,
     * a partir do próximo Pix. O Sob medida não se escolhe aqui (é combinado).
     * Descer de plano só cabendo no teto do novo.
     */
    mudarPlano: therapistProcedure
      .input(z.object({ plano: z.enum(IDS_DA_TABELA) }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        const [perfil] = await db.select({ id: therapists.id }).from(therapists).where(eq(therapists.userId, ctx.user.id)).limit(1);
        if (!perfil) throw new Error("Perfil profissional não encontrado.");
        const pacientes = await contarPacientesCobrados(db, perfil.id);
        const novo = planoPorId(input.plano);
        if (novo.ate !== null && pacientes > novo.ate) {
          throw new Error(
            `Você tem ${pacientes} pacientes que contam; o ${novo.nome} vai até ${novo.ate}. Marque como inativos os que encerraram para voltar.`,
          );
        }
        const atualizadas = await db
          .update(assinaturas)
          .set({ plano: input.plano })
          .where(eq(assinaturas.therapistId, perfil.id))
          .returning({ id: assinaturas.id });
        if (!atualizadas.length) throw new Error("Você ainda não tem assinatura. Fale com o suporte.");
        return { plano: novo.nome };
      }),

    /** Dia do mês em que o Pix vence; vale a partir do próximo Pix registrado. */
    definirVencimento: therapistProcedure
      .input(z.object({ dia: z.number().int().refine(diaDeVencimentoValido, "Escolha um dia de 1 a 31.") }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        const [perfil] = await db.select({ id: therapists.id }).from(therapists).where(eq(therapists.userId, ctx.user.id)).limit(1);
        if (!perfil) throw new Error("Perfil profissional não encontrado.");
        const atualizadas = await db
          .update(assinaturas)
          .set({ diaVencimento: input.dia })
          .where(eq(assinaturas.therapistId, perfil.id))
          .returning({ id: assinaturas.id });
        if (!atualizadas.length) throw new Error("Você ainda não tem assinatura. Fale com o suporte.");
        return { dia: input.dia };
      }),
  }),

  // Perfil profissional da psicóloga (dados de therapists).
  /** Relatório da clínica: do Canto para cima (e no teste/admin), calculado sem IA. */
  gestao: router({
    relatorio: therapistProcedure.query(async ({ ctx }) => {
      const db = await getDb();
      if (!db) throw new Error("Database not available");
      const [therapist] = await db.select({ id: therapists.id }).from(therapists).where(eq(therapists.userId, ctx.user.id)).limit(1);
      if (!therapist) throw new Error("Complete seu perfil profissional para ver o relatório.");
      const { recursos } = await planoDaPsicologa(db, therapist.id);
      if (!recursos.relatorioDeGestao) {
        throw new TRPCError({ code: "FORBIDDEN", message: "O relatório da clínica faz parte dos planos Canto e Coro." });
      }
      return relatorioDaPsicologa(db, therapist.id);
    }),
  }),

  therapists: router({
    me: therapistProcedure.query(async ({ ctx }) => {
      const db = await getDb();
      if (!db) return null;

      const rows = await db
        .select()
        .from(therapists)
        .where(eq(therapists.userId, ctx.user.id))
        .limit(1);

      return rows[0] ?? null;
    }),

    upsert: therapistProcedure
      .input(z.object({
        crp: z.string().min(1).max(20),
        // Tetos folgados (o formulário corta antes): o perfil é público na busca, e sem
        // teto um texto de 1 MB ia para cada visitante.
        specialties: z.string().max(1000).optional(),
        bio: z.string().max(1000).optional(),
        photoKey: z.string().max(200).optional(),
        formacao: z.string().max(1000).optional(),
        publicoAtendido: z.string().max(1000).optional(),
        // Preço padrão em centavos (ver shared/dinheiro.ts). null limpa o valor.
        sessionPrice: precoEmCentavos.nullish(),
        // Como o sistema se refere a ela (shared/genero.ts). null = neutro; ausente
        // (cliente antigo) não mexe no que está salvo.
        genero: z.enum(GENEROS).nullable().optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        // A foto vai para a busca pública assinada pelo servidor: só a da própria pasta.
        if (input.photoKey && !fotoPertenceAoUsuario(input.photoKey, ctx.user.openId)) {
          throw new Error("Foto inválida. Envie a foto de novo.");
        }
        const db = await getDb();
        if (!db) throw new Error("Database not available");

        const existing = await db
          .select()
          .from(therapists)
          .where(eq(therapists.userId, ctx.user.id))
          .limit(1);

        if (existing.length) {
          // O CRP é o que o admin conferiu na aprovação, e a busca pública o mostra como
          // verificado: não muda pelo perfil. O mesmo número com outra formatação passa.
          const aprovado = existing[0].crp ?? "";
          if (soDigitos(aprovado) && soDigitos(aprovado) !== soDigitos(input.crp)) {
            throw new Error("O CRP é o que foi conferido na aprovação e não muda por aqui. Para corrigir, fale com o suporte.");
          }
          await db
            .update(therapists)
            .set({
              crp: aprovado || input.crp,
              specialties: input.specialties,
              bio: input.bio,
              photoKey: input.photoKey,
              formacao: input.formacao,
              publicoAtendido: input.publicoAtendido,
              sessionPrice: input.sessionPrice ?? null,
              ...(input.genero !== undefined ? { genero: input.genero } : {}),
            })
            .where(eq(therapists.id, existing[0].id));
          return { success: true, action: "updated" as const };
        }

        await db.insert(therapists).values({
          userId: ctx.user.id,
          crp: input.crp,
          specialties: input.specialties,
          bio: input.bio,
          photoKey: input.photoKey,
          formacao: input.formacao,
          publicoAtendido: input.publicoAtendido,
          sessionPrice: input.sessionPrice ?? null,
          genero: input.genero ?? null,
        });
        return { success: true, action: "created" as const };
      }),

    /**
     * CPF e endereço de atendimento, para o recibo de pagamento sair completo
     * (shared/recibo.ts). Separado do `upsert`, como o Pix: salvar o perfil não pode
     * apagar estes dados. Vazio apaga.
     */
    definirDadosDoRecibo: therapistProcedure
      .input(z.object({
        cpf: z.string().trim().max(14).refine((c) => c === "" || cpfValido(c), "CPF inválido. Confira os números."),
        endereco: z.string().trim().max(300),
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        const atualizados = await db
          .update(therapists)
          .set({ cpf: input.cpf ? soDigitosDoCpf(input.cpf) : null, endereco: input.endereco || null })
          .where(eq(therapists.userId, ctx.user.id))
          .returning({ id: therapists.id });
        if (!atualizados.length) throw new Error("Complete seu perfil profissional antes.");
        return { ok: true } as const;
      }),

    /**
     * Chave Pix para receber dos pacientes. Separado do `upsert` de propósito:
     * aquele regrava o perfil inteiro, e salvar a bio não pode apagar a chave.
     * O dinheiro vai direto do paciente para ela — o VozInterior não intermedia.
     */
    definirPix: therapistProcedure
      .input(z.object({
        tipo: z.enum(TIPOS_DE_CHAVE_PIX),
        chave: z.string().trim().min(1).max(120),
        cidade: z.string().trim().min(2).max(60),
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        const chave = normalizarChavePix(input.tipo, input.chave);
        if (!chave) {
          const exemplo = { cpf_cnpj: "CPF ou CNPJ", celular: "celular com DDD", email: "e-mail", aleatoria: "chave aleatória (formato 123e4567-...)" }[input.tipo];
          throw new Error(`Essa chave não parece um ${exemplo} válido. Confira e tente de novo.`);
        }
        const atualizadas = await db
          .update(therapists)
          .set({ pixTipo: input.tipo, pixChave: chave, pixCidade: input.cidade.slice(0, 15) })
          .where(eq(therapists.userId, ctx.user.id))
          .returning({ id: therapists.id });
        if (!atualizadas.length) throw new Error("Complete seu perfil profissional antes de cadastrar o Pix.");
        return { chave };
      }),

    /**
     * O mesmo cadastro, a partir do "Pix copia e cola" que ela copiou no app do
     * banco: tira a chave e a cidade do código (lerPixCopiaECola) e grava nos
     * mesmos campos. O valor de cada consulta entra depois, como na chave digitada.
     */
    definirPixPorCopiaECola: therapistProcedure
      // Sem min(): curto demais cai no lerPixCopiaECola, que explica o que colar.
      .input(z.object({ codigo: z.string().trim().max(2000) }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        const { tipo, chave, cidade } = lerPixCopiaECola(input.codigo);
        const atualizadas = await db
          .update(therapists)
          .set({ pixTipo: tipo, pixChave: chave, pixCidade: cidade.slice(0, 15) })
          .where(eq(therapists.userId, ctx.user.id))
          .returning({ id: therapists.id });
        if (!atualizadas.length) throw new Error("Complete seu perfil profissional antes de cadastrar o Pix.");
        return { tipo, chave };
      }),

    removerPix: therapistProcedure.mutation(async ({ ctx }) => {
      const db = await getDb();
      if (!db) throw new Error("Database not available");
      await db.update(therapists).set({ pixTipo: null, pixChave: null, pixCidade: null }).where(eq(therapists.userId, ctx.user.id));
      return { success: true } as const;
    }),
  }),

  patients: router({
    /**
     * Quem disse "Não sou paciente dela" ou encerrou o vínculo nos últimos 30 dias:
     * entra no sino (auditoria de 07/12/2026, item 5). A ficha continua com ela.
     */
    vinculosRecusados: therapistProcedure.query(async ({ ctx }) => {
      const db = await getDb();
      if (!db) return [];
      const [therapist] = await db.select({ id: therapists.id }).from(therapists).where(eq(therapists.userId, ctx.user.id)).limit(1);
      if (!therapist) return [];
      return db
        .select({ id: patients.id, firstName: patients.firstName, lastName: patients.lastName, quando: patients.vinculoRecusadoEm })
        .from(patients)
        .where(and(eq(patients.therapistId, therapist.id), sql`${patients.vinculoRecusadoEm} > now() - interval '30 days'`))
        .orderBy(desc(patients.vinculoRecusadoEm))
        .limit(20);
    }),

    /**
     * Pacientes da psicóloga logada — só o que as listas usam.
     *
     * Era `db.select()` sem argumentos, ou seja `SELECT *`: para montar uma lista
     * de nomes, o navegador recebia a anamnese, o histórico de saúde, a demanda
     * inicial e os objetivos terapêuticos de TODOS os pacientes. Não era vazamento
     * (a psicóloga é a dona dos dados), mas é prontuário trafegando e ficando no
     * cache do navegador sem necessidade — e nenhuma das cinco telas que chamam
     * isto lia esses campos.
     *
     * O selo "faltam N itens" continua funcionando porque a conferência do CFP
     * passou a ser feita AQUI: a lista precisa saber o que falta, não o conteúdo.
     */
    list: therapistProcedure.query(async ({ ctx }) => {
      const db = await getDb();
      if (!db) return [];

      // Get therapist ID from user
      const therapist = await db
        .select()
        .from(therapists)
        .where(eq(therapists.userId, ctx.user.id))
        .limit(1);

      if (!therapist.length) return [];

      const linhas = await db
        .select({
          id: patients.id,
          firstName: patients.firstName,
          lastName: patients.lastName,
          email: patients.email,
          phone: patients.phone,
          status: patients.status,
          createdAt: patients.createdAt,
          vinculoRecusadoEm: patients.vinculoRecusadoEm,
          // Entram só para a conferência abaixo e NÃO vão para o cliente.
          initialDemand: patients.initialDemand,
          therapeuticGoals: patients.therapeuticGoals,
          tcleSignedAt: patients.tcleSignedAt,
          anamnesis: patients.anamnesis,
        })
        .from(patients)
        .where(eq(patients.therapistId, therapist[0].id));

      return linhas.map(({ initialDemand, therapeuticGoals, tcleSignedAt, anamnesis, ...paciente }) => ({
        ...paciente,
        // Mesma regra da Luma (CFP 001/2009). Só cobra de quem está em atendimento.
        pendencias:
          paciente.status === "active"
            ? pendenciasDoProntuario({ initialDemand, therapeuticGoals, tcleSignedAt, anamnesis })
            : [],
      }));
    }),

    /**
     * Fotos dos pacientes DESTA psicóloga, para os cards de consulta: paciente id
     * → URL assinada (1 h). A regra do bucket não deixa a psicóloga ler a pasta do
     * paciente pelo navegador, então a assinatura é feita aqui — só para os
     * pacientes dela e só de foto na pasta da conta do próprio paciente.
     */
    fotos: therapistProcedure.query(async ({ ctx }) => {
      const db = await getDb();
      if (!db) return {} as Record<number, string>;
      const therapist = await db.select({ id: therapists.id }).from(therapists).where(eq(therapists.userId, ctx.user.id)).limit(1);
      if (!therapist.length) return {} as Record<number, string>;
      const linhas = await db
        .select({ id: patients.id, photoKey: patients.photoKey, openId: users.openId })
        .from(patients)
        .innerJoin(users, eq(users.id, patients.userId))
        .where(and(eq(patients.therapistId, therapist[0].id), isNotNull(patients.photoKey)));
      const validas = linhas.filter((l) => fotoPertenceAoUsuario(l.photoKey, l.openId));
      const urls = await assinarFotos(validas.map((l) => l.photoKey as string));
      const saida: Record<number, string> = {};
      for (const l of validas) {
        const url = urls[l.photoKey as string];
        if (url) saida[l.id] = url;
      }
      return saida;
    }),

    create: therapistProcedure
      .input(z.object({
        // Nome em branco (só espaços) não cadastra: a tela avisa, e o servidor confere.
        firstName: z.string().trim().min(1, "Informe o nome.").max(NOME_MAX),
        lastName: z.string().trim().min(1, "Informe o sobrenome.").max(NOME_MAX),
        email: z.string().trim().email("E-mail inválido."),
        phone: telefoneOpcional,
        medicalHistory: z.string().max(TEXTO_CLINICO_MAX).optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        
        const therapist = await db
          .select()
          .from(therapists)
          .where(eq(therapists.userId, ctx.user.id))
          .limit(1);
        
        if (!therapist.length) throw new Error("Therapist not found");

        // Normaliza antes de gravar: é este e-mail que vai casar com o da conta
        // do paciente. Guardado como digitado ("Fulano@Gmail.com"), o vínculo
        // nunca aconteceria — o Supabase guarda o da conta em minúsculas.
        const email = normalizarEmail(input.email);

        // Impede duplicata: o mesmo e-mail já cadastrado nesta clínica. (Era o
        // que gerava dois registros da mesma pessoa quando ela também criava
        // conta pelo site.)
        const jaExiste = await db
          .select({ id: patients.id })
          .from(patients)
          .where(and(eq(patients.therapistId, therapist[0].id), eq(patients.email, email)))
          .limit(1);

        if (jaExiste.length) {
          throw new Error("Já existe um paciente cadastrado com esse e-mail.");
        }

        // Teto do plano escolhido (Sussurro até 10): sobe de plano antes.
        await exigirVagaNoPlano(db, therapist[0].id);

        const result = await db.insert(patients).values({
          therapistId: therapist[0].id,
          firstName: input.firstName,
          lastName: input.lastName,
          email,
          phone: input.phone,
          medicalHistory: input.medicalHistory,
          // Nasce "pending" (aguardando cadastro): é só o convite da psicóloga,
          // o paciente ainda não criou/vinculou a conta dele. Vira "active"
          // sozinho quando ele entra pela primeira vez (ver pacienteDoUsuario).
          status: "pending",
          // E-mail que já recusou esta psicóloga: a ficha nasce recusada (migração 0062).
          vinculoRecusadoEm: (await recusasDosEmails(db, therapist[0].id, [email])).get(email) ?? null,
        });

        await iniciarTesteNoPrimeiroPaciente(db, therapist[0].id);

        return result;
      }),

    /**
     * Cadastra de uma vez os pacientes de uma planilha (shared/importarPacientes.ts
     * lê e valida no navegador; aqui valida de novo). Quem já tem ficha com o mesmo
     * e-mail fica de fora, sem erro. Se os novos não cabem no plano, nada é gravado:
     * ela decide entre tirar linhas ou mudar de plano. Ninguém recebe e-mail: cada
     * paciente fica "aguardando cadastro", como no cadastro manual.
     */
    importar: therapistProcedure
      .input(z.object({
        pacientes: z
          .array(z.object({
            firstName: z.string().trim().min(1).max(128),
            lastName: z.string().trim().max(128),
            email: z.string().trim().email().max(320),
            phone: telefoneOpcional,
            dateOfBirth: nascimentoOpcional,
            cpf: z.string().optional().refine((c) => !c || cpfValido(c), "CPF inválido."),
            address: z.string().trim().max(300).optional(),
          }))
          .min(1)
          .max(MAX_LINHAS_DA_IMPORTACAO),
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        const [therapist] = await db.select({ id: therapists.id }).from(therapists).where(eq(therapists.userId, ctx.user.id)).limit(1);
        if (!therapist) throw new Error("Therapist not found");

        // Mesmo e-mail duas vezes na planilha: vale a primeira.
        const porEmail = new Map<string, (typeof input.pacientes)[number]>();
        for (const p of input.pacientes) {
          const email = normalizarEmail(p.email);
          if (!porEmail.has(email)) porEmail.set(email, p);
        }
        const existentes = await db
          .select({ email: patients.email })
          .from(patients)
          .where(and(eq(patients.therapistId, therapist.id), inArray(patients.email, Array.from(porEmail.keys()))));
        const jaCadastrados = new Set(existentes.map((e) => e.email));
        const novos = Array.from(porEmail.entries()).filter(([email]) => !jaCadastrados.has(email));
        if (!novos.length) return { criados: 0, jaCadastrados: Array.from(jaCadastrados) };

        const { vagas, plano, ate } = await vagasNoPlano(db, therapist.id);
        if (vagas !== null && novos.length > vagas) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message:
              `Seu plano ${plano} vai até ${ate} pacientes e ${vagas === 0 ? "não cabe mais nenhum" : `cabem mais ${vagas}`}. ` +
              `A planilha tem ${novos.length} pacientes novos: tire alguns ou mude de plano na aba Assinatura.`,
          });
        }

        const recusas = await recusasDosEmails(db, therapist.id, novos.map(([email]) => email));
        await db.insert(patients).values(
          novos.map(([email, p]) => ({
            therapistId: therapist.id,
            firstName: p.firstName,
            lastName: p.lastName,
            email,
            phone: p.phone || null,
            dateOfBirth: p.dateOfBirth ? new Date(p.dateOfBirth) : null,
            cpf: p.cpf ? soDigitosDoCpf(p.cpf) : null,
            address: p.address || null,
            status: "pending" as const,
            vinculoRecusadoEm: recusas.get(email) ?? null,
          })),
        );
        await iniciarTesteNoPrimeiroPaciente(db, therapist.id);
        return { criados: novos.length, jaCadastrados: Array.from(jaCadastrados) };
      }),

    // Busca um paciente pelo id (somente se pertence ao terapeuta logado).
    get: therapistProcedure
      .input(z.object({ id: z.number() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) return null;

        const therapist = await db
          .select()
          .from(therapists)
          .where(eq(therapists.userId, ctx.user.id))
          .limit(1);

        if (!therapist.length) return null;

        const rows = await db
          .select()
          .from(patients)
          .where(and(eq(patients.id, input.id), eq(patients.therapistId, therapist[0].id)))
          .limit(1);
        const ficha = rows[0];
        if (!ficha) return null;

        // Separa "Não sou paciente dela" (para sempre) de "encerrou o vínculo", que a
        // psicóloga pode desfazer com "Convidar de novo".
        const email = normalizarEmail(ficha.email);
        const recusaDefinitiva =
          !ficha.userId && !!ficha.vinculoRecusadoEm && !!email &&
          (await recusasDosEmails(db, ficha.therapistId, [email])).size > 0;
        return { ...ficha, recusaDefinitiva };
      }),

    /**
     * Frequência do atendimento escolhida pela psicóloga (aba "Evolução"):
     * "semanal" | "quinzenal" | "mensal" | "dias:2,4", ou null para voltar ao
     * cálculo pelas sessões. Ver shared/frequencia.ts.
     */
    definirFrequencia: therapistProcedure
      .input(z.object({
        patientId: z.number().int(),
        frequencia: z.string().regex(FREQUENCIA_REGEX).nullable(),
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        const therapist = await db
          .select({ id: therapists.id })
          .from(therapists)
          .where(eq(therapists.userId, ctx.user.id))
          .limit(1);
        if (!therapist.length) throw new Error("Therapist not found");
        // therapistId no WHERE: só o paciente dela.
        const atualizados = await db
          .update(patients)
          .set({ frequencia: input.frequencia })
          .where(and(eq(patients.id, input.patientId), eq(patients.therapistId, therapist[0].id)))
          .returning({ id: patients.id });
        if (!atualizados.length) throw new Error("Paciente não encontrado.");
        return { ok: true } as const;
      }),

    /** CPF do paciente para o recibo (shared/recibo.ts). Vazio apaga. */
    definirCpf: therapistProcedure
      .input(z.object({
        patientId: z.number().int(),
        cpf: z.string().trim().max(14).refine((c) => c === "" || cpfValido(c), "CPF inválido. Confira os números."),
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        const therapist = await db
          .select({ id: therapists.id })
          .from(therapists)
          .where(eq(therapists.userId, ctx.user.id))
          .limit(1);
        if (!therapist.length) throw new Error("Therapist not found");
        const atualizados = await db
          .update(patients)
          .set({ cpf: input.cpf ? soDigitosDoCpf(input.cpf) : null })
          .where(and(eq(patients.id, input.patientId), eq(patients.therapistId, therapist[0].id)))
          .returning({ id: patients.id });
        if (!atualizados.length) throw new Error("Paciente não encontrado.");
        return { ok: true } as const;
      }),

    // Edita os dados de um paciente do terapeuta logado.
    update: therapistProcedure
      .input(z.object({
        id: z.number(),
        firstName: z.string().min(1).max(NOME_MAX).optional(),
        lastName: z.string().min(1).max(NOME_MAX).optional(),
        email: z.string().email().optional(),
        phone: telefoneOpcional,
        dateOfBirth: nascimentoOpcional,
        address: z.string().max(300).optional(),
        medicalHistory: z.string().max(TEXTO_CLINICO_MAX).optional(),
        emergencyContact: z.string().max(NOME_MAX).optional(),
        emergencyPhone: telefoneOpcional,
        status: z.enum(["active", "inactive", "archived"]).optional(),
        // Responsável legal do paciente menor (LGPD art. 14). `guardianConsent`
        // vem como booleano da UI: marcado grava a data do consentimento.
        guardianName: z.string().max(NOME_MAX).optional(),
        guardianConsent: z.boolean().optional(),
        // Prontuário (CFP 001/2009). São dados clínicos da psicóloga: valem mesmo
        // quando o paciente tem conta própria (que só mantém os dados pessoais).
        initialDemand: z.string().max(TEXTO_CLINICO_MAX).optional(),
        therapeuticGoals: z.string().max(TEXTO_CLINICO_MAX).optional(),
        dischargeSummary: z.string().max(TEXTO_CLINICO_MAX).optional(),
        // `discharged` como booleano da UI: marcado grava a data do encerramento.
        discharged: z.boolean().optional(),
        anamnesis: anamneseSchema.optional(),
        tcle: tcleSchema.optional(),
        // `tcleSigned` como booleano da UI: marcado grava a data da assinatura.
        tcleSigned: z.boolean().optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");

        const therapist = await db
          .select()
          .from(therapists)
          .where(eq(therapists.userId, ctx.user.id))
          .limit(1);

        if (!therapist.length) throw new Error("Therapist not found");

        // Confirma que o paciente pertence a este terapeuta antes de editar.
        const owned = await db
          .select()
          .from(patients)
          .where(and(eq(patients.id, input.id), eq(patients.therapistId, therapist[0].id)))
          .limit(1);

        if (!owned.length) throw new Error("Patient not found for this therapist");

        // Reativar um inativo/arquivado volta a contar: respeita o teto do plano.
        if (input.status === "active" && (owned[0].status === "inactive" || owned[0].status === "archived")) {
          await exigirVagaNoPlano(db, therapist[0].id);
        }

        // Mesmo guard do create: não deixar dois pacientes desta psicóloga com o
        // mesmo e-mail. O vínculo paciente↔conta é por e-mail, então duplicata o
        // tornaria ambíguo. Só checa quando o e-mail está mudando, e ignora o
        // próprio registro (salvar sem trocar o e-mail não pode acusar colisão).
        if (input.email !== undefined) {
          const emailNovo = normalizarEmail(input.email);
          const colisao = await db
            .select({ id: patients.id })
            .from(patients)
            .where(
              and(
                eq(patients.therapistId, therapist[0].id),
                eq(patients.email, emailNovo),
                ne(patients.id, input.id),
              ),
            )
            .limit(1);
          if (colisao.length) {
            throw new Error("Já existe outro paciente com esse e-mail.");
          }
        }

        const set: Partial<typeof patients.$inferInsert> = {};
        if (input.firstName !== undefined) set.firstName = input.firstName;
        if (input.lastName !== undefined) set.lastName = input.lastName;
        // Normalizado igual ao create: é a chave do vínculo com a conta.
        if (input.email !== undefined) set.email = normalizarEmail(input.email);
        // E-mail novo é convite novo e o prazo de 30 dias recomeça (shared/convite.ts).
        // Mas a recusa fica presa ao e-mail (migração 0062): trocar para um endereço que
        // já recusou esta psicóloga, ou trocar e voltar, não reabre o convite.
        if (input.email !== undefined && normalizarEmail(input.email) !== owned[0].email) {
          const emailNovo = normalizarEmail(input.email);
          const recusa = (await recusasDosEmails(db, therapist[0].id, [emailNovo])).get(emailNovo);
          set.vinculoRecusadoEm = recusa ?? null;
          if (!recusa) set.conviteRenovadoEm = new Date();
        }
        if (input.phone !== undefined) set.phone = input.phone;
        if (input.address !== undefined) set.address = input.address;
        if (input.medicalHistory !== undefined) set.medicalHistory = input.medicalHistory;
        if (input.emergencyContact !== undefined) set.emergencyContact = input.emergencyContact;
        if (input.emergencyPhone !== undefined) set.emergencyPhone = input.emergencyPhone;
        // Quem ainda não criou a conta volta como "Aguardando cadastro", não "Ativo".
        if (input.status !== undefined) set.status = input.status === "active" && !owned[0].userId ? "pending" : input.status;
        if (input.dateOfBirth !== undefined) {
          set.dateOfBirth = input.dateOfBirth ? new Date(input.dateOfBirth) : null;
        }
        if (input.guardianName !== undefined) set.guardianName = input.guardianName || null;
        if (input.guardianConsent !== undefined) {
          // Só grava a data quando marca; desmarcar limpa o registro do consentimento.
          set.guardianConsentAt = input.guardianConsent ? new Date() : null;
        }
        if (input.initialDemand !== undefined) set.initialDemand = input.initialDemand || null;
        if (input.therapeuticGoals !== undefined) set.therapeuticGoals = input.therapeuticGoals || null;
        if (input.dischargeSummary !== undefined) set.dischargeSummary = input.dischargeSummary || null;
        if (input.discharged !== undefined) {
          // Marcar registra a data do encerramento; desmarcar reabre o caso.
          set.dischargedAt = input.discharged ? new Date() : null;
        }
        if (input.anamnesis !== undefined) set.anamnesis = input.anamnesis;
        if (input.tcle !== undefined) set.tcle = input.tcle;
        if (input.tcleSigned !== undefined) {
          set.tcleSignedAt = input.tcleSigned ? new Date() : null;
        }

        if (Object.keys(set).length > 0) {
          await db.update(patients).set(set).where(eq(patients.id, input.id));
        }

        return { success: true } as const;
      }),

    /**
     * "Enviar convite por e-mail", na ficha de quem está "Aguardando cadastro". Cada
     * clique gasta a cota da Brevo (300/dia para tudo) e cai na caixa de outra pessoa,
     * então os envios ficam no banco (convitesEnviados, migração 0062) e valem mesmo
     * depois de um restart: 1 por hora por ficha, 3 por dia por e-mail, 50 por dia por
     * psicóloga e 150 por dia no total. Enviar renova o prazo do convite (30 dias);
     * se o e-mail não sai, o registro e o prazo voltam ao que eram.
     */
    enviarConvite: therapistProcedure
      .input(z.object({ patientId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        const [ficha] = await db
          .select({
            therapistId: patients.therapistId,
            firstName: patients.firstName,
            email: patients.email,
            userId: patients.userId,
            status: patients.status,
            recusouEm: patients.vinculoRecusadoEm,
            renovadoAntes: patients.conviteRenovadoEm,
            psicologa: users.name,
          })
          .from(patients)
          .innerJoin(therapists, eq(therapists.id, patients.therapistId))
          .innerJoin(users, eq(users.id, therapists.userId))
          .where(and(eq(patients.id, input.patientId), eq(therapists.userId, ctx.user.id)))
          .limit(1);
        if (!ficha) throw new TRPCError({ code: "NOT_FOUND", message: "Paciente não encontrado." });
        if (ficha.userId) throw new Error("Este paciente já tem conta no VozInterior.");
        if (ficha.status !== "pending" && ficha.status !== "active") throw new Error("Reative o paciente antes de enviar o convite.");
        const email = normalizarEmail(ficha.email);
        if (!email) throw new Error("Cadastre o e-mail do paciente antes de enviar o convite.");
        if (ficha.recusouEm || (await recusasDosEmails(db, ficha.therapistId, [email])).size) {
          throw new Error("Este paciente recusou o vínculo: o convite não é enviado de novo.");
        }

        const agora = new Date();
        const envioId = await db.transaction(async (tx) => {
          // Uma fila só para todos os envios: dois cliques (ou duas psicólogas) ao
          // mesmo tempo não passam juntos pela conferência dos limites.
          await tx.execute(sql`select pg_advisory_xact_lock(hashtext('convitesEnviados'))`);
          const [uso] = await tx
            .select({
              ficha: sql<number>`count(*) filter (where ${convitesEnviados.patientId} = ${input.patientId} and ${convitesEnviados.enviadoEm} > now() - interval '1 hour')`.mapWith(Number),
              email: sql<number>`count(*) filter (where ${convitesEnviados.email} = ${email})`.mapWith(Number),
              psicologa: sql<number>`count(*) filter (where ${convitesEnviados.therapistId} = ${ficha.therapistId})`.mapWith(Number),
              total: sql<number>`count(*)`.mapWith(Number),
            })
            .from(convitesEnviados)
            .where(sql`${convitesEnviados.enviadoEm} > now() - interval '24 hours'`);
          if (uso.ficha > 0) {
            throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "O convite foi enviado há pouco. Para mandar de novo, espere uma hora." });
          }
          if (uso.email >= 3) {
            throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Este e-mail já recebeu 3 convites hoje. Tente de novo amanhã." });
          }
          if (uso.psicologa >= 50) {
            throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Você já enviou 50 convites hoje. Os próximos saem amanhã." });
          }
          if (uso.total >= 150) {
            throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Os convites por e-mail estão no limite do dia. Tente de novo amanhã." });
          }
          const [envio] = await tx
            .insert(convitesEnviados)
            .values({ therapistId: ficha.therapistId, patientId: input.patientId, email, enviadoEm: agora })
            .returning({ id: convitesEnviados.id });
          // O convite enviado vale mais 30 dias, inclusive o que já tinha vencido.
          await tx.update(patients).set({ conviteRenovadoEm: agora }).where(eq(patients.id, input.patientId));
          // Só os limites leem a tabela: o que passou de 2 dias não serve mais.
          await tx.delete(convitesEnviados).where(sql`${convitesEnviados.enviadoEm} < now() - interval '2 days'`);
          return envio.id;
        });

        const { subject, html } = emailDeConviteAoPaciente({ nomePaciente: ficha.firstName, nomePsicologa: ficha.psicologa ?? "", base: appUrl() });
        const ok = await sendEmail(email, subject, html).catch(() => false);
        if (!ok) {
          // Não saiu: o envio não conta no limite e o prazo volta ao de antes (se
          // ninguém mexeu nele nesse meio-tempo).
          await db.delete(convitesEnviados).where(eq(convitesEnviados.id, envioId));
          await db
            .update(patients)
            .set({ conviteRenovadoEm: ficha.renovadoAntes })
            .where(and(eq(patients.id, input.patientId), eq(patients.conviteRenovadoEm, agora)));
          throw new Error("Não foi possível enviar o e-mail agora. Tente de novo em alguns minutos.");
        }
        return { success: true, conviteVenceEm: conviteVenceEm({ conviteRenovadoEm: agora, createdAt: agora }) } as const;
      }),

    /**
     * "Convidar de novo", na ficha de quem encerrou o vínculo pela própria conta. Faz o
     * mesmo que cadastrar o e-mail de novo: tira a marca e o convite volta a aparecer
     * na conta do paciente por 30 dias. Não manda e-mail; o "Enviar convite por
     * e-mail" aparece logo depois. Quem disse "Não sou paciente dela" continua fora.
     */
    convidarDeNovo: therapistProcedure
      .input(z.object({ patientId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        const [ficha] = await db
          .select({
            therapistId: patients.therapistId,
            email: patients.email,
            userId: patients.userId,
            status: patients.status,
            encerrouEm: patients.vinculoRecusadoEm,
          })
          .from(patients)
          .innerJoin(therapists, eq(therapists.id, patients.therapistId))
          .where(and(eq(patients.id, input.patientId), eq(therapists.userId, ctx.user.id)))
          .limit(1);
        if (!ficha) throw new TRPCError({ code: "NOT_FOUND", message: "Paciente não encontrado." });
        if (ficha.userId) throw new Error("Este paciente já tem conta ligada a você.");
        // Dois cliques: o primeiro já reabriu o convite.
        if (!ficha.encerrouEm) return { success: true } as const;
        if (ficha.status !== "pending" && ficha.status !== "active") throw new Error("Reative o paciente antes de convidar de novo.");
        const email = normalizarEmail(ficha.email);
        if (!email) throw new Error("Cadastre o e-mail do paciente antes de convidar de novo.");
        if ((await recusasDosEmails(db, ficha.therapistId, [email])).size) {
          throw new Error("Este paciente recusou o vínculo: o convite não é enviado de novo.");
        }
        await db
          .update(patients)
          .set({ vinculoRecusadoEm: null, conviteRenovadoEm: new Date() })
          .where(and(eq(patients.id, input.patientId), isNull(patients.userId)));
        return { success: true } as const;
      }),

    // "Excluir" da grade: apaga de vez, mas só quem não tem prontuário (cadastro
    // errado, duplicata, teste). Havendo sessão/anotação/documento/consulta
    // realizada, recusa e manda arquivar: o prontuário tem guarda obrigatória de
    // 5 anos (CFP 001/2009). "Arquivar" é patients.update com status "archived".
    delete: therapistProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");

        const therapist = await db
          .select()
          .from(therapists)
          .where(eq(therapists.userId, ctx.user.id))
          .limit(1);

        if (!therapist.length) throw new Error("Therapist not found");

        const owned = await db
          .select()
          .from(patients)
          .where(and(eq(patients.id, input.id), eq(patients.therapistId, therapist[0].id)))
          .limit(1);

        if (!owned.length) throw new Error("Patient not found for this therapist");

        const [apts, sess, notes, docs] = await Promise.all([
          db.select({ id: appointments.id, status: appointments.status }).from(appointments).where(eq(appointments.patientId, input.id)),
          db.select({ id: sessions.id }).from(sessions).where(eq(sessions.patientId, input.id)),
          db.select({ id: sessionNotes.id }).from(sessionNotes).where(eq(sessionNotes.patientId, input.id)),
          db.select({ id: documents.id }).from(documents).where(eq(documents.patientId, input.id)),
        ]);

        // Prontuário (sessão, anotação, documento ou consulta realizada) tem guarda
        // obrigatória de 5 anos (Resolução CFP 001/2009): esse paciente só pode ser
        // ARQUIVADO (patients.update com status "archived"), nunca apagado.
        const realizadas = apts.filter((a) => a.status === "completed").length;
        if (sess.length + notes.length + docs.length + realizadas > 0) {
          throw new Error(
            "Este paciente tem prontuário (sessões, anotações, documentos ou consultas realizadas). " +
              "A Resolução CFP 001/2009 exige guardá-lo por 5 anos: use Arquivar.",
          );
        }

        // Sem prontuário: apaga a ficha e tudo que é dela, numa transação só
        // (server/removerPsicologa.ts). Chat e
        // conversas da Luma sobre o paciente também saem: sem a ficha ninguém mais
        // os abre (auditoria de 07/12/2026, item 12). A Luma do PRÓPRIO paciente
        // é dele e fica.
        const anexos = await db.transaction((tx) => apagarFichasSemProntuario(tx, therapist[0].id, [input.id]));
        // Arquivo fora do banco: depois do commit, sem travar a exclusão se falhar.
        for (const fileKey of anexos) await removeStorageFile(fileKey);

        return { action: "deleted" as const, consultas: apts.length };
      }),
  }),

  /**
   * Lista de espera (shared/listaDeEspera.ts): quem quer horário, que dias e que
   * períodos. Só a psicóloga vê e mexe; ninguém é avisado sozinho.
   */
  listaDeEspera: router({
    listar: therapistProcedure.query(async ({ ctx }) => {
      const db = await getDb();
      if (!db) return [];
      return db
        .select({
          patientId: listaDeEspera.patientId,
          firstName: patients.firstName,
          lastName: patients.lastName,
          phone: patients.phone,
          diasDaSemana: listaDeEspera.diasDaSemana,
          periodos: listaDeEspera.periodos,
          observacao: listaDeEspera.observacao,
          createdAt: listaDeEspera.createdAt,
        })
        .from(listaDeEspera)
        .innerJoin(therapists, eq(therapists.id, listaDeEspera.therapistId))
        .innerJoin(patients, eq(patients.id, listaDeEspera.patientId))
        .where(eq(therapists.userId, ctx.user.id))
        // Quem chegou primeiro aparece primeiro.
        .orderBy(asc(listaDeEspera.createdAt));
    }),

    /** Põe na lista ou muda a preferência de quem já está (um registro por paciente). */
    salvar: therapistProcedure
      .input(z.object({
        patientId: z.number().int(),
        diasDaSemana: z.array(z.number().int().min(0).max(6)).max(7),
        periodos: z.array(z.enum(IDS_DOS_PERIODOS)).max(3),
        observacao: z.string().trim().max(300).optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        const [paciente] = await db
          .select({ therapistId: patients.therapistId })
          .from(patients)
          .innerJoin(therapists, eq(therapists.id, patients.therapistId))
          .where(and(eq(patients.id, input.patientId), eq(therapists.userId, ctx.user.id)))
          .limit(1);
        if (!paciente) throw new Error("Paciente não encontrado.");
        const valores = {
          diasDaSemana: Array.from(new Set(input.diasDaSemana)).sort(),
          periodos: Array.from(new Set(input.periodos)),
          observacao: input.observacao || null,
        };
        await db
          .insert(listaDeEspera)
          .values({ therapistId: paciente.therapistId, patientId: input.patientId, ...valores })
          .onConflictDoUpdate({ target: [listaDeEspera.therapistId, listaDeEspera.patientId], set: valores });
        return { ok: true } as const;
      }),

    remover: therapistProcedure
      .input(z.object({ patientId: z.number().int() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        const [therapist] = await db.select({ id: therapists.id }).from(therapists).where(eq(therapists.userId, ctx.user.id)).limit(1);
        if (!therapist) throw new Error("Therapist not found");
        await db
          .delete(listaDeEspera)
          .where(and(eq(listaDeEspera.therapistId, therapist.id), eq(listaDeEspera.patientId, input.patientId)));
        return { ok: true } as const;
      }),
  }),

  appointments: router({
    /**
     * Quem pode entrar na sala de vídeo. Fecha o buraco: antes, qualquer um com
     * o link entrava — inclusive sem conta. Agora exige login (protectedProcedure)
     * E confere no servidor que o usuário é participante DESTA consulta.
     *
     * A sala nasce como apt<id>-<token>. O token é o segredo: mesmo sabendo o id
     * da consulta, sem o token exato não entra (link velho/forjado é negado).
     * Participante = a psicóloga dona da consulta OU o paciente dela. Mais
     * ninguém — nem outra psicóloga, nem outro paciente logado.
     */
    roomAccess: protectedProcedure
      .input(z.object({ roomId: z.string().max(200) }))
      .query(async ({ ctx, input }) => {
        const negar = { allowed: false as const };
        const db = await getDb();
        if (!db) return negar;

        // Mesma regra usada pela sinalização/presença do vídeo (ver ./roomAccess).
        const acesso = await resolverAcessoSala(db, ctx.user, input.roomId);
        if (!acesso) {
          // A sala recusa a psicóloga com o acesso vencido (resolverAcessoSala);
          // aqui ela recebe o PORQUÊ, em vez do "sem acesso" genérico.
          if (ctx.user.role === "therapist") await exigirAssinaturaAtiva(db, ctx.user);
          return negar;
        }
        return { allowed: true as const, ...acesso };
      }),

    list: therapistProcedure.query(async ({ ctx }) => {
      const db = await getDb();
      if (!db) return [];
      
      const therapist = await db
        .select()
        .from(therapists)
        .where(eq(therapists.userId, ctx.user.id))
        .limit(1);
      
      if (!therapist.length) return [];
      
      return db
        .select({
          ...getTableColumns(appointments),
          paymentUpdatedByName: users.name,
        })
        .from(appointments)
        .leftJoin(users, eq(users.id, appointments.paymentUpdatedBy))
        .where(eq(appointments.therapistId, therapist[0].id));
    }),
    
    create: therapistProcedure
      .input(z.object({
        patientId: z.number(),
        scheduledAt: z.string().max(40),
        // .max(480) casa com o editar e com a ferramenta da Luma, e mantém válida
        // a janela de 8h do horarioEmConflito (uma consulta mais longa começaria
        // fora da janela e um novo agendamento não veria o conflito).
        duration: z.number().int().min(1).max(480).default(60),
        notes: z.string().max(500).optional(),
        // Valor da consulta em centavos (o cliente já preenche com o preço
        // padrão da psicóloga). Vale para todas as recorrentes criadas juntas.
        price: precoEmCentavos.nullish(),
        /**
         * Recorrência semanal: terapia é semanal, e marcar a mesma paciente toda
         * semana na mão era o trabalho mais repetitivo da psicóloga. Sem tabela de
         * recorrência de propósito — "repetir por N semanas" só cria N consultas
         * normais e independentes (cancela/remarca uma sem afetar as outras).
         * Somar semanas em horas fixas não desloca o horário: o Brasil não tem
         * mais horário de verão.
         */
        repetirSemanas: z.number().int().min(1).max(12).default(1),
        /** Pacientes EXTRAS (chamada em grupo: casal; responsáveis + criança).
         *  Valem para todas as semanas criadas juntas. */
        participantes: z.array(z.number().int()).max(MAX_PARTICIPANTES_EXTRAS).default([]),
        /** Registro de uma consulta que JÁ ACONTECEU: só assim o servidor aceita a
         *  primeira data no passado (auditoria de 07/12/2026, item 18). */
        jaAconteceu: z.boolean().default(false),
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        await exigirAssinaturaAtiva(db, ctx.user);

        const therapist = await db
          .select()
          .from(therapists)
          .where(eq(therapists.userId, ctx.user.id))
          .limit(1);
        
        if (!therapist.length) throw new Error("Therapist not found");

        // Ensure the patient belongs to this therapist before scheduling.
        const patient = await db
          .select()
          .from(patients)
          .where(and(eq(patients.id, input.patientId), eq(patients.therapistId, therapist[0].id)))
          .limit(1);

        if (!patient.length) throw new Error("Patient not found for this therapist");

        // Participantes: sem repetir, sem o principal, e só pacientes DELA.
        const participantes = Array.from(new Set(input.participantes));
        if (participantes.includes(input.patientId)) {
          throw new Error("O paciente principal já está na consulta; escolha outra pessoa como participante.");
        }
        if (participantes.length) {
          const dela = await db
            .select({ id: patients.id })
            .from(patients)
            .where(and(inArray(patients.id, participantes), eq(patients.therapistId, therapist[0].id)));
          if (dela.length !== participantes.length) throw new Error("Paciente não encontrado.");
        }

        const base = new Date(input.scheduledAt);
        if (Number.isNaN(base.getTime())) throw new Error("Data/hora inválida");
        const agora = Date.now();
        if (horarioJaPassou(base) && !input.jaAconteceu) {
          throw new Error("Esse horário já passou. Para registrar uma consulta que já aconteceu, marque \"Já aconteceu\".");
        }
        const SEMANA_MS = 7 * 24 * 60 * 60 * 1000;
        // Checar e gravar com a agenda travada: dois agendamentos ao mesmo tempo não
        // passam juntos pela checagem (auditoria de 07/12/2026, item 3).
        const { criadas, puladas } = await comAgendaTravada(db, therapist[0].id, async (tx) => {
          // Pula horários que já têm consulta (não cancelada) e semanas que já passaram
          // (só a primeira data pode ser passada, e só no registro do que já aconteceu).
          // A tela recebe a lista do que ficou de fora (item 18).
          const linhas: Array<typeof appointments.$inferInsert> = [];
          const puladas: Array<{ quando: string; motivo: "conflito" | "passado" }> = [];
          for (let i = 0; i < input.repetirSemanas; i++) {
            const slot = new Date(base.getTime() + i * SEMANA_MS);
            if (i > 0 && slot.getTime() < agora) {
              puladas.push({ quando: slot.toISOString(), motivo: "passado" });
              continue;
            }
            if (await horarioEmConflito(tx, therapist[0].id, slot, input.duration)) {
              puladas.push({ quando: slot.toISOString(), motivo: "conflito" });
              continue;
            }
            linhas.push({
              therapistId: therapist[0].id,
              patientId: input.patientId,
              scheduledAt: slot,
              duration: input.duration,
              notes: input.notes,
              price: input.price ?? null,
              // Token aleatório POR CONSULTA: o nome da sala vira apt<id>-<token>,
              // impossível de adivinhar — cada semana tem a sua sala.
              roomToken: nanoid(16),
            });
          }
          if (!linhas.length) {
            throw new Error(input.repetirSemanas > 1
              ? "Todos os horários já têm consulta na agenda. Escolha outro horário."
              : "Já existe uma consulta nesse horário. Escolha outro.");
          }
          const criadas = await tx.insert(appointments).values(linhas).returning({ id: appointments.id });
          if (participantes.length) {
            await tx
              .insert(appointmentParticipants)
              .values(criadas.flatMap((c) => participantes.map((patientId) => ({ appointmentId: c.id, patientId }))))
              .onConflictDoNothing();
          }
          return { criadas: criadas.length, puladas };
        });
        // Avisa o paciente NA HORA (antes esperava o ciclo de até 15 min).
        if (process.env.NOTIFICATIONS_ENABLED === "true") void rodarCicloDeNotificacoes();
        return { criadas, puladas };
      }),

    // Atualiza o status de um agendamento do terapeuta logado.
    updateStatus: therapistProcedure
      .input(z.object({
        id: z.number(),
        status: z.enum(["scheduled", "completed", "cancelled", "no_show"]),
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");

        const therapist = await db
          .select()
          .from(therapists)
          .where(eq(therapists.userId, ctx.user.id))
          .limit(1);

        if (!therapist.length) throw new Error("Therapist not found");

        // Só as mudanças que a tela oferece, e "Desfazer" não volta por cima de outra
        // consulta marcada no mesmo horário (auditoria de 07/12/2026, item 3).
        await comAgendaTravada(db, therapist[0].id, async (tx) => {
          const [atual] = await tx
            .select({ status: appointments.status, scheduledAt: appointments.scheduledAt, duration: appointments.duration })
            .from(appointments)
            .where(and(eq(appointments.id, input.id), eq(appointments.therapistId, therapist[0].id)))
            .limit(1);
          if (!atual) throw new Error("Consulta não encontrada.");
          if (atual.status === input.status) return;
          const recusa = mudancaDeSituacaoPermitida(atual.status, input.status, atual.scheduledAt);
          if (recusa) throw new Error(recusa);
          if (input.status === "scheduled" && (await horarioEmConflito(tx, therapist[0].id, atual.scheduledAt, atual.duration ?? 60, input.id))) {
            throw new Error("Já existe outra consulta nesse horário, então não dá para desfazer. Remarque uma das duas antes.");
          }
          await tx
            .update(appointments)
            .set({ status: input.status })
            .where(and(eq(appointments.id, input.id), eq(appointments.therapistId, therapist[0].id)));
        });

        return { success: true } as const;
      }),

    // Edita data/hora, duração, valor e observação de uma consulta do terapeuta.
    editar: therapistProcedure
      .input(z.object({
        id: z.number(),
        scheduledAt: z.string().max(40).optional(),
        duration: z.number().int().min(1).max(480).optional(),
        price: precoEmCentavos.nullish(),
        notes: z.string().max(500).nullish(),
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        const therapist = await db.select({ id: therapists.id }).from(therapists)
          .where(eq(therapists.userId, ctx.user.id)).limit(1);
        if (!therapist.length) throw new Error("Therapist not found");
        const set: Partial<typeof appointments.$inferInsert> = {};
        if (input.scheduledAt !== undefined) {
          const quando = new Date(input.scheduledAt);
          if (Number.isNaN(quando.getTime())) throw new Error("Data/hora inválida");
          set.scheduledAt = quando;
        }
        if (input.duration !== undefined) set.duration = input.duration;
        if (input.price !== undefined) set.price = input.price ?? null;
        if (input.notes !== undefined) set.notes = input.notes ?? null;
        if (Object.keys(set).length === 0) return { success: true } as const;
        const remarcou = await comAgendaTravada(db, therapist[0].id, async (tx) => {
          const [atual] = await tx.select({ status: appointments.status, scheduledAt: appointments.scheduledAt, duration: appointments.duration })
            .from(appointments).where(and(eq(appointments.id, input.id), eq(appointments.therapistId, therapist[0].id))).limit(1);
          if (!atual) throw new Error("Consulta não encontrada.");
          const quando = set.scheduledAt ?? atual.scheduledAt;
          const dur = (set.duration ?? atual.duration) ?? 60;
          const mudouHorario = quando.getTime() !== atual.scheduledAt.getTime();
          if (mudouHorario || dur !== atual.duration) {
            if (atual.status !== "scheduled") throw new Error("Só dá para mudar o horário de uma consulta agendada.");
            // Recusa se colidir com outra consulta (ignora a própria). Mesma checagem
            // que a Luma faz ao remarcar, agora com a agenda travada (item 3).
            if (await horarioEmConflito(tx, therapist[0].id, quando, dur, input.id)) {
              throw new Error("Já existe uma consulta nesse horário. Escolha outro.");
            }
          }
          // Remarcou: a presença confirmada era para o horário antigo, e o paciente
          // recebe o aviso do horário novo (item 4). Corrigir o horário de uma
          // consulta que já passou não avisa ninguém.
          if (mudouHorario) set.confirmedAt = null;
          const avisar = mudouHorario && quando.getTime() > Date.now();
          // Só edita se a consulta pertence a este terapeuta (escopo/segurança).
          // remarcadaEm com o now() do banco: o dedup compara com o createdAt dos avisos.
          await tx.update(appointments).set({ ...set, ...(avisar ? { remarcadaEm: sql`now()` } : {}) })
            .where(and(eq(appointments.id, input.id), eq(appointments.therapistId, therapist[0].id)));
          return avisar;
        });
        if (remarcou && process.env.NOTIFICATIONS_ENABLED === "true") void rodarCicloDeNotificacoes();
        return { success: true } as const;
      }),

    /**
     * Marca pago/pendente e/ou ajusta o valor de uma consulta. Registro
     * financeiro simples (não é gateway): a psicóloga controla quem já acertou.
     * paidAt guarda quando foi marcada como paga; some ao voltar para pendente.
     * paymentUpdatedBy guarda o usuário autenticado que fez a última alteração.
     */
    setPayment: therapistProcedure
      .input(z.object({
        id: z.number(),
        paid: z.boolean().optional(),
        price: precoEmCentavos.nullish(),
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");

        const therapist = await db
          .select({ id: therapists.id })
          .from(therapists)
          .where(eq(therapists.userId, ctx.user.id))
          .limit(1);
        if (!therapist.length) throw new Error("Therapist not found");

        // "Pago" sem valor não soma nada e confundia a Agenda (cancelada "Sem preço"
        // marcada como "Pago", 07/12/2026); cancelada não recebe pagamento (QA de
        // 09/12/2026). Voltar para pendente continua livre (é a devolução).
        if (input.paid === true) {
          const [atual] = await db
            .select({ price: appointments.price, status: appointments.status })
            .from(appointments)
            .where(and(eq(appointments.id, input.id), eq(appointments.therapistId, therapist[0].id)))
            .limit(1);
          if (!atual) throw new Error("Appointment not found");
          const motivo = motivoParaNaoMarcarPaga({ status: atual.status, price: input.price !== undefined ? input.price : atual.price });
          if (motivo) throw new Error(motivo);
        }

        const set: Partial<typeof appointments.$inferInsert> = {};
        if (input.paid !== undefined) {
          set.paid = input.paid;
          set.paidAt = input.paid ? new Date() : null;
          // Voltar para "não pago" também desfaz o "Já paguei" do paciente; senão
          // a consulta reapareceria como "aguardando confirmação".
          if (!input.paid) set.pagamentoInformadoEm = null;
        }
        if (input.price !== undefined) set.price = input.price ?? null;
        if (input.paid !== undefined || input.price !== undefined) {
          set.paymentUpdatedBy = ctx.user.id;
        }
        if (Object.keys(set).length === 0) return { success: true } as const;

        const updated = await db
          .update(appointments)
          .set(set)
          .where(and(eq(appointments.id, input.id), eq(appointments.therapistId, therapist[0].id)))
          .returning({
            id: appointments.id,
            paymentUpdatedBy: appointments.paymentUpdatedBy,
            paidAt: appointments.paidAt,
            updatedAt: appointments.updatedAt,
          });

        if (!updated.length) throw new Error("Appointment not found");
        return { success: true, appointment: updated[0] } as const;
      }),

    /** Consultas em que o paciente disse "Já paguei" e ela ainda não confirmou. */
    pagamentosInformados: therapistProcedure.query(async ({ ctx }) => {
      const db = await getDb();
      if (!db) return [];
      return db
        .select({
          id: appointments.id,
          patientId: appointments.patientId,
          scheduledAt: appointments.scheduledAt,
          price: appointments.price,
          pagamentoInformadoEm: appointments.pagamentoInformadoEm,
        })
        .from(appointments)
        .innerJoin(therapists, eq(therapists.id, appointments.therapistId))
        .where(and(eq(therapists.userId, ctx.user.id), isNotNull(appointments.pagamentoInformadoEm), eq(appointments.paid, false)))
        .orderBy(asc(appointments.pagamentoInformadoEm));
    }),

    /** "Não recebi": desfaz o "Já paguei" e a consulta volta a ficar em aberto para o paciente. */
    recusarPagamentoInformado: therapistProcedure
      .input(z.object({ id: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        const consulta = await consultaDaPsicologa(db, ctx.user.id, input.id);
        if (!consulta) throw new Error("Consulta não encontrada.");
        await db.update(appointments).set({ pagamentoInformadoEm: null }).where(eq(appointments.id, input.id));
        return { success: true } as const;
      }),

    /**
     * Consultas pagas de um ano, para o arquivo de recibos do Receita Saúde no Financeiro
     * (shared/receitaSaude.ts). Vale o ano do pagamento ou o da sessão: a tela escolhe qual
     * data vai no recibo. Traz o CPF e o nascimento do paciente (menor de idade: quem paga é
     * o responsável), que a lista de pacientes não traz.
     */
    recibosParaReceitaSaude: therapistProcedure
      .input(z.object({ ano: z.number().int().min(2025).max(2100) }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) return [];
        return db
          .select({
            id: appointments.id,
            scheduledAt: appointments.scheduledAt,
            // Cancelada ou falta paga entra desmarcada: a tela deixa ela decidir.
            status: appointments.status,
            price: appointments.price,
            paidAt: appointments.paidAt,
            pagamentoInformadoEm: appointments.pagamentoInformadoEm,
            patientId: patients.id,
            firstName: patients.firstName,
            lastName: patients.lastName,
            cpf: patients.cpf,
            dateOfBirth: patients.dateOfBirth,
            guardianName: patients.guardianName,
          })
          .from(appointments)
          .innerJoin(therapists, eq(therapists.id, appointments.therapistId))
          .innerJoin(patients, and(eq(patients.id, appointments.patientId), eq(patients.therapistId, therapists.id)))
          .where(
            and(
              eq(therapists.userId, ctx.user.id),
              eq(appointments.paid, true),
              sql`${appointments.price} > 0`,
              or(
                sql`extract(year from (coalesce(${appointments.pagamentoInformadoEm}, ${appointments.paidAt}, ${appointments.scheduledAt}) at time zone 'America/Sao_Paulo')) = ${input.ano}`,
                sql`extract(year from (${appointments.scheduledAt} at time zone 'America/Sao_Paulo')) = ${input.ano}`,
              ),
            ),
          )
          .orderBy(asc(appointments.scheduledAt));
      }),

    /**
     * Pacientes EXTRAS da consulta (chamada em grupo: casal; pais + criança).
     * Cada um entra na sala logado com a própria conta — ver roomAccess.ts.
     */
    participantes: therapistProcedure
      .input(z.object({ appointmentId: z.number().int() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) return [];
        const consulta = await consultaDaPsicologa(db, ctx.user.id, input.appointmentId);
        if (!consulta) return [];
        return db
          .select({ patientId: patients.id, firstName: patients.firstName, lastName: patients.lastName })
          .from(appointmentParticipants)
          .innerJoin(patients, eq(patients.id, appointmentParticipants.patientId))
          .where(eq(appointmentParticipants.appointmentId, input.appointmentId))
          .orderBy(asc(appointmentParticipants.createdAt));
      }),

    adicionarParticipante: therapistProcedure
      .input(z.object({ appointmentId: z.number().int(), patientId: z.number().int() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        const consulta = await consultaDaPsicologa(db, ctx.user.id, input.appointmentId);
        if (!consulta) throw new Error("Consulta não encontrada.");
        // Só paciente DELA (therapistId no WHERE).
        const paciente = await db
          .select({ id: patients.id })
          .from(patients)
          .where(and(eq(patients.id, input.patientId), eq(patients.therapistId, consulta.therapistId)))
          .limit(1);
        if (!paciente.length) throw new Error("Paciente não encontrado.");
        const atuais = await db
          .select({ patientId: appointmentParticipants.patientId })
          .from(appointmentParticipants)
          .where(eq(appointmentParticipants.appointmentId, input.appointmentId));
        const motivo = motivoParaRecusarParticipante({
          ehPrincipal: consulta.patientId === input.patientId,
          jaParticipa: atuais.some((a) => a.patientId === input.patientId),
          extras: atuais.length,
        });
        if (motivo) throw new Error(motivo);
        await db
          .insert(appointmentParticipants)
          .values({ appointmentId: input.appointmentId, patientId: input.patientId })
          .onConflictDoNothing();
        return { ok: true } as const;
      }),

    removerParticipante: therapistProcedure
      .input(z.object({ appointmentId: z.number().int(), patientId: z.number().int() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        const consulta = await consultaDaPsicologa(db, ctx.user.id, input.appointmentId);
        if (!consulta) throw new Error("Consulta não encontrada.");
        await db
          .delete(appointmentParticipants)
          .where(
            and(
              eq(appointmentParticipants.appointmentId, input.appointmentId),
              eq(appointmentParticipants.patientId, input.patientId),
            ),
          );
        return { ok: true } as const;
      }),
  }),

  sessions: router({
    list: therapistProcedure.query(async ({ ctx }) => {
      const db = await getDb();
      if (!db) return [];
      
      const therapist = await db
        .select()
        .from(therapists)
        .where(eq(therapists.userId, ctx.user.id))
        .limit(1);
      
      if (!therapist.length) return [];
      
      return db
        .select()
        .from(sessions)
        .where(eq(sessions.therapistId, therapist[0].id));
    }),

    // Lista as sessões de um paciente do terapeuta logado (mais recentes primeiro).
    getByPatient: therapistProcedure
      .input(z.object({ patientId: z.number() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) return [];

        const therapist = await db
          .select()
          .from(therapists)
          .where(eq(therapists.userId, ctx.user.id))
          .limit(1);

        if (!therapist.length) return [];

        return db
          .select()
          .from(sessions)
          .where(
            and(
              eq(sessions.patientId, input.patientId),
              eq(sessions.therapistId, therapist[0].id),
            ),
          )
          .orderBy(desc(sessions.startedAt));
      }),

    create: therapistProcedure
      .input(z.object({
        appointmentId: z.number().optional().default(0),
        patientId: z.number(),
        clinicalNotes: z.string().max(TEXTO_CLINICO_MAX),
        treatment: z.string().max(TEXTO_CLINICO_MAX).optional(),
        nextSteps: z.string().max(TEXTO_CLINICO_MAX).optional(),
        mood: z.string().max(200).optional(),
        // Evolução estruturada SOAP (opcional; sessões antigas não têm).
        subjective: z.string().max(TEXTO_CLINICO_MAX).optional(),
        objective: z.string().max(TEXTO_CLINICO_MAX).optional(),
        assessment: z.string().max(TEXTO_CLINICO_MAX).optional(),
        plan: z.string().max(TEXTO_CLINICO_MAX).optional(),
        // Aba "Evolução" (0037): humor 0–10 e fase do tratamento.
        moodScore: z.number().int().min(0).max(10).optional(),
        fase: z.enum(FASES_VALORES).optional(),
        // Quando a sessão aconteceu (registro feito depois). Sem consulta ligada;
        // com consulta, vale o horário dela.
        startedAt: z.date().optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");

        const therapist = await db
          .select()
          .from(therapists)
          .where(eq(therapists.userId, ctx.user.id))
          .limit(1);

        if (!therapist.length) throw new Error("Therapist not found");

        // Ensure the patient belongs to this therapist before recording a session.
        const patient = await db
          .select()
          .from(patients)
          .where(and(eq(patients.id, input.patientId), eq(patients.therapistId, therapist[0].id)))
          .limit(1);

        if (!patient.length) throw new Error("Patient not found for this therapist");
        const consulta = await exigirConsultaDoPaciente(db, input.appointmentId, therapist[0].id, input.patientId);
        const agora = new Date();
        if (!consulta && input.startedAt && input.startedAt.getTime() > agora.getTime() + 5 * 60_000) {
          throw new Error("A data da sessão não pode ser no futuro.");
        }
        // Sessão de uma consulta: a data é a da consulta, não a do registro.
        const startedAt = consulta?.scheduledAt ?? input.startedAt ?? agora;

        // Trava por psicóloga: dois envios iguais (clique duplo, requisição
        // repetida) não viram duas sessões. Uma consulta tem uma sessão por
        // paciente; sem consulta, o mesmo texto do mesmo paciente em 2 minutos é o
        // mesmo registro.
        return db.transaction(async (tx) => {
          await tx.execute(sql`select pg_advisory_xact_lock(${TRAVA_DAS_SESSOES}::int4, ${therapist[0].id}::int4)`);
          const doMesmoPaciente = and(eq(sessions.therapistId, therapist[0].id), eq(sessions.patientId, input.patientId));
          if (consulta) {
            const [jaTem] = await tx
              .select({ id: sessions.id })
              .from(sessions)
              .where(and(doMesmoPaciente, eq(sessions.appointmentId, consulta.id)))
              .limit(1);
            if (jaTem) throw new Error("Esta consulta já tem uma sessão registrada no prontuário.");
          } else {
            const [repetida] = await tx
              .select({ id: sessions.id })
              .from(sessions)
              .where(and(
                doMesmoPaciente,
                eq(sessions.appointmentId, 0),
                gte(sessions.createdAt, new Date(agora.getTime() - 2 * 60_000)),
                eq(sessions.clinicalNotes, input.clinicalNotes),
                sql`${sessions.subjective} is not distinct from ${input.subjective ?? null}`,
                sql`${sessions.plan} is not distinct from ${input.plan ?? null}`,
              ))
              .limit(1);
            if (repetida) return { id: repetida.id, repetida: true as const };
          }
          const [criada] = await tx.insert(sessions).values({
            appointmentId: input.appointmentId,
            patientId: input.patientId,
            therapistId: therapist[0].id,
            startedAt,
            clinicalNotes: input.clinicalNotes,
            treatment: input.treatment,
            nextSteps: input.nextSteps,
            mood: input.mood,
            subjective: input.subjective,
            objective: input.objective,
            assessment: input.assessment,
            plan: input.plan,
            moodScore: input.moodScore,
            fase: input.fase,
          }).returning({ id: sessions.id });
          return { id: criada.id, repetida: false as const };
        });
      }),

    /**
     * Humor (0–10) e fase de uma sessão JÁ registrada, pela aba "Evolução".
     * Só essas duas classificações: o texto clínico da sessão não muda por aqui
     * (o registro do que aconteceu não se reescreve). null limpa o campo.
     */
    classificar: therapistProcedure
      .input(z.object({
        sessionId: z.number().int(),
        moodScore: z.number().int().min(0).max(10).nullable(),
        fase: z.enum(FASES_VALORES).nullable(),
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        const therapist = await db
          .select({ id: therapists.id })
          .from(therapists)
          .where(eq(therapists.userId, ctx.user.id))
          .limit(1);
        if (!therapist.length) throw new Error("Therapist not found");
        // therapistId no WHERE: uma psicóloga não classifica sessão de outra.
        const atualizadas = await db
          .update(sessions)
          .set({ moodScore: input.moodScore, fase: input.fase })
          .where(and(eq(sessions.id, input.sessionId), eq(sessions.therapistId, therapist[0].id)))
          .returning({ id: sessions.id });
        if (!atualizadas.length) throw new Error("Sessão não encontrada.");
        return { ok: true } as const;
      }),
  }),

  sessionNotes: router({
    save: therapistProcedure
      .input(z.object({
        sessionId: z.number().optional(),
        appointmentId: z.number(),
        patientId: z.number(),
        notes: z.string().max(TEXTO_CLINICO_MAX),
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");

        // Derive the therapist from the authenticated user, never from input.
        const therapist = await db
          .select()
          .from(therapists)
          .where(eq(therapists.userId, ctx.user.id))
          .limit(1);

        if (!therapist.length) throw new Error("Therapist not found");
        const therapistId = therapist[0].id;

        // Ensure the patient belongs to this therapist before writing notes.
        const patient = await db
          .select()
          .from(patients)
          .where(and(eq(patients.id, input.patientId), eq(patients.therapistId, therapistId)))
          .limit(1);

        if (!patient.length) throw new Error("Patient not found for this therapist");
        await exigirConsultaDoPaciente(db, input.appointmentId, therapistId, input.patientId);

        try {
          // Check if note exists
          const existing = await db
            .select()
            .from(sessionNotes)
            .where(
              and(
                eq(sessionNotes.appointmentId, input.appointmentId),
                eq(sessionNotes.patientId, input.patientId),
                eq(sessionNotes.therapistId, therapistId)
              )
            )
            .limit(1);

          if (existing.length > 0) {
            // Update existing
            await db
              .update(sessionNotes)
              .set({ notes: input.notes })
              .where(eq(sessionNotes.id, existing[0].id));
            return { success: true, id: existing[0].id, action: "updated" };
          } else {
            // Insert new
            await db.insert(sessionNotes).values({
              sessionId: input.sessionId || 0,
              appointmentId: input.appointmentId,
              patientId: input.patientId,
              therapistId,
              notes: input.notes,
            });
            return { success: true, id: 0, action: "created" };
          }
        } catch (error) {
          console.error("Error saving session notes:", error);
          throw error;
        }
      }),

    getByAppointment: therapistProcedure
      .input(z.object({
        appointmentId: z.number(),
      }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");

        const therapist = await db
          .select()
          .from(therapists)
          .where(eq(therapists.userId, ctx.user.id))
          .limit(1);

        if (!therapist.length) return [];

        try {
          const notes = await db
            .select()
            .from(sessionNotes)
            .where(
              and(
                eq(sessionNotes.appointmentId, input.appointmentId),
                eq(sessionNotes.therapistId, therapist[0].id)
              )
            );
          return notes;
        } catch (error) {
          console.error("Error fetching session notes:", error);
          throw error;
        }
      }),

    getByPatient: therapistProcedure
      .input(z.object({
        patientId: z.number(),
      }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");

        const therapist = await db
          .select()
          .from(therapists)
          .where(eq(therapists.userId, ctx.user.id))
          .limit(1);

        if (!therapist.length) return [];

        try {
          const notes = await db
            .select()
            .from(sessionNotes)
            .where(
              and(
                eq(sessionNotes.patientId, input.patientId),
                eq(sessionNotes.therapistId, therapist[0].id)
              )
            );
          return notes;
        } catch (error) {
          console.error("Error fetching patient notes:", error);
          throw error;
        }
      }),
  }),

  // Modelos de anotação do próprio psicólogo (nome + corpo em markdown).
  noteTemplates: router({
    list: therapistProcedure.query(async ({ ctx }) => {
      const db = await getDb();
      if (!db) return [];
      const therapist = await db
        .select({ noteTemplates: therapists.noteTemplates })
        .from(therapists)
        .where(eq(therapists.userId, ctx.user.id))
        .limit(1);
      return therapist[0]?.noteTemplates ?? [];
    }),

    // Substitui a lista inteira (o cliente manda o conjunto atual). Garante no
    // máximo um padrão: se vier mais de um marcado, vale o primeiro.
    save: therapistProcedure
      .input(noteTemplatesSchema)
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        const therapist = await db
          .select({ id: therapists.id })
          .from(therapists)
          .where(eq(therapists.userId, ctx.user.id))
          .limit(1);
        if (!therapist.length) throw new Error("Therapist not found");

        let achouPadrao = false;
        const normalizados = input.map((tpl) => {
          const padrao = Boolean(tpl.padrao) && !achouPadrao;
          if (padrao) achouPadrao = true;
          return { ...tpl, padrao };
        });

        await db
          .update(therapists)
          .set({ noteTemplates: normalizados })
          .where(eq(therapists.id, therapist[0].id));
        return { success: true } as const;
      }),

    // Modelo de prontuário do profissional (documento enviado): estado atual.
    getModelo: therapistProcedure.query(async ({ ctx }) => {
      const db = await getDb();
      if (!db) return { nome: null as string | null, temModelo: false };
      const t = await db
        .select({ nome: therapists.prontuarioModelName, modelo: therapists.prontuarioModel })
        .from(therapists)
        .where(eq(therapists.userId, ctx.user.id))
        .limit(1);
      return { nome: t[0]?.nome ?? null, temModelo: Boolean(t[0]?.modelo?.trim()) };
    }),

    // Recebe o arquivo (já no Storage), extrai o texto e guarda como o modelo de
    // prontuário do profissional. Só o TEXTO é guardado (a Luma usa como formato);
    // o arquivo é removido do Storage depois.
    saveModelo: therapistProcedure
      .input(z.object({ fileKey: z.string().max(512), fileName: z.string().max(256), fileType: z.string().max(120) }))
      .mutation(async ({ ctx, input }) => {
        exigirLimiteDeLeituraDePdf(ctx.user.id);
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        const therapist = await db
          .select({ id: therapists.id })
          .from(therapists)
          .where(eq(therapists.userId, ctx.user.id))
          .limit(1);
        if (!therapist.length) throw new Error("Therapist not found");

        // Segurança: o fileKey vem do cliente e o download usa a service role
        // (fura a RLS do bucket). Aceita SÓ um arquivo no próprio prefixo do
        // usuário (`<uid>/modelo/...`, o mesmo que uploadModelFile gera); sem
        // isso, daria para ler/apagar arquivo de outro escopo (IDOR).
        if (!chavePertenceAoUsuario(input.fileKey, ctx.user.openId, "modelo")) {
          throw new Error("Arquivo inválido.");
        }

        try {
          const buffer = await downloadDocumentFile(input.fileKey);
          if (!buffer) throw new Error("Não foi possível ler o arquivo enviado.");
          let texto = "";
          try {
            const chunks = await extractClinicalDocument(buffer, input.fileType, input.fileName);
            texto = chunks.map((c) => c.content).join("\n").trim().slice(0, 8000);
          } catch (e) {
            throw new Error(e instanceof Error ? e.message : "Falha ao extrair o texto do arquivo.");
          }
          if (!texto) {
            throw new Error("Não consegui extrair texto do arquivo (use um PDF ou DOCX com texto).");
          }
          await db
            .update(therapists)
            .set({ prontuarioModel: texto, prontuarioModelName: input.fileName })
            .where(eq(therapists.id, therapist[0].id));
          return { success: true } as const;
        } finally {
          // Só o texto importa para a Luma; o arquivo é temporário. Remove sempre
          // (sucesso ou falha) para não deixar órfão no Storage.
          await removeStorageFile(input.fileKey);
        }
      }),

    // Remove o modelo de prontuário do profissional.
    clearModelo: therapistProcedure.mutation(async ({ ctx }) => {
      const db = await getDb();
      if (!db) throw new Error("Database not available");
      await db
        .update(therapists)
        .set({ prontuarioModel: null, prontuarioModelName: null })
        .where(eq(therapists.userId, ctx.user.id));
      return { success: true } as const;
    }),

    // Modelo de contrato terapêutico e os dados dela que entram nele.
    getContrato: therapistProcedure.query(async ({ ctx }) => {
      const db = await getDb();
      if (!db) return { texto: null as string | null, nome: null as string | null, crp: null as string | null, pixChave: null as string | null };
      const [t] = await db
        .select({ texto: therapists.contratoModelo, nome: therapists.contratoModeloNome, crp: therapists.crp, pixChave: therapists.pixChave })
        .from(therapists)
        .where(eq(therapists.userId, ctx.user.id))
        .limit(1);
      return { texto: t?.texto ?? null, nome: t?.nome ?? null, crp: t?.crp ?? null, pixChave: t?.pixChave ?? null };
    }),

    saveContrato: therapistProcedure
      .input(z.object({ texto: contratoTextoSchema }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        await db
          .update(therapists)
          .set({ contratoModelo: input.texto })
          .where(eq(therapists.userId, ctx.user.id));
        return { success: true } as const;
      }),

    // Como o saveModelo: o arquivo é temporário, só o texto fica. Sem cortes, porque
    // aqui o texto É o documento (os cortes do RAG repetem trechos).
    importarContrato: therapistProcedure
      .input(z.object({ fileKey: z.string().max(512), fileName: z.string().max(256), fileType: z.string().max(120) }))
      .mutation(async ({ ctx, input }) => {
        exigirLimiteDeLeituraDePdf(ctx.user.id);
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        // O fileKey vem do cliente e o download fura a RLS: só o prefixo do próprio usuário.
        if (!chavePertenceAoUsuario(input.fileKey, ctx.user.openId, "modelo")) {
          throw new Error("Arquivo inválido.");
        }

        try {
          const buffer = await downloadDocumentFile(input.fileKey);
          if (!buffer) throw new Error("Não foi possível ler o arquivo enviado.");
          const paginas = await extractClinicalDocument(buffer, input.fileType, input.fileName, textoSemCortes, { ocr: false });
          const texto = paginas.map((p) => p.content).join("\n\n").trim().slice(0, TAMANHO_MAXIMO_DO_CONTRATO);
          if (!texto) {
            throw new Error("Não consegui extrair texto do arquivo (use um PDF ou DOCX com texto).");
          }
          await db
            .update(therapists)
            .set({ contratoModelo: texto, contratoModeloNome: input.fileName })
            .where(eq(therapists.userId, ctx.user.id));
          return { success: true } as const;
        } finally {
          await removeStorageFile(input.fileKey);
        }
      }),

    // Remove o modelo: gerar contrato volta a pedir um.
    clearContrato: therapistProcedure.mutation(async ({ ctx }) => {
      const db = await getDb();
      if (!db) throw new Error("Database not available");
      await db
        .update(therapists)
        .set({ contratoModelo: null, contratoModeloNome: null })
        .where(eq(therapists.userId, ctx.user.id));
      return { success: true } as const;
    }),
  }),

  // Documentos dos prontuários (metadados; o arquivo fica no Supabase Storage).
  documents: router({
    getByPatient: therapistProcedure
      .input(z.object({ patientId: z.number() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) return [];

        const therapist = await db
          .select()
          .from(therapists)
          .where(eq(therapists.userId, ctx.user.id))
          .limit(1);

        if (!therapist.length) return [];

        return db
          .select()
          .from(documents)
          .where(
            and(
              eq(documents.patientId, input.patientId),
              eq(documents.therapistId, therapist[0].id),
            ),
          )
          .orderBy(desc(documents.createdAt));
      }),

    // Registra os metadados após o upload do arquivo no Storage.
    create: therapistProcedure
      .input(z.object({
        patientId: z.number(),
        fileName: z.string().max(255),
        fileKey: z.string().max(500),
        // Ignorados: o servidor grava o caminho, o tipo e o tamanho que o Storage
        // registrou (o navegador podia declarar qualquer coisa).
        fileUrl: z.string().max(500).optional(),
        fileType: z.string().max(150).optional(),
        fileSize: z.number().optional(),
        documentType: z.enum(["prescription", "report", "exam", "attachment", "other"]).default("other"),
        description: z.string().max(1000).optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");

        const therapist = await db
          .select()
          .from(therapists)
          .where(eq(therapists.userId, ctx.user.id))
          .limit(1);

        if (!therapist.length) throw new Error("Therapist not found");

        const patient = await db
          .select()
          .from(patients)
          .where(and(eq(patients.id, input.patientId), eq(patients.therapistId, therapist[0].id)))
          .limit(1);

        if (!patient.length) throw new Error("Patient not found for this therapist");

        // O fileKey vem do cliente, e o worker de indexação baixa o arquivo com a
        // service role (fura a RLS do bucket). Só aceita arquivo na pasta que o
        // próprio upload gera: `<uid>/<patientId>/<arquivo>`. Sem isso, registrar o
        // caminho de um arquivo de outra pessoa o colocava no RAG desta psicóloga.
        if (!chavePertenceAoUsuario(input.fileKey, ctx.user.openId, String(input.patientId))) {
          throw new Error("Arquivo inválido.");
        }
        const arquivo = await conferirArquivoEnviado(db, input.fileKey, ctx.user.openId);

        const inserted = await db.insert(documents).values({
          patientId: input.patientId,
          therapistId: therapist[0].id,
          fileName: input.fileName,
          fileKey: input.fileKey,
          fileUrl: input.fileKey,
          fileType: arquivo.tipo,
          fileSize: arquivo.bytes,
          documentType: input.documentType,
          description: input.description,
        }).returning({ id: documents.id });

        return { success: true, documentId: inserted[0]?.id } as const;
      }),

    // Mostra o documento ao paciente, ou volta a deixá-lo privado (tipo nulo).
    compartilhar: therapistProcedure
      .input(z.object({ id: z.number(), tipo: tipoParaPacienteSchema.nullable() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        const [therapist] = await db
          .select({ id: therapists.id })
          .from(therapists)
          .where(eq(therapists.userId, ctx.user.id))
          .limit(1);
        if (!therapist) throw new Error("Therapist not found");
        const alterados = await db
          .update(documents)
          .set({ tipoParaPaciente: input.tipo, compartilhadoEm: input.tipo ? new Date() : null })
          .where(and(eq(documents.id, input.id), eq(documents.therapistId, therapist.id)))
          .returning({ id: documents.id });
        if (!alterados.length) throw new Error("Documento não encontrado.");
        return { success: true } as const;
      }),

    // Link temporário do arquivo. Passa por aqui, e não direto pelo Storage, para o
    // download exigir o aparelho confirmado, como o resto do prontuário.
    urlDoArquivo: therapistProcedure
      .input(z.object({ id: z.number(), baixar: z.boolean().optional() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) return { url: null };
        const [doc] = await db
          .select({ fileKey: documents.fileKey, fileName: documents.fileName })
          .from(documents)
          .innerJoin(therapists, eq(therapists.id, documents.therapistId))
          .where(and(eq(documents.id, input.id), eq(therapists.userId, ctx.user.id)))
          .limit(1);
        return { url: doc ? await signDocumentUrl(doc.fileKey, 300, input.baixar ? doc.fileName : undefined) : null };
      }),

    // Texto do PDF ou DOCX, para baixar no outro formato. Sem leitura de imagem
    // (OCR): ela segura centenas de MB, e o servidor do plano grátis tem 512.
    textoDoArquivo: therapistProcedure
      .input(z.object({ id: z.number() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) return { texto: "" };
        const [doc] = await db
          .select({ fileKey: documents.fileKey, fileName: documents.fileName, fileType: documents.fileType })
          .from(documents)
          .innerJoin(therapists, eq(therapists.id, documents.therapistId))
          .where(and(eq(documents.id, input.id), eq(therapists.userId, ctx.user.id)))
          .limit(1);
        if (!doc) return { texto: "" };
        if (!dentroDoLimite(`conversao:${ctx.user.id}`, 10, 60_000)) {
          throw new Error("Muitas conversões seguidas. Espere um minuto.");
        }
        const buffer = await downloadDocumentFile(doc.fileKey);
        if (!buffer) throw new Error("Não foi possível ler o arquivo.");
        const paginas = await extractClinicalDocument(buffer, doc.fileType ?? "", doc.fileName, textoSemCortes, { ocr: false });
        return { texto: paginas.map((p) => p.content).join("\n\n") };
      }),

    // Apaga o ARQUIVO primeiro, o registro depois: se falhar no meio, sobra o registro
    // (visível, dá para tentar de novo), nunca o arquivo clínico escondido no bucket.
    delete: therapistProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");

        const therapist = await db
          .select()
          .from(therapists)
          .where(eq(therapists.userId, ctx.user.id))
          .limit(1);

        if (!therapist.length) throw new Error("Therapist not found");

        const rows = await db
          .select()
          .from(documents)
          .where(and(eq(documents.id, input.id), eq(documents.therapistId, therapist[0].id)))
          .limit(1);

        if (!rows.length) throw new Error("Document not found");

        await apagarArquivoDoDocumento(rows[0].fileKey);
        await db.delete(documents).where(eq(documents.id, input.id));
        return { success: true, fileKey: rows[0].fileKey } as const;
      }),
  }),

  // Lembretes/notificações: histórico in-app e disparo do ciclo de envio.
  notifications: router({
    list: therapistProcedure.query(async ({ ctx }) => {
      const db = await getDb();
      if (!db) return [];

      const therapist = await db
        .select()
        .from(therapists)
        .where(eq(therapists.userId, ctx.user.id))
        .limit(1);

      if (!therapist.length) return [];

      return db
        .select({
          id: notifications.id,
          appointmentId: notifications.appointmentId,
          recipientType: notifications.recipientType,
          recipientEmail: notifications.recipientEmail,
          notificationType: notifications.notificationType,
          status: notifications.status,
          sentAt: notifications.sentAt,
          createdAt: notifications.createdAt,
        })
        .from(notifications)
        .innerJoin(appointments, eq(notifications.appointmentId, appointments.id))
        // Oculta as que a psicóloga já limpou (dismissedAt). O registro continua
        // no banco para o dedupe do agendador — ver notifications.dismiss.
        .where(
          and(
            eq(appointments.therapistId, therapist[0].id),
            isNull(notifications.dismissedAt),
          ),
        )
        .orderBy(desc(notifications.createdAt))
        .limit(50);
    }),

    /**
     * Oculta UMA notificação da lista da psicóloga.
     *
     * Não apaga de propósito: o agendador roda a cada 15 min e recria as
     * notificações que faltam (dedupe por consulta+tipo+destinatário). Se a linha
     * sumisse, ele a recriaria e reenviaria o e-mail. Marcar dismissedAt tira da
     * vista sem mexer nesse controle.
     */
    dismiss: therapistProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");

        const therapist = await db
          .select({ id: therapists.id })
          .from(therapists)
          .where(eq(therapists.userId, ctx.user.id))
          .limit(1);
        if (!therapist.length) throw new Error("Therapist not found");

        // Confere que a notificação é de uma consulta desta psicóloga.
        const rows = await db
          .select({ id: notifications.id })
          .from(notifications)
          .innerJoin(appointments, eq(appointments.id, notifications.appointmentId))
          .where(
            and(
              eq(notifications.id, input.id),
              eq(appointments.therapistId, therapist[0].id),
            ),
          )
          .limit(1);
        if (!rows.length) throw new Error("Notificação não encontrada.");

        await db
          .update(notifications)
          .set({ dismissedAt: new Date() })
          .where(eq(notifications.id, input.id));
        return { success: true } as const;
      }),

    /** Oculta TODAS as notificações da psicóloga (limpar a lista de uma vez). */
    dismissAll: therapistProcedure.mutation(async ({ ctx }) => {
      const db = await getDb();
      if (!db) throw new Error("Database not available");

      const therapist = await db
        .select({ id: therapists.id })
        .from(therapists)
        .where(eq(therapists.userId, ctx.user.id))
        .limit(1);
      if (!therapist.length) throw new Error("Therapist not found");

      const minhasConsultas = db
        .select({ id: appointments.id })
        .from(appointments)
        .where(eq(appointments.therapistId, therapist[0].id));

      await db
        .update(notifications)
        .set({ dismissedAt: new Date() })
        .where(
          and(
            inArray(notifications.appointmentId, minhasConsultas),
            isNull(notifications.dismissedAt),
          ),
        );
      return { success: true } as const;
    }),
    // `notifications.run` foi REMOVIDO: nenhuma tela usava, e ele deixava
    // qualquer psicóloga disparar o ciclo de e-mails do sistema INTEIRO, fora da
    // trava contra envio duplicado. O ciclo roda pelo agendador e logo após
    // agendar (rodarCicloDeNotificacoes).
  }),

  videoCalls: router({
    /**
     * Servidores ICE da chamada. As credenciais TURN valem enquanto a chave
     * viver, então só vão para quem tem acesso aprovado a ESTA sala (a mesma regra
     * da sinalização), não para qualquer conta logada (auditoria de 07/12/2026,
     * item 11). Sem acesso, só o STUN público. A chave fica no servidor (server/turn.ts).
     */
    iceServers: protectedProcedure
      .input(z.object({ roomId: z.string().min(1).max(200) }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        const acesso = db ? await resolverAcessoSala(db, ctx.user, input.roomId) : null;
        if (!acesso) return { iceServers: STUN_PADRAO };
        return { iceServers: await iceServersParaChamada() };
      }),

    // Histórico de videochamadas de um paciente, com URLs de gravação.
    getByPatient: therapistProcedure
      .input(z.object({ patientId: z.number() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) return [];

        const therapist = await db
          .select()
          .from(therapists)
          .where(eq(therapists.userId, ctx.user.id))
          .limit(1);

        if (!therapist.length) return [];

        return db
          .select()
          .from(videoCalls)
          .where(
            and(
              eq(videoCalls.patientId, input.patientId),
              eq(videoCalls.therapistId, therapist[0].id),
            ),
          );
      }),

    // Registra o início de uma videochamada (idempotente por roomId único).
    start: therapistProcedure
      .input(z.object({
        appointmentId: z.number(),
        patientId: z.number(),
        roomId: z.string().max(200),
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");

        const therapist = await db
          .select()
          .from(therapists)
          .where(eq(therapists.userId, ctx.user.id))
          .limit(1);

        if (!therapist.length) throw new Error("Therapist not found");
        const therapistId = therapist[0].id;

        // A sala precisa ser DESTA consulta e a consulta, dela com este paciente: a
        // mesma regra da tela e da sinalização (token da sala, dona da consulta).
        // Antes valia qualquer roomId e qualquer appointmentId de outra psicóloga.
        const acesso = await resolverAcessoSala(db, ctx.user, input.roomId);
        if (
          acesso?.role !== "therapist" ||
          acesso.appointmentId !== input.appointmentId ||
          acesso.patientId !== input.patientId
        ) {
          throw new Error("Sala inválida para esta consulta.");
        }

        // Idempotente: se a sala já foi registrada, não duplica.
        const existing = await db
          .select()
          .from(videoCalls)
          .where(eq(videoCalls.roomId, input.roomId))
          .limit(1);

        if (existing.length > 0) {
          return { roomId: input.roomId, status: "existing" as const };
        }

        await db.insert(videoCalls).values({
          appointmentId: input.appointmentId,
          patientId: input.patientId,
          therapistId,
          roomId: input.roomId,
          startedAt: new Date(),
          status: "active",
        });

        return { roomId: input.roomId, status: "created" as const };
      }),

    // Finaliza a chamada e persiste a gravação (URL + duração em segundos).
    finish: therapistProcedure
      .input(z.object({
        roomId: z.string().max(200),
        durationSeconds: z.number().optional(),
        // Só https: `z.url()` aceita "javascript:...", que a tela poria num link.
        recordingUrl: z.string().url().max(2000).refine((u) => u.startsWith("https://"), "Endereço inválido.").optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");

        const therapist = await db
          .select()
          .from(therapists)
          .where(eq(therapists.userId, ctx.user.id))
          .limit(1);

        if (!therapist.length) throw new Error("Therapist not found");

        const encerrada = await db
          .update(videoCalls)
          .set({
            endedAt: new Date(),
            duration: input.durationSeconds,
            recordingUrl: input.recordingUrl,
            status: "completed",
          })
          .where(and(eq(videoCalls.roomId, input.roomId), eq(videoCalls.therapistId, therapist[0].id)))
          .returning({ id: videoCalls.id });
        if (!encerrada.length) throw new Error("Chamada não encontrada.");

        return { success: true } as const;
      }),
  }),

  // Chat 1:1 psicóloga ↔ paciente (fora da sessão). Texto + anexos, com
  // não-lidas e busca. Os dois lados usam os mesmos procedimentos; o servidor
  // resolve o thread pela conta (ver resolverParticipanteChat).
  chat: router({
    // Lista de conversas da psicóloga: cada paciente com prévia + não-lidas.
    threads: therapistProcedure.query(async ({ ctx }) => {
      const db = await getDb();
      if (!db) return [];
      const therapist = await db
        .select({ id: therapists.id })
        .from(therapists)
        .where(eq(therapists.userId, ctx.user.id))
        .limit(1);
      if (!therapist.length) return [];
      const therapistId = therapist[0].id;

      const pacientes = await db
        .select({ id: patients.id, firstName: patients.firstName, lastName: patients.lastName })
        .from(patients)
        .where(and(eq(patients.therapistId, therapistId), ne(patients.status, "archived")));

      // Não-lidas (mandadas pelo paciente) e data da última msg, por paciente.
      const resumo = await db
        .select({
          patientId: chatMessages.patientId,
          unread: sql<number>`sum(case when ${chatMessages.senderRole} = 'patient' and ${chatMessages.readAt} is null then 1 else 0 end)`,
          lastAt: sql<string | null>`max(${chatMessages.createdAt})`,
        })
        .from(chatMessages)
        .where(eq(chatMessages.therapistId, therapistId))
        .groupBy(chatMessages.patientId);
      const porPaciente = new Map(resumo.map((r) => [r.patientId, r]));

      // Prévia: a última mensagem de CADA conversa (distinct on, pelo índice da
      // conversa). Antes eram as 400 mais recentes de todas juntas, e uma conversa
      // parada há tempo ficava sem prévia (auditoria de 07/12/2026, P3).
      const recentes = await db
        .selectDistinctOn([chatMessages.patientId], {
          patientId: chatMessages.patientId,
          content: chatMessages.content,
          fileName: chatMessages.fileName,
          senderRole: chatMessages.senderRole,
          createdAt: chatMessages.createdAt,
          deletedAt: chatMessages.deletedAt,
        })
        .from(chatMessages)
        .where(eq(chatMessages.therapistId, therapistId))
        .orderBy(chatMessages.patientId, desc(chatMessages.createdAt), desc(chatMessages.id));
      const previa = new Map<number, (typeof recentes)[number]>();
      for (const m of recentes) if (!previa.has(m.patientId)) previa.set(m.patientId, m);

      return pacientes
        .map((p) => {
          const r = porPaciente.get(p.id);
          const ult = previa.get(p.id);
          return {
            patientId: p.id,
            firstName: p.firstName,
            lastName: p.lastName,
            unread: Number(r?.unread ?? 0),
            lastAt: (r?.lastAt as string | null) ?? null,
            preview: ult
              ? ult.deletedAt
                ? "🚫 Mensagem apagada"
                : idDoGif(ult.content)
                ? "GIF"
                : ult.content?.trim() || (ult.fileName ? `📎 ${ult.fileName}` : "")
              : "",
            lastFromMe: ult?.senderRole === "therapist",
          };
        })
        .sort((a, b) => {
          if (a.lastAt && b.lastAt) return a.lastAt < b.lastAt ? 1 : -1;
          if (a.lastAt) return -1;
          if (b.lastAt) return 1;
          return `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`);
        });
    }),

    // GIFs (GIPHY pelo nosso servidor — ver server/gifs.ts). Sem a chave no
    // ambiente, `disponivel` é falso e o botão de GIF não aparece.
    gifsDisponiveis: protectedProcedure.query(() => ({ disponivel: gifsConfigurados() })),
    gifs: protectedProcedure
      .input(z.object({ busca: z.string().trim().max(50).optional() }))
      .query(({ input }) => buscarGifs(input.busca)),

    // Tamanho máximo do anexo nesta conversa, pelo plano da psicóloga. Separado
    // de `messages`, que é consultado a cada poucos segundos.
    limiteDeAnexo: protectedProcedure
      .input(z.object({ patientId: z.number().optional() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) return { maxMb: 20 };
        const part = await resolverParticipanteChat(db, ctx.user, input.patientId);
        if (!part) return { maxMb: 20 };
        return { maxMb: (await anexoMaxMbDaPsicologa(db, part.therapistId)) ?? 20 };
      }),

    // Mensagens do thread (cronológico). patientId só é usado pela psicóloga.
    messages: protectedProcedure
      .input(z.object({ patientId: z.number().optional(), search: z.string().trim().max(120).optional() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) return { role: null as "therapist" | "patient" | null, messages: [] as (typeof chatMessages.$inferSelect)[] };
        const part = await resolverParticipanteChat(db, ctx.user, input.patientId);
        if (!part) return { role: null, messages: [] };
        const filtros = [
          eq(chatMessages.therapistId, part.therapistId),
          eq(chatMessages.patientId, part.patientId),
        ];
        if (input.search) filtros.push(ilike(chatMessages.content, `%${input.search}%`));
        const rows = await db
          .select()
          .from(chatMessages)
          .where(and(...filtros))
          .orderBy(desc(chatMessages.createdAt))
          .limit(500);
        // Devolve em ordem cronológica (asc) para a interface renderizar de cima
        // para baixo; a busca desc + reverse mantém as 500 mais recentes.
        return { role: part.role, messages: rows.reverse() };
      }),

    // Envia uma mensagem (texto e/ou anexo já enviado ao Storage).
    send: protectedProcedure
      .input(
        z.object({
          patientId: z.number().optional(),
          content: z.string().trim().max(4000).optional(),
          fileKey: z.string().max(512).optional(),
          fileName: z.string().max(256).optional(),
          fileType: z.string().max(100).optional(),
          fileSize: z.number().int().nonnegative().optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        const part = await resolverParticipanteChat(db, ctx.user, input.patientId);
        if (!part) throw new Error("Conversa não disponível.");
        if (!input.content && !input.fileKey) throw new Error("Mensagem vazia.");
        // 30 por minuto por conta: conversa real fica muito abaixo, e um laço não
        // enche o banco nem a caixa do outro lado.
        if (!dentroDoLimite(`chat:${ctx.user.id}`, 30, 60_000)) {
          throw new Error("Muitas mensagens seguidas. Espere um instante.");
        }
        // Anexo: só um arquivo que o PRÓPRIO remetente subiu (`<uid>/chat/...`, o
        // caminho do uploadChatFile). O outro lado baixa por URL assinada com a
        // service role (chat.attachmentUrl), então um fileKey de terceiro aqui virava
        // download do arquivo de outra pessoa.
        if (input.fileKey && !chavePertenceAoUsuario(input.fileKey, ctx.user.openId, "chat")) {
          throw new Error("Arquivo inválido.");
        }
        // Tamanho do anexo pelo plano da psicóloga (Sussurro 5 MB, Voz 10 MB), valendo
        // para os dois lados da conversa, medido no que o Storage gravou (o tamanho
        // que o navegador manda podia ser omitido ou diminuído). O teto duro de 20 MB
        // e o espaço da conta ficam no conferirArquivoEnviado.
        const anexo = input.fileKey ? await conferirArquivoEnviado(db, input.fileKey, ctx.user.openId) : null;
        if (input.fileKey && anexo) {
          const maxMb = await anexoMaxMbDaPsicologa(db, part.therapistId);
          if (maxMb !== null && anexo.bytes > maxMb * 1024 * 1024) {
            await removeStorageFile(input.fileKey).catch(() => undefined);
            throw new Error(`Arquivo muito grande (máximo ${maxMb} MB).`);
          }
        }
        const inserted = await db
          .insert(chatMessages)
          .values({
            therapistId: part.therapistId,
            patientId: part.patientId,
            senderUserId: ctx.user.id,
            senderRole: part.role,
            content: input.content || null,
            fileKey: input.fileKey || null,
            fileName: input.fileName || null,
            fileType: anexo?.tipo || null,
            fileSize: anexo?.bytes ?? null,
          })
          .returning({ id: chatMessages.id, createdAt: chatMessages.createdAt });
        // Aviso ao destinatário (best-effort; não derruba o envio se falhar).
        try {
          await notifyNewChatMessage(db, part);
        } catch (err) {
          console.error("Falha ao notificar nova mensagem de chat:", err);
        }
        return { id: inserted[0]?.id, createdAt: inserted[0]?.createdAt } as const;
      }),

    // Editar a PRÓPRIA mensagem de texto, até 15 min (regra em shared/chatMensagem).
    edit: protectedProcedure
      .input(
        z.object({
          messageId: z.number(),
          patientId: z.number().optional(),
          content: z.string().trim().min(1).max(4000),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        const m = await mensagemDoThread(db, ctx.user, input.patientId, input.messageId);
        if (!m || !podeEditar(m, ctx.user.id)) {
          throw new Error("Essa mensagem não pode mais ser editada.");
        }
        await db
          .update(chatMessages)
          .set({ content: input.content, editedAt: new Date() })
          .where(eq(chatMessages.id, m.id));
        return { success: true } as const;
      }),

    // Apagar para todos a PRÓPRIA mensagem, até 2 dias. Não guarda o original: o
    // texto é limpo e o anexo sai do Storage — é o que "apagar para todos" promete.
    delete: protectedProcedure
      .input(z.object({ messageId: z.number(), patientId: z.number().optional() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new Error("Database not available");
        const m = await mensagemDoThread(db, ctx.user, input.patientId, input.messageId);
        if (!m || !podeApagar(m, ctx.user.id)) {
          throw new Error("Essa mensagem não pode mais ser apagada.");
        }
        await db
          .update(chatMessages)
          .set({ content: null, fileKey: null, fileName: null, fileType: null, fileSize: null, deletedAt: new Date() })
          .where(eq(chatMessages.id, m.id));
        if (m.fileKey && chavePertenceAoUsuario(m.fileKey, ctx.user.openId, "chat")) await removeStorageFile(m.fileKey);
        return { success: true } as const;
      }),

    // Marca como lidas as mensagens recebidas do outro lado neste thread.
    markRead: protectedProcedure
      .input(z.object({ patientId: z.number().optional() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) return { success: false } as const;
        const part = await resolverParticipanteChat(db, ctx.user, input.patientId);
        if (!part) return { success: false } as const;
        const outro = part.role === "therapist" ? "patient" : "therapist";
        await db
          .update(chatMessages)
          .set({ readAt: new Date() })
          .where(
            and(
              eq(chatMessages.therapistId, part.therapistId),
              eq(chatMessages.patientId, part.patientId),
              eq(chatMessages.senderRole, outro),
              isNull(chatMessages.readAt),
            ),
          );
        return { success: true } as const;
      }),

    // Sinaliza que EU estou digitando neste thread (efêmero, em memória).
    setTyping: protectedProcedure
      .input(z.object({ patientId: z.number().optional() }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) return { ok: false } as const;
        const part = await resolverParticipanteChat(db, ctx.user, input.patientId);
        if (!part) return { ok: false } as const;
        const key = `${part.therapistId}:${part.patientId}`;
        const agora = Date.now();
        // Poda entradas mortas (ninguém digitou nos últimos TTL): sem isso o Map
        // acumularia uma entrada por thread que já usou o chat, para sempre.
        chatTypingState.forEach((v, k) => {
          if (agora - Math.max(v.therapist, v.patient) >= CHAT_TYPING_TTL_MS) {
            chatTypingState.delete(k);
          }
        });
        const st = chatTypingState.get(key) ?? { therapist: 0, patient: 0 };
        st[part.role] = agora;
        chatTypingState.set(key, st);
        return { ok: true } as const;
      }),

    // O OUTRO lado está digitando agora? (dentro do TTL). Base do "está digitando".
    typingStatus: protectedProcedure
      .input(z.object({ patientId: z.number().optional() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) return { typing: false };
        const part = await resolverParticipanteChat(db, ctx.user, input.patientId);
        if (!part) return { typing: false };
        const st = chatTypingState.get(`${part.therapistId}:${part.patientId}`);
        if (!st) return { typing: false };
        const outro = part.role === "therapist" ? st.patient : st.therapist;
        return { typing: Date.now() - outro < CHAT_TYPING_TTL_MS };
      }),

    // Total de não-lidas do usuário (badge do menu). Psicóloga: todos os pacientes;
    // com `patientId` (a sala da chamada), só a conversa daquele paciente — o selo
    // do "Mensagens" da chamada somava todos e abria uma conversa sem nada novo
    // (teste de 10/12/2026).
    unreadCount: protectedProcedure
      .input(z.object({ patientId: z.number().int().positive().optional() }).optional())
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) return 0;
        const therapist = await db
          .select({ id: therapists.id })
          .from(therapists)
          .where(eq(therapists.userId, ctx.user.id))
          .limit(1);
        if (therapist.length) {
          const rows = await db
            .select({ n: sql<number>`count(*)` })
            .from(chatMessages)
            .where(
              and(
                eq(chatMessages.therapistId, therapist[0].id),
                eq(chatMessages.senderRole, "patient"),
                isNull(chatMessages.readAt),
                input?.patientId ? eq(chatMessages.patientId, input.patientId) : undefined,
              ),
            );
          return Number(rows[0]?.n ?? 0);
        }
        const paciente = await pacienteDoUsuario(db, { id: ctx.user.id, email: ctx.user.email });
        if (!paciente) return 0;
        const rows = await db
          .select({ n: sql<number>`count(*)` })
          .from(chatMessages)
          .where(
            and(
              eq(chatMessages.therapistId, paciente.therapistId),
              eq(chatMessages.patientId, paciente.id),
              eq(chatMessages.senderRole, "therapist"),
              isNull(chatMessages.readAt),
            ),
          );
        return Number(rows[0]?.n ?? 0);
      }),

    // URL assinada (servidor) para baixar o anexo de uma mensagem do meu thread.
    attachmentUrl: protectedProcedure
      .input(z.object({ messageId: z.number(), patientId: z.number().optional() }))
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) return { url: null as string | null };
        const part = await resolverParticipanteChat(db, ctx.user, input.patientId);
        if (!part) return { url: null };
        const rows = await db
          .select({ fileKey: chatMessages.fileKey, remetenteOpenId: users.openId })
          .from(chatMessages)
          .innerJoin(users, eq(users.id, chatMessages.senderUserId))
          .where(
            and(
              eq(chatMessages.id, input.messageId),
              eq(chatMessages.therapistId, part.therapistId),
              eq(chatMessages.patientId, part.patientId),
            ),
          )
          .limit(1);
        const fileKey = rows[0]?.fileKey;
        if (!fileKey) return { url: null };
        // Segunda barreira (vale para mensagens gravadas antes da checagem no
        // chat.send): só assina arquivo que está na pasta de chat de QUEM enviou.
        if (!chavePertenceAoUsuario(fileKey, rows[0].remetenteOpenId, "chat")) {
          console.warn(`[chat] anexo da mensagem ${input.messageId} fora da pasta do remetente; URL não assinada`);
          return { url: null };
        }
        return { url: await signDocumentUrl(fileKey) };
      }),
  }),
});

export type AppRouter = typeof appRouter;
