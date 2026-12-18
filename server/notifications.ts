import { getDb } from "./db";
import {
  notifications,
  appointments,
  patients,
  therapists,
  users,
  therapistRequests,
  assinaturas,
} from "../drizzle/schema";
import { eq, and, or, lt, gte, gt, isNull, inArray, asc } from "drizzle-orm";
import { sendEmail } from "./mailer";
import { enviarTelegram } from "./telegram";
import { rodarAvisosDoAdmin } from "./avisosDoAdmin";
import { contarPacientesCobrados, planoDaPsicologa } from "./assinaturas";
import { prazoDoAviso, precisaAvisarVencimento, situacaoDaAssinatura } from "../shared/assinatura";
import { DIAS_DE_TESTE_GRATIS, DIAS_PARA_O_PRIMEIRO_PACIENTE, formatarReais, valorDoPlano } from "../shared/precos";
import { googleCalendarUrl } from "../shared/calendario";
import { PRAZO_DO_CONVITE_DIAS } from "../shared/convite";
import { detalhesDoEmail, emailComMarca, esc, primeiroNome } from "./emailLayout";
import { avisoLigado, type TipoDeAviso } from "../shared/avisosPorEmail";
import { formatarHora, instanteEmBrasilia, partesEmBrasilia } from "../shared/datas";
import { hojeEmBrasilia, somarDias } from "../shared/lembretesDoDia";
import { avisaCancelamento } from "../shared/situacaoDaConsulta";

/**
 * Base dos links enviados por e-mail.
 *
 * `RENDER_EXTERNAL_URL` é injetada pelo Render com a URL pública do serviço e
 * acompanha o rename sozinha — por isso a URL não fica chumbada aqui. `APP_URL`
 * vem antes para o dia em que existir domínio próprio, que o Render não conhece.
 */
export function appUrl(): string {
  return (
    process.env.APP_URL ||
    process.env.RENDER_EXTERNAL_URL ||
    "http://localhost:3000"
  );
}

const FUSO = "America/Sao_Paulo";

/**
 * Convite que a psicóloga manda ao paciente "Aguardando cadastro" pelo botão da
 * ficha (14/12/2026). Sem consulta marcada nenhum outro e-mail sai, e ela tinha de
 * avisar por fora. Leva só o nome dela e o pedido para criar a conta: nada clínico.
 */
export function emailDeConviteAoPaciente(p: { nomePaciente: string; nomePsicologa: string; base: string }) {
  const psicologa = p.nomePsicologa.trim();
  return {
    subject: psicologa ? `${psicologa} convidou você para o VozInterior` : "Convite para o VozInterior",
    html: emailComMarca({
      nome: p.nomePaciente,
      titulo: "Crie sua conta no VozInterior",
      corpo: `<p style="margin:0 0 12px">${psicologa ? `<strong>${esc(psicologa)}</strong> cadastrou você no VozInterior` : "Você tem um cadastro no VozInterior"}, onde ficam as suas consultas, as mensagens e a videochamada.</p><p style="margin:0 0 12px">Para ver, crie a sua conta com <strong>este mesmo e-mail</strong>. Ao entrar, aceite o convite no topo da página. O convite vale por ${PRAZO_DO_CONVITE_DIAS} dias.</p>`,
      botao: { texto: "Criar minha conta", url: `${p.base}/login?criar=paciente` },
      base: p.base,
    }),
  };
}

/** "quinta-feira, 24 de julho de 2026 às 15:00" — sempre no horário de Brasília. */
function formatarQuando(d: Date | null): string | null {
  if (!d) return null;
  const data = new Intl.DateTimeFormat("pt-BR", {
    timeZone: FUSO,
    weekday: "long",
    day: "2-digit",
    month: "long",
    year: "numeric",
  }).format(d);
  const hora = new Intl.DateTimeFormat("pt-BR", {
    timeZone: FUSO,
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
  // O fuso vai ESCRITO: o servidor não sabe onde o paciente está, e "às 15:00" sem
  // contexto é lido como horário local — quem está em Manaus entraria uma hora
  // atrasado.
  return `${data} às ${hora} (horário de Brasília)`;
}

/** "sex., 24/07 às 15:00" — uma linha por data na lista da consulta semanal. */
function dataCurtaComDia(d: Date): string {
  const dia = new Intl.DateTimeFormat("pt-BR", { timeZone: FUSO, weekday: "short" }).format(d);
  return `${dia} ${quandoCurto(d)}`;
}

/** "24/07 às 15:00" — versão curta, que cabe no assunto do e-mail. */
function quandoCurto(d: Date | null): string | null {
  if (!d) return null;
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: FUSO,
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  })
    .format(d)
    .replace(", ", " às ");
}

/** Para quem vai o aviso: ADMIN_EMAIL, ou o e-mail do usuário com papel `admin`. */
async function emailDoAdmin(): Promise<string> {
  const configurado = process.env.ADMIN_EMAIL || "";
  if (configurado) return configurado;

  const db = await getDb();
  if (!db) return "";

  const admin = await db
    .select({ email: users.email })
    .from(users)
    .where(eq(users.role, "admin"))
    .limit(1);

  return admin[0]?.email ?? "";
}

type SolicitacaoParaAvisar = {
  id: number;
  fullName: string;
  crp: string;
  email: string | null;
  /** Último aviso enviado; preenchido quer dizer que este é um lembrete. */
  notifiedAt: Date | null;
};

/** Enquanto a solicitação estiver pendente, o admin é avisado de novo neste intervalo. */
export const HORAS_ENTRE_AVISOS_DE_SOLICITACAO = 6;

/** Guarda o motivo da falha na própria solicitação, para ficar visível na tela. */
async function registrarErro(id: number, motivo: string): Promise<void> {
  const db = await getDb();
  if (!db) return;
  await db
    .update(therapistRequests)
    .set({ notifyError: motivo.slice(0, 500) })
    .where(eq(therapistRequests.id, id));
}

/** Manda o e-mail de uma solicitação. Devolve false se não deu para enviar. */
async function avisarAdminPorEmail(req: SolicitacaoParaAvisar): Promise<boolean> {
  const to = await emailDoAdmin();
  if (!to) {
    const motivo = "sem ADMIN_EMAIL nem usuário admin cadastrado";
    console.warn(`[TherapistRequest] ${motivo} — e-mail não enviado.`);
    await registrarErro(req.id, motivo);
    return false;
  }

  const base = appUrl();
  const html = `
    <p><strong>Nova solicitação de acesso como psicóloga.</strong></p>
    <ul>
      <li><strong>Nome:</strong> ${esc(req.fullName)}</li>
      <li><strong>CRP:</strong> ${esc(req.crp)}</li>
      <li><strong>E-mail:</strong> ${esc(req.email ?? "—")}</li>
    </ul>
    <p>Confira o CRP no Cadastro Nacional de Psicólogos:
      <a href="https://cadastro.cfp.org.br">cadastro.cfp.org.br</a>
    </p>
    <p>
      Depois, aprove ou recuse em
      <a href="${base}/solicitacoes">${base}/solicitacoes</a>.
    </p>
  `;

  let entregue: boolean;
  try {
    entregue = await sendEmail(
      to,
      `[VozInterior] ${req.notifiedAt ? "Lembrete: " : ""}Solicitação de acesso — ${req.fullName} (CRP ${req.crp})`,
      html,
    );
  } catch (error) {
    // O motivo real (401 da Brevo, remetente não verificado, cota) vive aqui.
    // Sem gravar, ele morreria no log do Render e o aviso pareceria só "não saiu".
    const motivo = error instanceof Error ? error.message : String(error);
    console.warn(`[TherapistRequest] falha ao enviar aviso #${req.id}:`, motivo);
    await registrarErro(req.id, motivo);
    return false;
  }

  if (!entregue) {
    await registrarErro(req.id, "e-mail não configurado (dry-run)");
    return false;
  }
  return true;
}

