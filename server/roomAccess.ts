import { TRPCError } from "@trpc/server";
import { and, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import { appointmentParticipants, appointments, patients, recusasDeConvite, therapists, users } from "../drizzle/schema";
import type { getDb } from "./db";
import { psicologaLiberada } from "./assinaturas";
import { salaEncerrada } from "../shared/situacaoDaConsulta";
import { inicioDosConvitesValidos } from "../shared/convite";
import { emailConfirmado } from "./supabaseAdmin";
import { indiceViolado } from "./_core/trpc";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Usuario = { id: number; email?: string | null; openId?: string | null };

export function normalizarEmail(email: string | null | undefined): string {
  return (email ?? "").trim().toLowerCase();
}

/**
 * A linha de `patients` ligada à conta do usuário logado.
 *
 * Desde a auditoria de 07/12/2026 (item 5) a ficha que a psicóloga cadastra pelo
 * e-mail NÃO se liga sozinha: o paciente vê o convite (`convitesParaAceitar`) e
 * escolhe "Aceitar" ou "Não sou paciente dela". Antes o vínculo fechava no
 * primeiro acesso, sem ele saber, e não havia como desfazer.
 */
export async function pacienteDoUsuario(db: Db, user: Usuario) {
  const [ficha] = await db.select().from(patients).where(eq(patients.userId, user.id)).limit(1);
  return ficha ?? null;
}

const FICHA_EM_USO = ["active", "pending"] as const;

/** Convite no prazo (shared/convite.ts): renovado há menos de 30 dias, ou, sem
 *  renovação, ficha criada há menos de 30 dias. */
function conviteNoPrazo(agora = new Date()) {
  const limite = inicioDosConvitesValidos(agora);
  return or(
    gt(patients.conviteRenovadoEm, limite),
    and(isNull(patients.conviteRenovadoEm), gt(patients.createdAt, limite)),
  );
}

/**
 * O e-mail da ficha não recusou esta psicóloga (migração 0062): a recusa é do e-mail,
 * então trocar o e-mail da ficha e voltar, ou cadastrar de novo, não reabre o convite.
 * Nomes escritos por extenso: no UPDATE de uma tabela só o Drizzle não qualifica a
 * coluna, e "therapistId" solto dentro do subselect seria o da própria recusa.
 */
const SEM_RECUSA_DO_EMAIL = sql`not exists (select 1 from "recusasDeConvite" r where r."therapistId" = "patients"."therapistId" and r."email" = "patients"."email")`;

/**
 * Quando cada e-mail recusou o convite desta psicóloga (só os que recusaram). A ficha
 * criada ou trocada para um desses e-mails já nasce marcada como recusada: a tela
 * mostra "Recusou o vínculo" e não oferece "Enviar convite".
 */
export async function recusasDosEmails(db: Db, therapistId: number, emails: string[]): Promise<Map<string, Date>> {
  const lista = Array.from(new Set(emails.map(normalizarEmail).filter(Boolean)));
  if (!lista.length) return new Map();
  const linhas = await db
    .select({ email: recusasDeConvite.email, recusadoEm: recusasDeConvite.recusadoEm })
    .from(recusasDeConvite)
    .where(and(eq(recusasDeConvite.therapistId, therapistId), inArray(recusasDeConvite.email, lista)));
  return new Map(linhas.map((l) => [l.email, l.recusadoEm]));
}

/** Guarda a recusa do e-mail para a psicóloga (uma por par; a primeira data fica). */
async function guardarRecusas(db: Pick<Db, "insert">, fichas: { therapistId: number; email: string }[]) {
  const linhas = fichas.map((f) => ({ therapistId: f.therapistId, email: normalizarEmail(f.email) })).filter((f) => f.email);
  if (linhas.length) await db.insert(recusasDeConvite).values(linhas).onConflictDoNothing();
}

/**
 * Os convites que o paciente pode aceitar agora: fichas com o e-mail da conta, ainda
 * sem conta ligada, ativas ou aguardando, no prazo, que ele não recusou. Só aparecem
 * se ele não tem psicóloga (ficha própria ativa ou aguardando); ficha antiga inativa
 * ou arquivada não bloqueia o convite novo.
 *
 * Auditoria de 14/12/2026: o e-mail da conta precisa estar CONFIRMADO (o convite é
 * casado por ele), o convite vence, e com mais de um (duas psicólogas cadastraram a
 * mesma pessoa) vêm todos para ele escolher, em vez de só o mais antigo.
 */
export async function convitesParaAceitar(db: Db, user: Usuario) {
  const email = normalizarEmail(user.email);
  if (!email) return [];
  const atual = await pacienteDoUsuario(db, user);
  if (atual && (FICHA_EM_USO as readonly string[]).includes(atual.status)) return [];
  // ORDER BY id: a ordem fica estável entre uma chamada e outra.
  const convites = await db
    .select({
      patientId: patients.id,
      therapistId: patients.therapistId,
      firstName: patients.firstName,
      lastName: patients.lastName,
      phone: patients.phone,
      therapistName: users.name,
      therapistCrp: therapists.crp,
      therapistGenero: therapists.genero,
    })
    .from(patients)
    .innerJoin(therapists, eq(therapists.id, patients.therapistId))
    .innerJoin(users, eq(users.id, therapists.userId))
    .where(
      and(
        eq(patients.email, email),
        isNull(patients.userId),
        isNull(patients.vinculoRecusadoEm),
        SEM_RECUSA_DO_EMAIL,
        inArray(patients.status, [...FICHA_EM_USO]),
        conviteNoPrazo(),
      ),
    )
    .orderBy(patients.id)
    .limit(10);
  // Só consulta o Supabase quando há convite: o comum é não haver.
  if (!convites.length || !user.openId || !(await emailConfirmado(user.openId, email))) return [];
  return convites;
}

/**
 * Como o sistema se refere a quem atende o paciente logado (shared/genero.ts): o da
 * ficha dele, ou o de quem o convidou. A Luma do paciente usa os mesmos rótulos do
 * menu dele ("Minha psicóloga", "Meu psicólogo" ou "Quem me atende").
 */
export async function generoDeQuemAtende(db: Db, user: Usuario): Promise<string | null> {
  const paciente = await pacienteDoUsuario(db, user);
  if (paciente) {
    const [t] = await db
      .select({ genero: therapists.genero })
      .from(therapists)
      .where(eq(therapists.id, paciente.therapistId))
      .limit(1);
    return t?.genero ?? null;
  }
  return (await convitesParaAceitar(db, user))[0]?.therapistGenero ?? null;
}

/**
 * "Aceitar": liga a ficha à conta. A ficha antiga encerrada (inativa ou arquivada)
 * solta a conta e fica com quem atendeu, como no aceite da primeira conversa
 * (server/conhecer.ts): `patients.userId` é único.
 *
 * O UPDATE confere de novo tudo o que a lista conferiu (e-mail, situação, recusa, prazo):
 * a psicóloga pode trocar o e-mail ou arquivar a ficha entre a lista e o clique. Dois
 * aceites ao mesmo tempo esbarram no índice único e viram o mesmo aviso, não erro 500.
 */
export async function aceitarConvite(db: Db, user: Usuario, patientId: number) {
  const convites = await convitesParaAceitar(db, user);
  if (!convites.some((c) => c.patientId === patientId)) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Esse convite não está mais disponível. Recarregue a página." });
  }
  const email = normalizarEmail(user.email);
  const agora = new Date();
  const mudou = () => new TRPCError({ code: "CONFLICT", message: "Esse convite acabou de mudar. Recarregue a página." });
  try {
    return await db.transaction(async (tx) => {
      await tx
        .update(patients)
        .set({ userId: null })
        .where(and(eq(patients.userId, user.id), inArray(patients.status, ["inactive", "archived"])));
      const ligadas = await tx
        .update(patients)
        // Só "pending" vira "active": ficha que ela deixou ativa continua como está.
        .set({ userId: user.id, vinculoAceitoEm: agora, status: sql`CASE WHEN ${patients.status} = 'pending' THEN 'active'::patient_status ELSE ${patients.status} END` })
        .where(
          and(
            eq(patients.id, patientId),
            eq(patients.email, email),
            isNull(patients.userId),
            isNull(patients.vinculoRecusadoEm),
            SEM_RECUSA_DO_EMAIL,
            inArray(patients.status, [...FICHA_EM_USO]),
            conviteNoPrazo(agora),
          ),
        )
        .returning({ id: patients.id });
      if (!ligadas.length) throw mudou();
      return { patientId };
    });
  } catch (e) {
    if (indiceViolado(e) !== null) throw mudou();
    throw e;
  }
}