/** Aviso no celular. Sem nome nem CRP: o texto passa por um serviço de fora. */
async function avisarAdminNoCelular(req: SolicitacaoParaAvisar): Promise<boolean> {
  const inicio = req.notifiedAt
    ? "Ainda tem solicitação de CRP esperando no VozInterior."
    : "Nova solicitação de CRP no VozInterior.";
  try {
    return await enviarTelegram(`${inicio} Confira e aprove: ${appUrl()}/solicitacoes`);
  } catch (error) {
    console.warn(`[TherapistRequest] falha no Telegram #${req.id}:`, error instanceof Error ? error.message : error);
    return false;
  }
}

/**
 * Avisa o admin por e-mail e no celular e marca `notifiedAt` (o último aviso).
 * Um canal não depende do outro: chegou por qualquer um, conta como avisado e o
 * próximo vai no intervalo de lembrete. Devolve false se nenhum dos dois saiu:
 * aí `notifiedAt` não muda e o próximo ciclo do agendador tenta de novo.
 */
async function avisarAdmin(req: SolicitacaoParaAvisar): Promise<boolean> {
  const [porEmail, noCelular] = await Promise.all([avisarAdminPorEmail(req), avisarAdminNoCelular(req)]);
  if (!porEmail && !noCelular) return false;

  const db = await getDb();
  if (db) {
    await db
      .update(therapistRequests)
      .set(porEmail ? { notifiedAt: new Date(), notifyError: null } : { notifiedAt: new Date() })
      .where(eq(therapistRequests.id, req.id));
  }
  return true;
}

/**
 * Avisa o admin de uma solicitação recém-criada (caminho rápido).
 *
 * Falhar aqui não perde o aviso: sem `notifiedAt`, o agendador reenvia. Foi o
 * que faltou quando a solicitação da Beatriz caiu junto com um deploy — o
 * e-mail era disparado e esquecido, e ninguém ficava sabendo que falhou.
 */
export async function notifyAdminOfTherapistRequest(requestId: number): Promise<void> {
  const db = await getDb();
  if (!db) return;

  const rows = await db
    .select({
      id: therapistRequests.id,
      fullName: therapistRequests.fullName,
      crp: therapistRequests.crp,
      email: therapistRequests.email,
      notifiedAt: therapistRequests.notifiedAt,
    })
    .from(therapistRequests)
    .where(eq(therapistRequests.id, requestId))
    .limit(1);

  if (!rows.length) return;
  await avisarAdmin(rows[0]);
}

/**
 * Rede de segurança: reenvia o aviso das solicitações pendentes que ainda não
 * foram notificadas e lembra das que seguem sem resposta há
 * HORAS_ENTRE_AVISOS_DE_SOLICITACAO horas. Roda no ciclo do agendador, a cada 15 min.
 */
export async function notifyPendingTherapistRequests(): Promise<{
  sent: number;
  failed: number;
}> {
  const db = await getDb();
  if (!db) return { sent: 0, failed: 0 };

  const avisadaAntesDe = new Date(Date.now() - HORAS_ENTRE_AVISOS_DE_SOLICITACAO * 60 * 60 * 1000);
  const pendentes = await db
    .select({
      id: therapistRequests.id,
      fullName: therapistRequests.fullName,
      crp: therapistRequests.crp,
      email: therapistRequests.email,
      notifiedAt: therapistRequests.notifiedAt,
    })
    .from(therapistRequests)
    .where(
      and(
        eq(therapistRequests.status, "pending"),
        or(isNull(therapistRequests.notifiedAt), lt(therapistRequests.notifiedAt, avisadaAntesDe)),
      ),
    )
    .limit(20);

  let sent = 0;
  let failed = 0;

  for (const req of pendentes) {
    try {
      (await avisarAdmin(req)) ? sent++ : failed++;
    } catch (error) {
      failed++;
      console.warn(`[TherapistRequest] falha ao reenviar aviso #${req.id}:`, error);
    }
  }

  return { sent, failed };
}

/**
 * O e-mail do resultado da análise do CRP. O teste só é citado para quem ganhou:
 * CRP ou celular já usados em outra conta não têm teste, e o acesso depende do Pix.
 */
export function emailDoResultadoDaSolicitacao(
  req: { fullName: string; approved: boolean; ganhouTeste?: boolean },
  base: string,
): { assunto: string; html: string } {
  if (!req.approved) {
    return {
      assunto: "Sobre sua solicitação de acesso — VozInterior",
      html: emailComMarca({
        nome: req.fullName,
        titulo: "Sua solicitação não foi aprovada",
        corpo: `<p style="margin:0 0 12px">Não conseguimos aprovar seu acesso profissional. Sua conta continua ativa como paciente.</p>`,
        observacao: "Se acredita que houve um engano, responda este e-mail.",
        base,
      }),
    };
  }

  const teste = req.ganhouTeste
    ? `<p style="margin:0 0 12px">Seus ${DIAS_DE_TESTE_GRATIS} dias de teste grátis só começam a contar quando você cadastrar o primeiro paciente.</p>${detalhesDoEmail([
        ["Teste grátis", `${DIAS_DE_TESTE_GRATIS} dias, a partir do primeiro paciente`],
        ["Prazo", `${DIAS_PARA_O_PRIMEIRO_PACIENTE} dias para cadastrar o primeiro paciente; depois disso, o acesso pausa`],
      ])}`
    : `<p style="margin:0 0 12px">Esse CRP ou celular já usou o teste grátis em outra conta. Para começar a atender, faça o Pix na aba Assinatura.</p>`;

  return {
    assunto: "Seu cadastro foi aprovado — VozInterior",
    html: emailComMarca({
      nome: req.fullName,
      titulo: "Seu cadastro foi aprovado",
      corpo: `<p style="margin:0 0 12px">Conferimos seu CRP e sua área clínica já está liberada.</p>${teste}`,
      botao: { texto: "Entrar no VozInterior", url: `${base}/login` },
      observacao: "Se você já estava com o site aberto, saia e entre de novo para o acesso valer.",
      base,
    }),
  };
}

/** Avisa quem pediu acesso profissional do resultado da análise. */
export async function notifyTherapistRequestReviewed(req: {
  email: string;
  fullName: string;
  approved: boolean;
  ganhouTeste?: boolean;
}): Promise<void> {
  if (!req.email) return;
  const { assunto, html } = emailDoResultadoDaSolicitacao(req, appUrl());
  await sendEmail(req.email, assunto, html);
}

type NotificationRow = typeof notifications.$inferSelect;

/** A notificação junto com os dados da consulta que ela cita. */
type NotificacaoComContexto = {
  n: NotificationRow;
  scheduledAt: Date | null;
  duration: number | null;
  patientFirstName: string | null;
  patientLastName: string | null;
  therapistName: string | null;
  /**
   * Conta do paciente no app. `null` = ficha "Aguardando cadastro" (ele ainda não criou
   * a conta): o e-mail dele vira também o convite para criar. `undefined` = não sabido.
   */
  patientUserId?: number | null;
  /**
   * Consulta nova SEMANAL: todas as datas criadas junto com esta (inclusive ela).
   * Vira UM e-mail com a lista, em vez de um e-mail por semana.
   */
  serie?: Date[];
};

/**
 * Monta assunto + corpo do e-mail.
 *
 * Antes dizia só "Uma consulta foi cancelada", e ninguém sabia QUAL. Agora leva
 * o nome da outra pessoa e a data/hora — inclusive no assunto, que é o que
 * aparece na lista da caixa de entrada, muitas vezes a única coisa que se lê.
 *
 * Cada lado quer um nome diferente: a psicóloga precisa saber de qual paciente
 * se trata; o paciente, com qual psicóloga é a consulta.
 */
export function composeEmail(row: NotificacaoComContexto): { subject: string; html: string } {
  const { n } = row;
  const paraPsicologa = n.recipientType === "therapist";
  const base = appUrl();

  const paciente = [row.patientFirstName, row.patientLastName]
    .filter(Boolean)
    .join(" ")
    .trim();
  const psicologa = (row.therapistName ?? "").trim();
  const quando = formatarQuando(row.scheduledAt);
  const curto = quandoCurto(row.scheduledAt);

  const aOutraPessoa = paraPsicologa ? paciente : psicologa;
  const rotulo = paraPsicologa ? "Paciente" : "Psicóloga";
  const link = paraPsicologa ? `${base}/appointments` : `${base}/consultas`;
  // Quem RECEBE, para a saudação ("Olá, Ana!").
  const destinatario = paraPsicologa ? psicologa : row.patientFirstName;
  // Mais de uma data = consulta semanal criada de uma vez.
  const serie = (row.serie ?? []).length > 1 ? row.serie! : null;

  // Bloco de detalhes, igual em todos os avisos: é exatamente o que faltava.
  // Cada linha só aparece se o dado existir (notificação sem consulta ligada,
  // cadastro sem nome) — melhor omitir do que mostrar "undefined".
  const detalhes = detalhesDoEmail([
    [rotulo, aOutraPessoa ? esc(aOutraPessoa) : null],
    // Na série, data curta ("sex., 16/10 às 15:00") e o fuso UMA vez, no rótulo:
    // repetido em cada linha, a lista de 12 semanas virava um paredão.
    serie
      ? ["Datas (horário de Brasília)", serie.map((d) => dataCurtaComDia(d)).join("<br>")]
      : ["Quando", quando],
    ["Duração", row.duration ? `${row.duration} minutos` : null],
  ]);

  // "Adicionar ao Google Agenda": um clique põe a consulta no calendário da
  // pessoa, que passa a lembrá-la sozinho. NÃO entra no aviso de cancelamento —
  // mandar agendar o que acabou de ser cancelado seria o oposto do esperado. Nem
  // na série: o link põe UMA data só, e daria a impressão de que é só aquela.
  const agenda =
    row.scheduledAt && n.notificationType !== "appointment_cancelled" && !serie
      ? `<p style="margin:14px 0 0;font-size:14px"><a href="${googleCalendarUrl({
          titulo: aOutraPessoa ? `Consulta com ${aOutraPessoa}` : "Consulta — VozInterior",
          inicio: row.scheduledAt,
          duracaoMin: row.duration ?? 60,
          descricao: "Consulta pelo VozInterior.",
          url: link,
          uid: `apt${n.appointmentId ?? ""}@vozinterior`,
        })}" style="color:#215756;font-weight:600">+ Adicionar ao Google Agenda</a></p>`
      : "";

  // Sem prefixo "[VozInterior]" de propósito: o remetente já se identifica, e o
  // prefixo empurraria nome e horário para fora da tela no celular.
  const sufixo = [aOutraPessoa, curto].filter(Boolean).join(" — ");
  const assunto = (titulo: string) => (sufixo ? `${titulo}: ${sufixo}` : titulo);
  const p = (texto: string) => `<p style="margin:0 0 12px">${texto}</p>`;
  // Paciente que ainda não criou a conta (2026-11-23, pedido do Guilherme): o e-mail
  // da consulta agendada e o lembrete viram também o convite para criar a conta.
  // No cancelamento não: não há consulta para ver, e "crie sua conta" ali confunde.
  const semConta = !paraPsicologa && row.patientUserId === null && n.notificationType !== "appointment_cancelled";
  const convite = semConta
    ? p(
        "<strong>Você ainda não tem conta no VozInterior.</strong> Para ver a consulta, confirmar presença e entrar na videochamada, crie a sua conta com <strong>este mesmo e-mail</strong>. Leva um minuto, e a consulta aparece em “Minhas Consultas”.",
      )
    : "";
  const montar = (titulo: string, corpo: string, botao: string, observacao?: string) =>
    emailComMarca({
      nome: destinatario,
      titulo,
      corpo: `${corpo}${convite}${detalhes}${agenda}`,
      botao: semConta ? { texto: "Criar minha conta", url: `${base}/login?criar=paciente` } : { texto: botao, url: link },
      observacao,
      base,
    });
  // Não há trava de "15 minutos antes": a sala abre a qualquer hora (fecha para o
  // paciente 2 h depois do fim, server/roomAccess.ts). A frase antiga prometia isso.
  const entrarNaSala = "No horário, entre por “Minhas Consultas” → “Entrar na sala”.";

  switch (n.notificationType) {
    case "appointment_reminder":
      return {
        subject: assunto("Lembrete de consulta"),
        html: montar(
          "Lembrete da sua consulta",
          p("Passando para lembrar da sua consulta."),
          paraPsicologa ? "Ver agendamentos" : "Ver minhas consultas",
          paraPsicologa ? undefined : entrarNaSala,
        ),
      };
    case "appointment_confirmation":
      return {
        subject: assunto("Presença confirmada"),
        html: montar("Presença confirmada", p("O paciente <strong>confirmou presença</strong> na consulta."), "Ver agendamentos"),
      };
    case "appointment_cancelled":
      return {
        subject: assunto("Consulta cancelada"),
        html: montar(
          "Consulta cancelada",
          p("A consulta abaixo foi <strong>cancelada</strong>."),
          paraPsicologa ? "Ver agendamentos" : "Ver minhas consultas",
          paraPsicologa ? "Se foi engano, é só agendar de novo pelo sistema." : "Se quiser remarcar, fale com a sua psicóloga pelas Mensagens.",
        ),
      };
    case "appointment_rescheduled":
      return {
        subject: assunto("Consulta remarcada"),
        html: montar(
          "Sua consulta mudou de horário",
          p(`${psicologa ? esc(psicologa) : "Sua psicóloga"} <strong>remarcou</strong> a consulta. O horário novo está abaixo; confirme sua presença de novo no sistema.`),
          paraPsicologa ? "Ver agendamentos" : "Confirmar presença",
          paraPsicologa ? undefined : entrarNaSala,
        ),
      };
    case "new_appointment": {
      if (paraPsicologa) {
        return {
          subject: assunto(serie ? `${serie.length} consultas agendadas` : "Consulta agendada"),
          html: montar(
            serie ? `${serie.length} consultas agendadas` : "Consulta agendada",
            p(serie ? "As consultas semanais abaixo estão na sua agenda." : "A consulta abaixo está na sua agenda."),
            "Ver agendamentos",
          ),
        };
      }
      return {
        subject: serie
          ? `${serie.length} consultas agendadas${psicologa ? ` com ${psicologa}` : ""}`
          : assunto("Consulta agendada"),
        html: montar(
          serie ? "Suas consultas foram agendadas" : "Sua consulta foi agendada",
          p(
            serie
              ? `${psicologa ? esc(psicologa) : "Sua psicóloga"} agendou ${serie.length} consultas semanais com você. Confirme sua presença no sistema.`
              : `${psicologa ? esc(psicologa) : "Sua psicóloga"} agendou uma consulta com você. Confirme sua presença no sistema.`,
          ),
          "Confirmar presença",
          entrarNaSala,
        ),
      };
    }
    default:
      return {
        subject: assunto("Notificação"),
        html: montar("Aviso sobre uma consulta", p("Você tem uma notificação sobre uma consulta."), "Abrir o VozInterior"),
      };
  }
}