/**
 * "Não sou paciente dela": a ficha fica com a psicóloga, marcada, e o convite some. A
 * recusa fica guardada para o e-mail (migração 0062), não só para a ficha.
 */
export async function recusarConvite(db: Db, user: Usuario, patientId: number) {
  const email = normalizarEmail(user.email);
  // Conta com e-mail não confirmado não derruba o convite de quem é dona do e-mail.
  const confirmado = Boolean(email && user.openId && (await emailConfirmado(user.openId, email)));
  const recusadas = confirmado
    ? await db.transaction(async (tx) => {
        const fichas = await tx
          .update(patients)
          .set({ vinculoRecusadoEm: new Date() })
          .where(and(eq(patients.id, patientId), eq(patients.email, email), isNull(patients.userId), isNull(patients.vinculoRecusadoEm)))
          .returning({ id: patients.id, therapistId: patients.therapistId, email: patients.email });
        await guardarRecusas(tx, fichas);
        return fichas;
      })
    : [];
  if (!recusadas.length) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Esse convite não está mais disponível. Recarregue a página." });
  }
  return { patientId };
}

/**
 * O paciente encerra o vínculo (Configurações). A conta solta a ficha, que continua com
 * a psicóloga (guarda do prontuário); ela é avisada e decide o que fazer com a agenda.
 * Diferente da recusa, NÃO prende o e-mail: o aviso promete "para voltar, ela precisa
 * convidar você de novo", e o "Convidar de novo" da ficha (patients.convidarDeNovo),
 * ou cadastrar o e-mail de novo, reabre o convite. Só o "Não sou paciente dela" é
 * para sempre (code review de 17/12).
 */