/**
 * Processa a fila de notificações pendentes: envia o e-mail e marca o status.
 * Se o SMTP não estiver configurado (dry-run), deixa como pendente.
 */
export async function processPendingNotifications(
  limit = 50,
): Promise<{ sent: number; failed: number; skipped: number }> {
  const db = await getDb();
  if (!db) return { sent: 0, failed: 0, skipped: 0 };

  // Traz a consulta (e os nomes dos dois lados) junto da notificação: sem isso o
  // e-mail não teria como dizer de qual consulta está falando. leftJoin porque
  // uma notificação pode não estar ligada a nenhuma consulta.
  const pending = await db
    .select({
      n: notifications,
      scheduledAt: appointments.scheduledAt,
      duration: appointments.duration,
      patientFirstName: patients.firstName,
      patientLastName: patients.lastName,
      patientUserId: patients.userId,
      therapistName: users.name,
      patientId: appointments.patientId,
      appointmentCreatedAt: appointments.createdAt,
    })
    .from(notifications)
    .leftJoin(appointments, eq(appointments.id, notifications.appointmentId))
    .leftJoin(patients, eq(patients.id, appointments.patientId))
    .leftJoin(therapists, eq(therapists.id, appointments.therapistId))
    .leftJoin(users, eq(users.id, therapists.userId))
    .where(eq(notifications.status, "pending"))
    .limit(limit);

  let sent = 0;
  let failed = 0;
  let skipped = 0;

  for (const row of pending) {
    const n = row.n;
    // Consulta nova: as datas criadas JUNTO com esta (a semanal) vão no mesmo e-mail.
    const serie =
      n.notificationType === "new_appointment" && row.patientId && row.appointmentCreatedAt
        ? (await consultasDoMesmoLote(db, row.patientId, row.appointmentCreatedAt)).map((c) => c.scheduledAt)
        : undefined;
    const { subject, html } = composeEmail({ ...row, serie });
    try {
      const delivered = await sendEmail(n.recipientEmail, subject, html);
      if (delivered) {
        await db
          .update(notifications)
          .set({ status: "sent", sentAt: new Date() })
          .where(eq(notifications.id, n.id));
        sent++;
      } else {
        // SMTP não configurado → mantém pendente para reenviar quando configurar.
        skipped++;
      }
    } catch (error) {
      await db
        .update(notifications)
        .set({ status: "failed", errorMessage: String(error) })
        .where(eq(notifications.id, n.id));
      failed++;
    }
  }

  return { sent, failed, skipped };
}

/**
 * Enviar lembretes automáticos para pacientes
 * Deve ser executado periodicamente (ex: a cada hora)
 */
export async function sendAppointmentReminders() {
  const db = await getDb();
  if (!db) {
    console.warn("[Notifications] Database not available");
    return;
  }

  try {
    // Lembrete da véspera: qualquer consulta agendada que aconteça nas próximas
    // ~26h e que ainda não tenha lembrete. Duas escolhas de propósito:
    //  - Limite superior de 26h (e não 24h) cobre a folga do ciclo de 15 min:
    //    uma consulta a 24h05 não escapa entre um tick e o seguinte.
    //  - Limite inferior é `now`, não `now+24h`. Antes a janela começava em +24h,
    //    então quem marcava em cima da hora (menos de um dia) NUNCA recebia
    //    lembrete — caía abaixo do piso e sumia. Começando em `now`, esse caso é
    //    coberto (o lembrete sai logo). O dedup mais abaixo garante um só e-mail.
    const now = new Date();
    const janelaLembrete = new Date(now.getTime() + 26 * 60 * 60 * 1000);

    const upcomingAppointments = await db
      .select({
        appointment: appointments,
        patient: patients,
        therapist: therapists,
        therapistEmail: users.email,
      })
      .from(appointments)
      .innerJoin(patients, eq(appointments.patientId, patients.id))
      .innerJoin(therapists, eq(appointments.therapistId, therapists.id))
      .innerJoin(users, eq(users.id, therapists.userId))
      .where(
        and(
          // Quem recusou o convite ou encerrou o vínculo não recebe mais avisos dela.
          isNull(patients.vinculoRecusadoEm),
          eq(appointments.status, "scheduled"),
          gte(appointments.scheduledAt, now),
          lt(appointments.scheduledAt, janelaLembrete)
        )
      );

    const preferencias = new Map<number, unknown>();
    for (const record of upcomingAppointments) {
      // Só o PACIENTE recebe o lembrete por consulta (2026-11-24, cota da Brevo): a
      // psicóloga recebe um resumo por dia (enviarResumoDeAmanha), não um e-mail por
      // consulta — ela já vê a agenda no sistema.
      const destinatarios: Array<{ tipo: "patient" | "therapist"; email: string | null; userId: number | null }> = [
        { tipo: "patient", email: record.patient.email, userId: record.patient.userId },
      ];

      for (const { tipo, email, userId } of destinatarios) {
        if (!email) continue;
        if (!(await querAviso(db, userId, "lembrete", preferencias))) continue;
        const jaExiste = await db
          .select()
          .from(notifications)
          .where(
            and(
              eq(notifications.appointmentId, record.appointment.id),
              eq(notifications.notificationType, "appointment_reminder"),
              eq(notifications.recipientType, tipo),
              // Remarcada: o lembrete do horário antigo não vale para o novo (item 4).
              record.appointment.remarcadaEm ? gte(notifications.createdAt, record.appointment.remarcadaEm) : undefined,
            )
          )
          .limit(1);

        if (jaExiste.length === 0) {
          await db.insert(notifications).values({
            appointmentId: record.appointment.id,
            recipientType: tipo,
            recipientEmail: email,
            notificationType: "appointment_reminder",
            status: "pending",
          });
          // Sem o e-mail no log: o log do Render guarda tudo, e endereco de
          // paciente ali e dado pessoal sem necessidade (LGPD, minimizacao).
          console.log(`[Notifications] lembrete enfileirado (${tipo}, consulta ${record.appointment.id})`);
        }
      }
    }
  } catch (error) {
    console.error("[Notifications] Error sending reminders:", error);
  }
}

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

/**
 * A pessoa quer este aviso? (Configurações → Avisos por e-mail.) Quem não tem conta
 * (paciente só convidado) recebe tudo. A preferência é lida uma vez por ciclo.
 */
async function querAviso(db: Db, userId: number | null | undefined, tipo: TipoDeAviso, cache: Map<number, unknown>): Promise<boolean> {
  if (!userId) return true;
  if (!cache.has(userId)) {
    const [linha] = await db.select({ avisos: users.avisosPorEmail }).from(users).where(eq(users.id, userId)).limit(1);
    cache.set(userId, linha?.avisos ?? null);
  }
  return avisoLigado(cache.get(userId), tipo);
}

/** A partir desta hora (Brasília) sai o resumo de amanhã para a psicóloga. */
export const HORA_DO_RESUMO_DE_AMANHA = "18:00";

export type ConsultaDoResumo = { scheduledAt: Date; duration: number | null; paciente: string };

/** E-mail "Sua agenda de amanhã" da psicóloga: uma linha por consulta. */
export function emailDoResumoDeAmanha(
  psicologa: string | null,
  consultas: ConsultaDoResumo[],
  base: string = appUrl(),
): { subject: string; html: string } {
  const n = consultas.length;
  const quantas = n === 1 ? "1 consulta" : `${n} consultas`;
  const linhas = consultas
    .map((c) => `<li style="margin:0 0 6px"><strong>${formatarHora(c.scheduledAt)}</strong> — ${esc(c.paciente || "Paciente")}${c.duration ? ` (${c.duration} min)` : ""}</li>`)
    .join("");
  return {
    subject: `Amanhã: ${quantas}`,
    html: emailComMarca({
      nome: psicologa,
      titulo: `Sua agenda de amanhã: ${quantas}`,
      corpo: `<ul style="margin:0 0 12px;padding-left:20px">${linhas}</ul><p style="margin:0 0 12px;font-size:14px">Horários de Brasília. Para mandar o lembrete aos pacientes pelo WhatsApp, use “Lembretes de amanhã” na Agenda.</p>`,
      botao: { texto: "Ver agendamentos", url: `${base}/appointments` },
      base,
    }),
  };
}

/**
 * Resumo diário da psicóloga (2026-11-24, cota da Brevo): no lugar de um lembrete por
 * consulta, UM e-mail por dia com as consultas de amanhã, a partir das 18h de Brasília.
 *
 * Marca de "já enviado" sem tabela nova: a linha de lembrete (therapist) da PRIMEIRA
 * consulta de amanhã, gravada como enviada. Se depois ela marcar uma consulta mais cedo,
 * a primeira muda e sai um resumo atualizado — o que é útil, e raro.
 */
export async function enviarResumoDeAmanha(agora: Date = new Date()): Promise<number> {
  if (partesEmBrasilia(agora).hora < HORA_DO_RESUMO_DE_AMANHA) return 0;
  const db = await getDb();
  if (!db) return 0;
  const amanha = somarDias(hojeEmBrasilia(agora), 1);
  const inicio = instanteEmBrasilia(amanha, "00:00");
  const fim = instanteEmBrasilia(somarDias(amanha, 1), "00:00");
  let enviados = 0;
  try {
    const linhas = await db
      .select({
        id: appointments.id,
        therapistId: appointments.therapistId,
        scheduledAt: appointments.scheduledAt,
        duration: appointments.duration,
        firstName: patients.firstName,
        lastName: patients.lastName,
        email: users.email,
        nome: users.name,
        userId: users.id,
      })
      .from(appointments)
      .innerJoin(patients, eq(appointments.patientId, patients.id))
      .innerJoin(therapists, eq(appointments.therapistId, therapists.id))
      .innerJoin(users, eq(users.id, therapists.userId))
      .where(and(eq(appointments.status, "scheduled"), gte(appointments.scheduledAt, inicio), lt(appointments.scheduledAt, fim)))
      .orderBy(asc(appointments.scheduledAt));

    const porPsicologa = new Map<number, typeof linhas>();
    for (const l of linhas) porPsicologa.set(l.therapistId, [...(porPsicologa.get(l.therapistId) ?? []), l]);

    const preferencias = new Map<number, unknown>();
    for (const consultas of Array.from(porPsicologa.values())) {
      const primeira = consultas[0];
      if (!primeira.email) continue;
      if (!(await querAviso(db, primeira.userId, "lembrete", preferencias))) continue;
      const [ja] = await db
        .select({ id: notifications.id })
        .from(notifications)
        .where(
          and(
            eq(notifications.appointmentId, primeira.id),
            eq(notifications.notificationType, "appointment_reminder"),
            eq(notifications.recipientType, "therapist"),
          ),
        )
        .limit(1);
      if (ja) continue;
      const { subject, html } = emailDoResumoDeAmanha(
        primeira.nome,
        consultas.map((c) => ({ scheduledAt: c.scheduledAt, duration: c.duration, paciente: [c.firstName, c.lastName].filter(Boolean).join(" ") })),
      );
      const ok = await sendEmail(primeira.email, subject, html).catch(() => false);
      // Sem e-mail configurado (ou falha): não grava a marca, tenta no próximo ciclo.
      if (!ok) continue;
      await db.insert(notifications).values({
        appointmentId: primeira.id,
        recipientType: "therapist",
        recipientEmail: primeira.email,
        notificationType: "appointment_reminder",
        status: "sent",
        sentAt: new Date(),
      });
      enviados++;
    }
  } catch (error) {
    console.error("[Notifications] erro no resumo de amanhã:", error);
  }
  return enviados;
}

/**
 * As consultas criadas NO MESMO lote (a "repetir por N semanas" insere todas de
 * uma vez, com o mesmo createdAt), ainda agendadas, em ordem de data. A folga de
 * 1s é porque o Drizzle lê o createdAt sem os microssegundos do Postgres.
 */
async function consultasDoMesmoLote(db: Db, patientId: number, criadoEm: Date) {
  return db
    .select({ id: appointments.id, scheduledAt: appointments.scheduledAt })
    .from(appointments)
    .where(
      and(
        eq(appointments.patientId, patientId),
        eq(appointments.status, "scheduled"),
        gte(appointments.createdAt, new Date(criadoEm.getTime() - 1000)),
        lt(appointments.createdAt, new Date(criadoEm.getTime() + 1000)),
      ),
    )
    .orderBy(asc(appointments.scheduledAt));
}