export async function encerrarVinculo(db: Db, user: Usuario) {
  const encerradas = await db
    .update(patients)
    .set({ userId: null, vinculoRecusadoEm: new Date() })
    .where(eq(patients.userId, user.id))
    .returning({ id: patients.id });
  if (!encerradas.length) throw new TRPCError({ code: "NOT_FOUND", message: "Você não está ligado a nenhuma psicóloga." });
  return { patientId: encerradas[0].id };
}

export type AcessoSala = {
  role: "therapist" | "patient";
  appointmentId: number;
  patientId: number;
  scheduledAt: Date;
  duration: number;
};

/**
 * A sala ainda vale para este papel? O link não pode valer para sempre: consulta
 * cancelada não abre para ninguém, e o paciente perde o acesso depois do horário,
 * inclusive quem já encerrou o acompanhamento e guardou o link antigo. A psicóloga
 * segue entrando em consulta passada, porque é ela quem remarca e corrige a agenda.
 */
export function salaDisponivel(
  a: { status: string; scheduledAt: Date; duration: number },
  role: AcessoSala["role"],
  agora: Date = new Date(),
): boolean {
  if (a.status === "cancelled") return false;
  if (role === "therapist") return true;
  // A mesma conta que tira a consulta de "Próximas" na tela (shared/situacaoDaConsulta).
  return !salaEncerrada(a, agora);
}

/**
 * Quem pode entrar numa sala de vídeo, e com qual papel — a regra ÚNICA, usada
 * tanto pelo `roomAccess` (antes de abrir a tela) quanto pela sinalização e pela
 * presença (na hora do WebSocket). Ter isso em um lugar só evita que a barreira
 * da tela e a barreira do WebSocket divirjam com o tempo.
 *
 * O `roomId` é `apt<appointmentId>-<roomToken>`. O `roomToken` (nanoid de 16,
 * ~96 bits) é o segredo que prova que a pessoa recebeu o link daquela consulta;
 * confere-se em tempo constante-o-suficiente por igualdade exata. Só o token não
 * basta: o usuário PRECISA ser a psicóloga dona da consulta ou o paciente dela.
 *
 * O papel é DERIVADO daqui, nunca aceito do cliente: um paciente não consegue se
 * declarar "therapist" e receber o fluxo de iniciador da oferta.
 */
export async function resolverAcessoSala(
  db: Db,
  user: Usuario,
  roomId: string,
): Promise<AcessoSala | null> {
  const m = /^apt(\d+)-(.+)$/.exec(roomId);
  if (!m) return null;
  const appointmentId = Number(m[1]);
  const token = m[2];

  const appt = await db
    .select()
    .from(appointments)
    .where(eq(appointments.id, appointmentId))
    .limit(1);
  if (!appt.length) return null;
  const a = appt[0];
  if (!a.roomToken || a.roomToken !== token) return null;

  // A psicóloga dona da consulta.
  const therapist = await db
    .select({ id: therapists.id })
    .from(therapists)
    .where(eq(therapists.userId, user.id))
    .limit(1);
  if (therapist.length && therapist[0].id === a.therapistId) {
    // Teste/Pix vencido bloqueia iniciar chamada (shared/assinatura.ts). Aqui, e
    // não só na tela, porque a sinalização também passa por esta função.
    if (!(await psicologaLiberada(db, a.therapistId))) return null;
    if (!salaDisponivel(a, "therapist")) return null;
    return {
      role: "therapist",
      appointmentId,
      patientId: a.patientId,
      scheduledAt: a.scheduledAt,
      duration: a.duration,
    };
  }

  if (!salaDisponivel(a, "patient")) return null;

  // O paciente daquela consulta (vincula o convite se ainda faltar).
  const paciente = await pacienteDoUsuario(db, user);
  if (!paciente) return null;
  const acessoDePaciente = {
    role: "patient" as const,
    appointmentId,
    patientId: a.patientId,
    scheduledAt: a.scheduledAt,
    duration: a.duration,
  };
  if (paciente.id === a.patientId) return acessoDePaciente;

  // Paciente EXTRA (chamada em grupo: casal; pais + criança), adicionado pela
  // psicóloga. Entra como paciente; o `patientId` segue sendo o principal (é o
  // prontuário onde a sessão fica).
  const extra = await db
    .select({ id: appointmentParticipants.id })
    .from(appointmentParticipants)
    .where(and(eq(appointmentParticipants.appointmentId, appointmentId), eq(appointmentParticipants.patientId, paciente.id)))
    .limit(1);
  if (extra.length) return acessoDePaciente;

  return null;
}