/**
 * Aviso de CONSULTA NOVA — agora também para o PACIENTE.
 *
 * Antes só a psicóloga recebia (e era ela mesma quem tinha acabado de agendar),
 * enquanto o paciente não ficava sabendo de nada até o lembrete da véspera. E a
 * consulta semanal gerava um e-mail POR SEMANA: até 12 de uma vez. Agora sai um
 * aviso por LOTE (para cada lado), com todas as datas.
 *
 * Só consultas futuras: registrar uma consulta que já passou não é "agendar".
 */
export async function sendTherapistAlerts() {
  const db = await getDb();
  if (!db) {
    console.warn("[Notifications] Database not available");
    return;
  }

  try {
    const agora = new Date();
    const oneDayAgo = new Date(agora.getTime() - 24 * 60 * 60 * 1000);

    const recentes = await db
      .select({
        appointment: appointments,
        patientEmail: patients.email,
        patientUserId: patients.userId,
        therapistEmail: users.email,
        therapistUserId: therapists.userId,
      })
      .from(appointments)
      .innerJoin(patients, eq(appointments.patientId, patients.id))
      .innerJoin(therapists, eq(appointments.therapistId, therapists.id))
      .innerJoin(users, eq(therapists.userId, users.id))
      .where(
        and(
          // Quem recusou o convite ou encerrou o vínculo não recebe mais avisos dela.
          isNull(patients.vinculoRecusadoEm),
          gte(appointments.createdAt, oneDayAgo),
          eq(appointments.status, "scheduled"),
          gt(appointments.scheduledAt, agora),
        ),
      );

    const preferencias = new Map<number, unknown>();
    // Um lote = mesmo paciente + mesmo instante de criação. O aviso fica preso à
    // PRIMEIRA data do lote; o e-mail lista as demais.
    const lotes = new Map<string, typeof recentes>();
    for (const r of recentes) {
      const chave = `${r.appointment.patientId}:${Math.floor(r.appointment.createdAt.getTime() / 1000)}`;
      lotes.set(chave, [...(lotes.get(chave) ?? []), r]);
    }

    for (const lote of Array.from(lotes.values())) {
      lote.sort((a, b) => a.appointment.scheduledAt.getTime() - b.appointment.scheduledAt.getTime());
      const primeira = lote[0];
      const ids = lote.map((r) => r.appointment.id);
      // Só o PACIENTE (2026-11-24, cota da Brevo): quem marca é sempre a psicóloga (ou a
      // Luma por ela); avisá-la do que ela mesma acabou de fazer gastava e-mail à toa. O
      // aceite de convite da Rede já tem o e-mail próprio "Seu convite foi aceito".
      const destinatarios: Array<{ tipo: "patient" | "therapist"; email: string | null; userId: number | null }> = [
        { tipo: "patient", email: primeira.patientEmail, userId: primeira.patientUserId },
      ];
      for (const { tipo, email, userId } of destinatarios) {
        if (!email) continue;
        if (!(await querAviso(db, userId, "consultaNova", preferencias))) continue;
        // Dedup pelo LOTE inteiro: se a primeira for cancelada antes do envio, a
        // "primeira" muda — e não pode sair um segundo aviso do mesmo lote.
        const jaExiste = await db
          .select({ id: notifications.id })
          .from(notifications)
          .where(
            and(
              inArray(notifications.appointmentId, ids),
              eq(notifications.notificationType, "new_appointment"),
              eq(notifications.recipientType, tipo),
            ),
          )
          .limit(1);
        if (jaExiste.length) continue;
        await db.insert(notifications).values({
          appointmentId: primeira.appointment.id,
          recipientType: tipo,
          recipientEmail: email,
          notificationType: "new_appointment",
          status: "pending",
        });
      }
    }
  } catch (error) {
    console.error("[Notifications] Error sending new-appointment alerts:", error);
  }
}

/**
 * Roda o ciclo de notificações AGORA (ex.: logo depois de agendar), sem esperar
 * os 15 min do agendador — e sem rodar dois ciclos ao mesmo tempo: as checagens
 * "já existe aviso?" não são atômicas, e dois ciclos juntos mandariam o MESMO
 * e-mail duas vezes. Se pedirem durante um ciclo, roda mais um no fim.
 */
let cicloEmCurso: Promise<void> | null = null;
let rodarDeNovo = false;
/**
 * E-mail "seu plano vence em X dias" para a psicóloga, até 3 dias antes do fim
 * do teste ou do Pix (decisão de 2026-10-26). Uma vez por vencimento: grava a
 * data avisada em `avisoEnviadoPara`; se o envio falhar, tenta no próximo ciclo.
 * Admin não paga, não recebe.
 */
export async function avisarVencimentosDePlano(agora: Date = new Date()): Promise<number> {
  const db = await getDb();
  if (!db) return 0;
  const linhas = await db
    .select({
      id: assinaturas.id,
      therapistId: assinaturas.therapistId,
      testeAte: assinaturas.testeAte,
      pagoAte: assinaturas.pagoAte,
      testeAguardando: assinaturas.testeAguardando,
      createdAt: assinaturas.createdAt,
      fundador: assinaturas.fundador,
      ciclo: assinaturas.ciclo,
      plano: assinaturas.plano,
      valorCombinado: assinaturas.valorCombinado,
      avisoEnviadoPara: assinaturas.avisoEnviadoPara,
      nome: users.name,
      email: users.email,
      role: users.role,
    })
    .from(assinaturas)
    .innerJoin(therapists, eq(therapists.id, assinaturas.therapistId))
    .innerJoin(users, eq(users.id, therapists.userId));

  let enviados = 0;
  for (const l of linhas) {
    if (l.role === "admin" || !l.email || !l.therapistId) continue;
    const s = situacaoDaAssinatura(l, agora);
    const prazo = prazoDoAviso(s);
    if (!precisaAvisarVencimento(s, l.avisoEnviadoPara, agora) || !prazo) continue;

    const faltam = Math.max(0, Math.floor((prazo.getTime() - agora.getTime()) / (24 * 60 * 60 * 1000)));
    const quando = faltam === 0 ? "hoje" : `em ${faltam} dia${faltam === 1 ? "" : "s"}`;
    const data = new Intl.DateTimeFormat("pt-BR", { timeZone: FUSO, day: "2-digit", month: "long" }).format(prazo);
    const base = appUrl();
    let assunto: string;
    let html: string;
    if (!s.ate) {
      // Teste aguardando o primeiro paciente: passado o prazo, ele não começa mais.
      assunto = `Cadastre seu primeiro paciente até ${data} — VozInterior`;
      html = emailComMarca({
        nome: l.nome,
        titulo: `Cadastre seu primeiro paciente até ${data}`,
        corpo: `<p>Seus ${DIAS_DE_TESTE_GRATIS} dias grátis no VozInterior começam quando você cadastra o primeiro paciente. O prazo para cadastrar vai até <strong>${esc(data)}</strong>.</p><p>Depois dessa data o teste grátis não começa mais, e agendar, atender por vídeo e usar a Luma ficam pausados até o primeiro Pix.</p>`,
        botao: { texto: "Cadastrar paciente", url: `${base}/records` },
        base,
      });
    } else {
      const pacientes = await contarPacientesCobrados(db, l.therapistId);
      const valor = valorDoPlano(pacientes, l.plano, { fundador: l.fundador, ciclo: l.ciclo, combinado: l.valorCombinado });
      const oQue = s.motivo === "teste" ? "Seu teste grátis" : "Seu plano";
      assunto = `${oQue} vence ${quando} — VozInterior`;
      html = valor === 0
        // Sem paciente não há valor (Sussurro): o aviso é do prazo, não um pedido de Pix.
        ? emailComMarca({
            nome: l.nome,
            titulo: `${oQue} vence ${quando}`,
            corpo: `<p>${esc(oQue)} no VozInterior vai até <strong>${esc(data)}</strong>. Você ainda não tem pacientes cadastrados, então não há nada a pagar agora.</p><p>Depois dessa data, agendar, atender por vídeo e usar a Luma ficam pausados até o primeiro Pix, que você faz na aba Assinatura quando cadastrar seus pacientes.</p>`,
            botao: { texto: "Ver meu plano", url: `${base}/assinatura` },
            base,
          })
        : emailComMarca({
            nome: l.nome,
            titulo: `${oQue} vence ${quando}`,
            corpo: `<p>${esc(oQue)} no VozInterior vai até <strong>${esc(data)}</strong>. Para continuar agendando, atendendo por vídeo e usando a Luma, renove pelo Pix.</p>${detalhesDoEmail([
              ["Pacientes", String(pacientes)],
              ["Valor", valor === null ? "combinado" : `${esc(formatarReais(valor))} (${l.ciclo})`],
            ])}<p>Se não renovar, seus prontuários continuam abertos para leitura — só o uso novo pausa.</p>`,
            botao: { texto: "Ver meu plano e pagar", url: `${base}/assinatura` },
            observacao: "Na aba Assinatura você também escolhe o dia do mês em que o Pix vence.",
            base,
          });
    }
    const ok = await sendEmail(l.email, assunto, html).catch(() => false);
    if (!ok) continue;
    await db.update(assinaturas).set({ avisoEnviadoPara: prazo }).where(eq(assinaturas.id, l.id));
    enviados++;
  }
  return enviados;
}

/**
 * E-mail semanal do relatório da clínica (do Canto para cima; 2026-10-28): segunda
 * de manhã, um por semana (`relatorioEnviadoEm`, migração 0045). Só NÚMEROS — os
 * nomes de quem deve ou sumiu ficam no Financeiro: por sigilo, não vão por e-mail.
 */
export async function enviarRelatoriosSemanais(agora: Date = new Date()): Promise<number> {
  const db = await getDb();
  if (!db) return 0;
  // Import dinâmico: relatorioDeGestao → clinical-tools → notifications (ciclo).
  const { deveEnviarRelatorio, inicioDaSemanaDoRelatorio, relatorioDaPsicologa, relatorioTemNovidade } = await import("./relatorioDeGestao");
  const linhas = await db
    .select({
      id: assinaturas.id,
      therapistId: assinaturas.therapistId,
      testeAte: assinaturas.testeAte,
      pagoAte: assinaturas.pagoAte,
      testeAguardando: assinaturas.testeAguardando,
      createdAt: assinaturas.createdAt,
      relatorioEnviadoEm: assinaturas.relatorioEnviadoEm,
      nome: users.name,
      email: users.email,
      role: users.role,
    })
    .from(assinaturas)
    .innerJoin(therapists, eq(therapists.id, assinaturas.therapistId))
    .innerJoin(users, eq(users.id, therapists.userId));

  const inicio = inicioDaSemanaDoRelatorio(agora);
  let enviados = 0;
  for (const l of linhas) {
    if (!l.email || !l.therapistId || !deveEnviarRelatorio(l.relatorioEnviadoEm, agora)) continue;
    // Assinatura vencida pausa o uso novo; o relatório também.
    if (l.role !== "admin" && !situacaoDaAssinatura(l, agora).liberado) continue;
    const { recursos } = await planoDaPsicologa(db, l.therapistId);
    if (!recursos.relatorioDeGestao) continue;
    const r = await relatorioDaPsicologa(db, l.therapistId, agora);
    if (!relatorioTemNovidade(r)) continue;

    // Reserva a semana ANTES de enviar: dois ciclos juntos não mandam dois e-mails.
    const reservado = await db
      .update(assinaturas)
      .set({ relatorioEnviadoEm: agora })
      .where(and(eq(assinaturas.id, l.id), or(isNull(assinaturas.relatorioEnviadoEm), lt(assinaturas.relatorioEnviadoEm, inicio))))
      .returning({ id: assinaturas.id });
    if (!reservado.length) continue;

    const a = r.atual;
    const base = appUrl();
    const html = emailComMarca({
      nome: l.nome,
      titulo: "Seu relatório da clínica",
      corpo: `<p>Os números dos últimos ${r.dias} dias do seu consultório.</p>${detalhesDoEmail([
        ["Consultas realizadas", String(a.realizadas)],
        ["Comparecimento", a.comparecimento === null ? "sem consultas" : `${a.comparecimento}%`],
        ["Faltas e cancelamentos", `${a.faltas} falta${a.faltas === 1 ? "" : "s"}, ${a.canceladas} cancelamento${a.canceladas === 1 ? "" : "s"}`],
        ["Recebido", esc(formatarReais(a.recebido))],
        ["Devendo (todo o histórico)", `${esc(formatarReais(r.totalDevido))} (${r.inadimplentes.length} paciente${r.inadimplentes.length === 1 ? "" : "s"})`],
        ["Sem consulta há 30 dias", r.sumidos.length ? `${r.sumidos.length} paciente${r.sumidos.length === 1 ? "" : "s"}` : null],
        ["Próximos 7 dias", `${r.proximos7Dias.agendadas} consultas, ${r.proximos7Dias.naoConfirmadas} sem confirmação`],
      ])}<p>Quem está devendo e quem sumiu você vê no Financeiro — por sigilo, os nomes não vão por e-mail.</p>`,
      botao: { texto: "Abrir o relatório", url: `${base}/financeiro` },
      observacao: "Você recebe este resumo toda segunda-feira. É um recurso dos planos Canto e Coro.",
      base,
    });
    const ok = await sendEmail(l.email, "Seu relatório da clínica — VozInterior", html).catch(() => false);
    if (!ok) {
      // Devolve a reserva: tenta de novo no próximo ciclo.
      await db.update(assinaturas).set({ relatorioEnviadoEm: l.relatorioEnviadoEm }).where(eq(assinaturas.id, l.id));
      continue;
    }
    enviados++;
  }
  return enviados;
}

/**
 * E-mail para a psicóloga quando o paciente toca em "Já paguei". Ela confere no
 * banco e confirma (ou recusa) no Financeiro — o sistema não vê o Pix, que vai
 * direto para a conta dela. Melhor esforço: o aviso também aparece no menu.
 */
export async function avisarPsicologaDoPagamentoInformado(appointmentId: number): Promise<void> {
  const db = await getDb();
  if (!db) return;
  const [l] = await db
    .select({
      price: appointments.price,
      scheduledAt: appointments.scheduledAt,
      pacienteNome: patients.firstName,
      pacienteSobrenome: patients.lastName,
      psicologaNome: users.name,
      psicologaEmail: users.email,
    })
    .from(appointments)
    .innerJoin(patients, eq(patients.id, appointments.patientId))
    .innerJoin(therapists, eq(therapists.id, appointments.therapistId))
    .innerJoin(users, eq(users.id, therapists.userId))
    .where(eq(appointments.id, appointmentId))
    .limit(1);
  if (!l?.psicologaEmail) return;
  const paciente = `${l.pacienteNome} ${l.pacienteSobrenome}`.trim();
  const base = appUrl();
  const html = emailComMarca({
    nome: l.psicologaNome,
    titulo: `${paciente} informou um pagamento`,
    corpo: `<p>${esc(paciente)} avisou que pagou a consulta por Pix. Confira no seu banco se o valor caiu e confirme no Financeiro — até lá ela continua como pendente.</p>${detalhesDoEmail([
      ["Consulta", esc(formatarQuando(l.scheduledAt) ?? "")],
      ["Valor", l.price ? esc(formatarReais(l.price)) : null],
    ])}`,
    botao: { texto: "Abrir o Financeiro", url: `${base}/financeiro` },
    base,
  });
  await sendEmail(l.psicologaEmail, `${paciente} informou um pagamento — VozInterior`, html);
}

export function rodarCicloDeNotificacoes(): Promise<void> {
  if (cicloEmCurso) {
    rodarDeNovo = true;
    return cicloEmCurso;
  }
  cicloEmCurso = (async () => {
    try {
      do {
        rodarDeNovo = false;
        await sendRescheduleAlerts();
        await sendAppointmentReminders();
        await enviarResumoDeAmanha();
        await sendTherapistAlerts();
        await sendCancellationAlerts();
        const pedidos = await notifyPendingTherapistRequests();
        const vencimentos = await avisarVencimentosDePlano();
        // Verificador da semana e feedbacks do mês no Telegram do admin (nunca lança).
        const bancoDoCiclo = await getDb();
        const avisosAoAdmin = bancoDoCiclo ? await rodarAvisosDoAdmin(bancoDoCiclo) : [];
        // E-mail semanal do relatório (enviarRelatoriosSemanais) DESLIGADO a pedido do
        // Guilherme em 2026-10-28: liga quando houver cliente no Canto ou no Coro, recolocando
        // aqui `await enviarRelatoriosSemanais()`.
        const result = await processPendingNotifications();
        console.log("[Notifications] ciclo:", { ...result, solicitacoes: pedidos, vencimentos, avisosAoAdmin });
      } while (rodarDeNovo);
    } catch (error) {
      console.error("[Notifications] erro no ciclo:", error);
    } finally {
      cicloEmCurso = null;
    }
  })();
  return cicloEmCurso;
}

/**
 * Aviso ao paciente quando a consulta muda de horário (auditoria de 07/12/2026, item
 * 4). Um por remarcação: o dedup olha só avisos criados depois da última remarcação.
 * Segue a preferência "Consulta marcada", porque é a consulta no horário novo.
 */
export async function sendRescheduleAlerts() {
  const db = await getDb();
  if (!db) return;

  try {
    const agora = new Date();
    const umDiaAtras = new Date(agora.getTime() - 24 * 60 * 60 * 1000);
    const remarcadas = await db
      .select({ appointment: appointments, patient: patients })
      .from(appointments)
      .innerJoin(patients, eq(appointments.patientId, patients.id))
      .where(
        and(
          // Quem recusou o convite ou encerrou o vínculo não recebe mais avisos dela.
          isNull(patients.vinculoRecusadoEm),
          gte(appointments.remarcadaEm, umDiaAtras),
          eq(appointments.status, "scheduled"),
          gt(appointments.scheduledAt, agora),
        ),
      );

    const preferencias = new Map<number, unknown>();
    for (const { appointment, patient } of remarcadas) {
      if (!patient.email || !appointment.remarcadaEm) continue;
      if (!(await querAviso(db, patient.userId, "consultaNova", preferencias))) continue;
      const jaExiste = await db
        .select({ id: notifications.id })
        .from(notifications)
        .where(
          and(
            eq(notifications.appointmentId, appointment.id),
            eq(notifications.notificationType, "appointment_rescheduled"),
            eq(notifications.recipientType, "patient"),
            gte(notifications.createdAt, appointment.remarcadaEm),
          ),
        )
        .limit(1);
      if (jaExiste.length) continue;
      await db.insert(notifications).values({
        appointmentId: appointment.id,
        recipientType: "patient",
        recipientEmail: patient.email,
        notificationType: "appointment_rescheduled",
        status: "pending",
      });
    }
  } catch (error) {
    console.error("[Notifications] Error sending reschedule alerts:", error);
  }
}

/**
 * Enviar alertas sobre cancelamentos
 */
export async function sendCancellationAlerts() {
  const db = await getDb();
  if (!db) {
    console.warn("[Notifications] Database not available");
    return;
  }

  try {
    // Buscar agendamentos cancelados nas últimas 24 horas sem notificação enviada
    const oneDayAgo = new Date(new Date().getTime() - 24 * 60 * 60 * 1000);

    const cancelledAppointments = await db
      .select({
        appointment: appointments,
        patient: patients,
        therapist: therapists,
        therapistUser: users,
      })
      .from(appointments)
      .innerJoin(patients, eq(appointments.patientId, patients.id))
      .innerJoin(therapists, eq(appointments.therapistId, therapists.id))
      .innerJoin(users, eq(therapists.userId, users.id))
      .where(
        and(
          // Quem recusou o convite ou encerrou o vínculo não recebe mais avisos dela.
          isNull(patients.vinculoRecusadoEm),
          gte(appointments.updatedAt, oneDayAgo),
          eq(appointments.status, "cancelled")
        )
      );

    const preferencias = new Map<number, unknown>();
    for (const record of cancelledAppointments) {
      // Consulta que já passou e foi marcada "Cancelada" é desfecho, não aviso.
      if (!avisaCancelamento(record.appointment)) continue;
      // Só o PACIENTE (2026-11-24, cota da Brevo): só a psicóloga cancela consulta (botão,
      // Luma ou Férias), então o e-mail para ela avisava o que ela mesma acabou de fazer.
      const pacienteQuer = await querAviso(db, record.patient.userId, "cancelamento", preferencias);
      const patientNotification = await db
        .select()
        .from(notifications)
        .where(
          and(
            eq(notifications.appointmentId, record.appointment.id),
            eq(notifications.notificationType, "appointment_cancelled"),
            eq(notifications.recipientType, "patient")
          )
        )
        .limit(1);

      if (patientNotification.length === 0 && pacienteQuer) {
        await db.insert(notifications).values({
          appointmentId: record.appointment.id,
          recipientType: "patient",
          recipientEmail: record.patient.email,
          notificationType: "appointment_cancelled",
          status: "pending",
        });
      }
    }
  } catch (error) {
    console.error("[Notifications] Error sending cancellation alerts:", error);
  }
}
