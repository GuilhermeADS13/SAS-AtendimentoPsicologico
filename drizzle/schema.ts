import { boolean, date, index, integer, jsonb, pgEnum, pgTable, primaryKey, serial, smallint, text, timestamp, uniqueIndex, varchar } from "drizzle-orm/pg-core";
import type { AvisosPorEmail } from "../shared/avisosPorEmail";
import type { Modalidade, OrigemDoPedido, StatusDoPedido } from "../shared/conhecer";
import { relations, sql } from "drizzle-orm";
import type { AnamneseData, TcleData, NoteTemplate } from "../shared/prontuario";
import type { TipoChavePix } from "../shared/pix";
import type { GeneroProfissional } from "../shared/genero";
import type { TipoDeFeedback } from "../shared/feedback";

/**
 * Schema Postgres (Supabase). Colunas em camelCase para casar com os tipos gerados.
 * Timestamps usam `timestamptz` (with time zone), padrão recomendado no Supabase.
 */

// ── Enums (tipos nativos do Postgres) ─────────────────────────────────────────
export const roleEnum = pgEnum("role", ["user", "admin", "therapist", "patient"]);
/**
 * `pending` é LEGADO e nada mais o cria: existiu no fluxo em que o paciente se
 * cadastrava sozinho escolhendo a psicóloga (removido em 2026-07-15 — quem
 * cadastra é ela). Continua no enum de propósito: o Postgres não remove valor de
 * enum sem recriar o tipo e recadastrar a coluna, risco real em produção para um
 * ganho só cosmético. Nenhuma linha usa este valor.
 */
export const patientStatusEnum = pgEnum("patient_status", [
  "pending",
  "active",
  "inactive",
  "archived",
]);
export const appointmentStatusEnum = pgEnum("appointment_status", [
  "scheduled",
  "completed",
  "cancelled",
  "no_show",
]);
export const documentTypeEnum = pgEnum("document_type", [
  "prescription",
  "report",
  "exam",
  "attachment",
  "other",
]);
export const recipientTypeEnum = pgEnum("recipient_type", ["therapist", "patient"]);
export const notificationTypeEnum = pgEnum("notification_type", [
  "appointment_reminder",
  "appointment_confirmation",
  "appointment_cancelled",
  "new_appointment",
  "appointment_rescheduled", // migração 0058
]);
export const notificationStatusEnum = pgEnum("notification_status", ["pending", "sent", "failed"]);
export const videoCallStatusEnum = pgEnum("video_call_status", [
  "waiting",
  "active",
  "completed",
  "failed",
]);
export const therapistRequestStatusEnum = pgEnum("therapist_request_status", [
  "pending",
  "approved",
  "rejected",
]);
export const aiConversationStatusEnum = pgEnum("ai_conversation_status", ["active", "archived"]);
export const aiMessageRoleEnum = pgEnum("ai_message_role", ["system", "user", "assistant", "tool"]);
export const aiFeedbackRatingEnum = pgEnum("ai_feedback_rating", ["helpful", "not_helpful"]);
export const aiMemoryScopeEnum = pgEnum("ai_memory_scope", ["user", "therapist", "patient"]);
export const aiMemoryTypeEnum = pgEnum("ai_memory_type", [
  "preference",
  "conversation_summary",
  "workflow_context",
]);
export const aiMemoryStatusEnum = pgEnum("ai_memory_status", ["active", "superseded", "deleted"]);

/**
 * Tabela base de usuários (auth).
 */
export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  /** Identificador do OAuth Manus (openId). Único por usuário. */
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: roleEnum("role").default("user").notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" })
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull(),
  lastSignedIn: timestamp("lastSignedIn", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  /** Quando a pessoa concluiu (ou pulou) o tour de boas-vindas. Nulo = ainda não viu.
   *  Fica na CONTA, não no navegador: senão o tour reaparece a cada dispositivo. */
  onboardingSeenAt: timestamp("onboardingSeenAt", { withTimezone: true, mode: "date" }),
  // Troca de e-mail por código (fluxo próprio, sem depender do e-mail do Supabase):
  // guarda o e-mail novo pendente, o HASH do código enviado, a expiração e o nº de
  // tentativas. Só com o código certo (mandado para os DOIS e-mails) a troca vale.
  emailChangeNew: varchar("emailChangeNew", { length: 320 }),
  emailChangeCodeHash: text("emailChangeCodeHash"),
  emailChangeExpires: timestamp("emailChangeExpires", { withTimezone: true, mode: "date" }),
  emailChangeAttempts: integer("emailChangeAttempts").default(0).notNull(),
  /** Avisos de consulta que a pessoa quer por e-mail (migração 0051). Nulo = todos. */
  avisosPorEmail: jsonb("avisosPorEmail").$type<Partial<AvisosPorEmail>>(),
});

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;

/**
 * Solicitações de acesso profissional (quem se cadastra dizendo ser psicólogo).
 *
 * NÃO dá acesso sozinha: o CRP é informação pública, então consultar o número
 * não prova identidade. A promoção para `therapist` é feita pelo admin após
 * conferir o CRP no CNP (cadastro.cfp.org.br) — este registro é a fila.
 */
export const therapistRequests = pgTable("therapistRequests", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull().unique(),
  fullName: varchar("fullName", { length: 256 }).notNull(),
  crp: varchar("crp", { length: 32 }).notNull(),
  email: varchar("email", { length: 320 }),
  message: text("message"),
  status: therapistRequestStatusEnum("status").default("pending").notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  reviewedAt: timestamp("reviewedAt", { withTimezone: true, mode: "date" }),
  /**
   * Quando o admin foi avisado por e-mail. Nulo = ainda não avisado, e o
   * agendador tenta de novo no próximo ciclo. É o que impede o aviso de sumir
   * quando o envio falha (deploy no meio, SMTP fora do ar, cold start).
   */
  notifiedAt: timestamp("notifiedAt", { withTimezone: true, mode: "date" }),
  /**
   * Por que o último envio falhou. Sem isto, um aviso que não sai é
   * indistinguível de um que nunca foi tentado — e o motivo só existiria no log
   * do Render, que ninguém lê. A fila de `notifications` já guarda o erro; esta
   * coluna dá a mesma visibilidade aqui.
   */
  notifyError: text("notifyError"),
});

export type TherapistRequest = typeof therapistRequests.$inferSelect;
export type InsertTherapistRequest = typeof therapistRequests.$inferInsert;

/** Código de aparelho novo, um por conta (migração 0048). Ver server/aparelhos.ts. */
export const codigosDeAparelho = pgTable("codigosDeAparelho", {
  userId: integer("userId").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  codigoHash: varchar("codigoHash", { length: 64 }).notNull(),
  expiraEm: timestamp("expiraEm", { withTimezone: true, mode: "date" }).notNull(),
  tentativas: smallint("tentativas").default(0).notNull(),
});

/** Aparelhos que já confirmaram o código. O token fica num cookie; aqui, só o hash. */
export const aparelhosConfiaveis = pgTable("aparelhosConfiaveis", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  tokenHash: varchar("tokenHash", { length: 64 }).notNull().unique(),
  expiraEm: timestamp("expiraEm", { withTimezone: true, mode: "date" }).notNull(),
  criadoEm: timestamp("criadoEm", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  /** "Chrome no Windows" (migração 0051): para a pessoa reconhecer o aparelho na lista. */
  navegador: varchar("navegador", { length: 80 }),
  /** Último uso, gravado no máximo uma vez por hora (migração 0051). */
  ultimoUsoEm: timestamp("ultimoUsoEm", { withTimezone: true, mode: "date" }),
});

/**
 * Psicólogas (therapists) — estende usuários com dados profissionais.
 */
export const therapists = pgTable("therapists", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull().unique(),
  crp: varchar("crp", { length: 64 }).notNull(),
  specialties: text("specialties"), // texto separado por vírgula
  bio: text("bio"),
  /** Graduação/pós, texto livre. Ex.: "Psicologia — USP; Especialização em TCC". */
  formacao: text("formacao"),
  /** Público atendido, separado por vírgula (ex.: "Adultos, Casais"). */
  publicoAtendido: text("publicoAtendido"),
  /** Preço padrão da consulta, em CENTAVOS (ver shared/dinheiro.ts). Prefill do
   *  valor de cada consulta nova; a psicóloga pode sobrescrever por consulta. */
  sessionPrice: integer("sessionPrice"),
  /** Path da foto no bucket `avatars` — NÃO é URL: o bucket é privado e a
   *  exibição passa por URL assinada. */
  photoKey: text("photoKey"),
  /** Telefone de contato, editável em Configurações. Mesmo tamanho de
   *  `patients.phone` para os dois lados aceitarem o mesmo formato. */
  phone: varchar("phone", { length: 20 }),
  /** Modelos de anotação do próprio psicólogo (nome + corpo em markdown; um pode
   *  ser o padrão). Usados nas anotações da chamada e no prontuário. Ver shared/prontuario.ts. */
  noteTemplates: jsonb("noteTemplates").$type<NoteTemplate[]>(),
  /** Texto extraído do MODELO DE PRONTUÁRIO que o profissional enviou (PDF/DOCX).
   *  Cada profissional tem o seu; a Luma o usa como formato a seguir (escopo do
   *  profissional, nunca vaza para outro). `prontuarioModelName` = nome do arquivo. */
  prontuarioModel: text("prontuarioModel"),
  prontuarioModelName: varchar("prontuarioModelName", { length: 256 }),
  /** Modelo de contrato terapêutico (migração 0047): texto com campos, ver shared/contrato.ts.
   *  Nulo = usa o padrão. `contratoModeloNome` = nome do arquivo enviado, se veio de um. */
  contratoModelo: text("contratoModelo"),
  contratoModeloNome: varchar("contratoModeloNome", { length: 256 }),
  /** Chave Pix para receber dos pacientes (migração 0042). Ver shared/pix.ts. */
  pixTipo: varchar("pixTipo", { length: 12 }).$type<TipoChavePix>(),
  pixChave: varchar("pixChave", { length: 77 }),
  pixCidade: varchar("pixCidade", { length: 15 }),
  /** Recibo para o Imposto de Renda (migração 0052): CPF e endereço de quem atende. Opcionais. */
  cpf: varchar("cpf", { length: 14 }),
  endereco: text("endereco"),
  /** Perfil público na busca de pacientes (migração 0053). Ela escolhe aparecer;
   *  o valor da sessão NÃO vai para o perfil público (Código de Ética, art. 20, d). */
  naBusca: boolean("naBusca").default(false).notNull(),
  abordagem: varchar("abordagem", { length: 200 }),
  modalidade: varchar("modalidade", { length: 12 }).$type<Modalidade>(),
  cidade: varchar("cidade", { length: 80 }),
  uf: varchar("uf", { length: 2 }),
  /** Como o sistema se refere a ela (migração 0060, shared/genero.ts). Nulo = texto neutro. */
  genero: varchar("genero", { length: 10 }).$type<GeneroProfissional>(),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" })
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull(),
});

export type Therapist = typeof therapists.$inferSelect;

/** Horários que a psicóloga abre para a primeira conversa (migração 0053). */
export const horariosParaConhecer = pgTable(
  "horariosParaConhecer",
  {
    id: serial("id").primaryKey(),
    therapistId: integer("therapistId").notNull().references(() => therapists.id, { onDelete: "cascade" }),
    inicio: timestamp("inicio", { withTimezone: true, mode: "date" }).notNull(),
    duracao: smallint("duracao").default(20).notNull(),
    createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex("horariosParaConhecer_psicologa_inicio").on(table.therapistId, table.inicio)],
);

/**
 * Perfil de quem procura uma psicóloga (migração 0053). `oQueProcura` é sensível:
 * só a psicóloga a quem ele pede o horário vê; nunca vai para a busca pública.
 */
export const perfisDePaciente = pgTable("perfisDePaciente", {
  userId: integer("userId").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  cidade: varchar("cidade", { length: 80 }),
  uf: varchar("uf", { length: 2 }),
  /** AAAA-MM-DD. A primeira conversa pela busca é só para maiores de 18. */
  nascimento: date("nascimento", { mode: "string" }),
  modalidade: varchar("modalidade", { length: 12 }).$type<Modalidade>(),
  oQueProcura: text("oQueProcura"),
  /** Aparece no mural das psicólogas (migração 0054). Só quando ELE liga. */
  noMural: boolean("noMural").default(false).notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" })
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull(),
});

/**
 * Pedido de primeira conversa (migração 0053). `inicio`/`duracao` copiam o horário
 * para o histórico sobreviver se ele sair. Índices parciais no banco: um pedido ativo
 * por horário e um pendente por paciente.
 */
export const pedidosParaConhecer = pgTable(
  "pedidosParaConhecer",
  {
    id: serial("id").primaryKey(),
    horarioId: integer("horarioId").references(() => horariosParaConhecer.id, { onDelete: "set null" }),
    therapistId: integer("therapistId").notNull().references(() => therapists.id, { onDelete: "cascade" }),
    pacienteUserId: integer("pacienteUserId").notNull().references(() => users.id, { onDelete: "cascade" }),
    inicio: timestamp("inicio", { withTimezone: true, mode: "date" }).notNull(),
    duracao: smallint("duracao").default(20).notNull(),
    mensagem: text("mensagem"),
    status: varchar("status", { length: 12 }).$type<StatusDoPedido>().default("pendente").notNull(),
    /** Quem começou (migração 0054): o paciente pediu, ou a psicóloga convidou pelo mural. */
    origem: varchar("origem", { length: 10 }).$type<OrigemDoPedido>().default("paciente").notNull(),
    patientId: integer("patientId").references(() => patients.id, { onDelete: "set null" }),
    appointmentId: integer("appointmentId").references(() => appointments.id, { onDelete: "set null" }),
    createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    respondidoEm: timestamp("respondidoEm", { withTimezone: true, mode: "date" }),
  },
  (table) => [
    index("pedidosParaConhecer_psicologa").on(table.therapistId),
    // Chaves estrangeiras (migração 0055): apagar paciente ou consulta não varre a tabela.
    index("pedidosParaConhecer_patientId_idx").on(table.patientId),
    index("pedidosParaConhecer_appointmentId_idx").on(table.appointmentId),
  ],
);
export type InsertTherapist = typeof therapists.$inferInsert;

/**
 * Assinatura da psicóloga (preço por paciente, Pix). Ver migração 0040 e
 * shared/assinatura.ts. CRP e celular em dígitos, para um teste grátis por pessoa;
 * `therapistId` SET NULL para o registro sobreviver à conta apagada.
 */
export const assinaturas = pgTable(
  "assinaturas",
  {
    id: serial("id").primaryKey(),
    therapistId: integer("therapistId").unique().references(() => therapists.id, { onDelete: "set null" }),
    crp: varchar("crp", { length: 64 }).notNull(),
    celular: varchar("celular", { length: 20 }),
    testeAte: timestamp("testeAte", { withTimezone: true, mode: "date" }),
    /** Tem direito ao teste, mas ele só começa no primeiro paciente (ver iniciarTesteNoPrimeiroPaciente). */
    testeAguardando: boolean("testeAguardando").default(false).notNull(),
    pagoAte: timestamp("pagoAte", { withTimezone: true, mode: "date" }),
    ciclo: varchar("ciclo", { length: 10 }).$type<"mensal" | "anual">().default("mensal").notNull(),
    fundador: boolean("fundador").default(false).notNull(),
    /**
     * Plano escolhido por ela (migração 0043): 'pro' Sussurro, 'max' Voz, 'canto' Canto,
     * 'coro' Coro, 'unlimited' Sob medida (até 2026-11-12 'unlimited' era o Coro).
     * Varchar sem CHECK: os ids novos não precisaram de migração.
     */
    plano: varchar("plano", { length: 10 }).$type<"pro" | "max" | "canto" | "coro" | "unlimited">().default("pro").notNull(),
    /** Condições sob medida do admin (migração 0044); nulo = padrão do plano. */
    valorCombinado: integer("valorCombinado"),
    lumaPorDia: smallint("lumaPorDia"),
    anexoMb: smallint("anexoMb"),
    /** Dia do mês em que o Pix vence (1 a 31; mês mais curto = último dia). Nulo = conta pelo dia do pagamento. */
    diaVencimento: smallint("diaVencimento"),
    /** Vencimento que já recebeu o e-mail "vence em 3 dias" (migração 0041). */
    avisoEnviadoPara: timestamp("avisoEnviadoPara", { withTimezone: true, mode: "date" }),
    /** Último e-mail semanal do relatório da clínica (migração 0045): um por semana. */
    relatorioEnviadoEm: timestamp("relatorioEnviadoEm", { withTimezone: true, mode: "date" }),
    /** Na assinatura da INDICADA: quando o suporte lançou o mês grátis das duas (migração 0057). Uma vez só. */
    mesDaIndicacaoEm: timestamp("mesDaIndicacaoEm", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("assinaturas_crp_idx").on(table.crp),
    index("assinaturas_celular_idx").on(table.celular),
  ],
);

export type Assinatura = typeof assinaturas.$inferSelect;

/**
 * Pacientes.
 */
export const patients = pgTable("patients", {
  id: serial("id").primaryKey(),
  therapistId: integer("therapistId").notNull(),
  /** Conta do paciente (users.id) quando ele mesmo se cadastra. Null = criado pela psicóloga.
   *  ON DELETE SET NULL: se a conta for removida, o paciente é DESVINCULADO (userId → null),
   *  mas o prontuário FICA — guarda clínica obrigatória (5 anos). Nunca CASCADE. */
  userId: integer("userId").unique().references(() => users.id, { onDelete: "set null" }),
  /** O paciente aceitou o convite e a ficha foi ligada à conta (auditoria de 07/12/2026,
   *  item 5). Nulo nas fichas ligadas antes de existir o aceite. */
  vinculoAceitoEm: timestamp("vinculoAceitoEm", { withTimezone: true, mode: "date" }),
  /** O paciente disse que não é paciente dela, ou encerrou o vínculo. A ficha fica
   *  com a psicóloga (guarda do prontuário) e não é oferecida de novo. */
  vinculoRecusadoEm: timestamp("vinculoRecusadoEm", { withTimezone: true, mode: "date" }),
  /** O convite vale 30 dias (shared/convite.ts) contados daqui, ou da criação da
   *  ficha quando nulo. "Enviar convite por e-mail" e a troca do e-mail renovam
   *  (auditoria de 14/12/2026). */
  conviteRenovadoEm: timestamp("conviteRenovadoEm", { withTimezone: true, mode: "date" }),
  firstName: varchar("firstName", { length: 128 }).notNull(),
  lastName: varchar("lastName", { length: 128 }).notNull(),
  email: varchar("email", { length: 320 }).notNull(),
  phone: varchar("phone", { length: 20 }),
  dateOfBirth: timestamp("dateOfBirth", { withTimezone: true, mode: "date" }),
  address: text("address"),
  /** CPF do paciente para o recibo (migração 0052). Opcional. */
  cpf: varchar("cpf", { length: 14 }),
  /** Path da foto no bucket `avatars`. Opcional — o paciente põe se quiser. */
  photoKey: text("photoKey"),
  medicalHistory: text("medicalHistory"),
  /** Frequência do atendimento definida pela psicóloga (ver shared/frequencia.ts):
   *  "semanal" | "quinzenal" | "mensal" | "dias:2,4". Nula = calculada pelas sessões. */
  frequencia: varchar("frequencia", { length: 40 }),
  emergencyContact: varchar("emergencyContact", { length: 128 }),
  emergencyPhone: varchar("emergencyPhone", { length: 20 }),
  /** Responsável legal, para pacientes menores de 18 (LGPD art. 14). Preenchido
   *  pela psicóloga quando a data de nascimento indica menor. */
  guardianName: varchar("guardianName", { length: 128 }),
  /** Quando a psicóloga registrou ter obtido o consentimento do responsável.
   *  Nulo = não registrado (a UI cobra para menores). */
  guardianConsentAt: timestamp("guardianConsentAt", { withTimezone: true, mode: "date" }),
  // ── Prontuário (Resolução CFP nº 001/2009) ──────────────────────────────────
  /** Avaliação da demanda inicial: queixa, motivos da busca e hipóteses iniciais. */
  initialDemand: text("initialDemand"),
  /** Objetivos e plano terapêutico (o que se pretende alcançar). */
  therapeuticGoals: text("therapeuticGoals"),
  /** Registro de encerramento/alta e encaminhamentos (motivo e conduta). */
  dischargeSummary: text("dischargeSummary"),
  /** Data do encerramento/alta, quando houver. */
  dischargedAt: timestamp("dischargedAt", { withTimezone: true, mode: "date" }),
  /** Ficha de anamnese estruturada (1ª sessão). Ver shared/prontuario.ts. */
  anamnesis: jsonb("anamnesis").$type<AnamneseData>(),
  /** Termos variáveis do TCLE (duração, frequência, valor...). Ver shared/prontuario.ts. */
  tcle: jsonb("tcle").$type<TcleData>(),
  /** Quando o TCLE foi aceito/assinado pelo paciente. Nulo = não registrado. */
  tcleSignedAt: timestamp("tcleSignedAt", { withTimezone: true, mode: "date" }),
  status: patientStatusEnum("status").default("active").notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" })
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull(),
});

export type Patient = typeof patients.$inferSelect;
export type InsertPatient = typeof patients.$inferInsert;

/**
 * Lista de espera (migração 0052): quem quer um horário com a psicóloga e quando.
 * diasDaSemana: 0 = domingo ... 6 = sábado. periodos: "manha" | "tarde" | "noite".
 * Quando uma consulta é desmarcada, a Agenda mostra quem da lista quer aquele horário.
 */
export const listaDeEspera = pgTable(
  "listaDeEspera",
  {
    id: serial("id").primaryKey(),
    therapistId: integer("therapistId").notNull().references(() => therapists.id, { onDelete: "cascade" }),
    patientId: integer("patientId").notNull().references(() => patients.id, { onDelete: "cascade" }),
    diasDaSemana: smallint("diasDaSemana").array().notNull().default(sql`'{}'`),
    periodos: text("periodos").array().notNull().default(sql`'{}'`),
    observacao: text("observacao"),
    createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("listaDeEspera_psicologa_paciente").on(table.therapistId, table.patientId),
    // A chave estrangeira do paciente (o índice acima começa pela psicóloga): apagar
    // um paciente não varre a tabela. Migração 0055.
    index("listaDeEspera_patientId_idx").on(table.patientId),
  ],
);

/**
 * Férias e folgas da psicóloga (migração 0056): nos dias do período, os horários de
 * primeira conversa somem da busca. Dias de Brasília ("AAAA-MM-DD"), com o último
 * incluído. Ver shared/ferias.ts e server/ferias.ts.
 */
export const ferias = pgTable(
  "ferias",
  {
    id: serial("id").primaryKey(),
    therapistId: integer("therapistId").notNull().references(() => therapists.id, { onDelete: "cascade" }),
    inicio: date("inicio", { mode: "string" }).notNull(),
    fim: date("fim", { mode: "string" }).notNull(),
    createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [index("ferias_therapistId_idx").on(table.therapistId)],
);

/**
 * E-mails que recusaram o convite de uma psicóloga ("Não sou paciente dela" ou encerrar
 * o vínculo), migração 0062. A recusa é do e-mail, não só da ficha: trocar o e-mail da
 * ficha e voltar, ou excluir e cadastrar de novo, não traz o convite de volta.
 */
export const recusasDeConvite = pgTable(
  "recusasDeConvite",
  {
    therapistId: integer("therapistId").notNull().references(() => therapists.id, { onDelete: "cascade" }),
    email: varchar("email", { length: 320 }).notNull(),
    recusadoEm: timestamp("recusadoEm", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.therapistId, table.email] })],
);

/**
 * Envios do "Enviar convite por e-mail" das últimas 48 h (migração 0062): os limites de
 * reenvio contam aqui, então um deploy não os zera.
 */
export const convitesEnviados = pgTable(
  "convitesEnviados",
  {
    id: serial("id").primaryKey(),
    therapistId: integer("therapistId").notNull().references(() => therapists.id, { onDelete: "cascade" }),
    // SET NULL (migração 0063): apagar a ficha não apaga o envio, que segue contando no limite.
    patientId: integer("patientId").references(() => patients.id, { onDelete: "set null" }),
    email: varchar("email", { length: 320 }).notNull(),
    enviadoEm: timestamp("enviadoEm", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [index("convitesEnviados_enviadoEm").on(table.enviadoEm)],
);

/** Feedback das assinantes (migração 0064): ver shared/feedback.ts e server/feedbacks.ts. */
export const feedbacks = pgTable(
  "feedbacks",
  {
    id: serial("id").primaryKey(),
    userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
    tipo: varchar("tipo", { length: 20 }).$type<TipoDeFeedback>().notNull(),
    texto: text("texto").notNull(),
    createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    lidoEm: timestamp("lidoEm", { withTimezone: true, mode: "date" }),
  },
  (table) => [index("feedbacks_userId").on(table.userId), index("feedbacks_createdAt").on(table.createdAt)],
);

/**
 * Marcas do admin (migração 0064): avisos periódicos que já saíram ("verificador:…",
 * "feedbacks:…", ver server/avisosDoAdmin.ts) e itens do verificador ignorados
 * ("ignorado:<marca>", ver server/verificador.ts). `enviadoEm` = quando a marca foi feita.
 */
export const avisosDoAdmin = pgTable("avisosDoAdmin", {
  chave: varchar("chave", { length: 64 }).primaryKey(),
  enviadoEm: timestamp("enviadoEm", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
});

/**
 * Agendamentos.
 */
export const appointments = pgTable("appointments", {
  id: serial("id").primaryKey(),
  therapistId: integer("therapistId").notNull(),
  patientId: integer("patientId").notNull(),
  scheduledAt: timestamp("scheduledAt", { withTimezone: true, mode: "date" }).notNull(),
  duration: integer("duration").default(60).notNull(), // em minutos
  status: appointmentStatusEnum("status").default("scheduled").notNull(),
  confirmedAt: timestamp("confirmedAt", { withTimezone: true, mode: "date" }), // presença confirmada pelo paciente
  /**
   * Código aleatório que entra no nome da sala de vídeo (apt<id>-<roomToken>),
   * para o link ser IMPOSSÍVEL de adivinhar. Antes a sala era `sala-apt<id>`
   * (sequencial): dava para enumerar sala-apt1, sala-apt2... e cair numa consulta
   * clínica. Com o token, só
   * entra quem tem o link exato — o modelo do Zoom/Meet.
   */
  roomToken: varchar("roomToken", { length: 32 }),
  notes: text("notes"),
  /** Valor da consulta em CENTAVOS (ver shared/dinheiro.ts). Nasce do preço
   *  padrão da psicóloga; nulo = sem valor definido. */
  price: integer("price"),
  /** Se já foi paga. paidAt guarda quando foi marcada como paga (registro). */
  paid: boolean("paid").default(false).notNull(),
  paidAt: timestamp("paidAt", { withTimezone: true, mode: "date" }),
  /** Usuário autenticado que registrou a última alteração do pagamento. */
  paymentUpdatedBy: integer("paymentUpdatedBy").references(() => users.id, { onDelete: "set null" }),
  /** O paciente tocou em "Já paguei" (migração 0042). Só vira `paid` quando a
   *  psicóloga confirma; "Não recebi" volta para nulo. */
  pagamentoInformadoEm: timestamp("pagamentoInformadoEm", { withTimezone: true, mode: "date" }),
  /** Última remarcação (migração 0058): o lembrete vale para o horário atual, e a
   *  remarcação tem aviso próprio ao paciente. */
  remarcadaEm: timestamp("remarcadaEm", { withTimezone: true, mode: "date" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" })
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull(),
});

export type Appointment = typeof appointments.$inferSelect;
export type InsertAppointment = typeof appointments.$inferInsert;

/**
 * Pacientes EXTRAS de uma consulta (chamada em grupo: casal; pais + criança),
 * além do principal (appointments.patientId). Migração 0039. A sessão continua
 * registrada no prontuário do paciente principal.
 */
export const appointmentParticipants = pgTable(
  "appointmentParticipants",
  {
    id: serial("id").primaryKey(),
    appointmentId: integer("appointmentId")
      .notNull()
      .references(() => appointments.id, { onDelete: "cascade" }),
    patientId: integer("patientId")
      .notNull()
      .references(() => patients.id, { onDelete: "cascade" }),
    createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("appointmentParticipants_unico").on(table.appointmentId, table.patientId),
    index("appointmentParticipants_patientId_idx").on(table.patientId),
  ],
);

/**
 * Sessões (registros de consultas realizadas).
 */
export const sessions = pgTable("sessions", {
  id: serial("id").primaryKey(),
  appointmentId: integer("appointmentId").notNull(),
  patientId: integer("patientId").notNull(),
  therapistId: integer("therapistId").notNull(),
  startedAt: timestamp("startedAt", { withTimezone: true, mode: "date" }).notNull(),
  endedAt: timestamp("endedAt", { withTimezone: true, mode: "date" }),
  clinicalNotes: text("clinicalNotes"),
  treatment: text("treatment"),
  nextSteps: text("nextSteps"),
  mood: varchar("mood", { length: 50 }),
  // Evolução estruturada SOAP (método internacional). Colunas próprias, além dos
  // campos livres acima — sessões antigas ficam sem SOAP e continuam válidas.
  subjective: text("subjective"),
  objective: text("objective"),
  assessment: text("assessment"),
  plan: text("plan"),
  /** Humor de 0 (muito mal) a 10 (muito bem), na leitura da psicóloga — o gráfico
   *  da aba "Evolução". Nulo = não avaliado (migração 0037). */
  moodScore: smallint("moodScore"),
  /** Fase do tratamento a partir desta sessão (ver FASES em shared/evolucao.ts).
   *  Nula = continua a fase anterior. */
  fase: varchar("fase", { length: 20 }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" })
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull(),
});

export type Session = typeof sessions.$inferSelect;
export type InsertSession = typeof sessions.$inferInsert;

/**
 * Documentos/arquivos dos prontuários.
 */
export const documents = pgTable("documents", {
  id: serial("id").primaryKey(),
  patientId: integer("patientId").notNull(),
  therapistId: integer("therapistId").notNull(),
  sessionId: integer("sessionId"),
  fileName: varchar("fileName", { length: 256 }).notNull(),
  fileKey: varchar("fileKey", { length: 512 }).notNull(), // S3 key
  fileUrl: text("fileUrl").notNull(),
  fileType: varchar("fileType", { length: 50 }).notNull(),
  fileSize: integer("fileSize").notNull(),
  documentType: documentTypeEnum("documentType").default("other").notNull(),
  /** Como o paciente vê este documento (migração 0050). Nulo = privado, o padrão. */
  tipoParaPaciente: varchar("tipoParaPaciente", { length: 20 }),
  compartilhadoEm: timestamp("compartilhadoEm", { withTimezone: true, mode: "date" }),
  description: text("description"),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" })
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull(),
});

export type Document = typeof documents.$inferSelect;
export type InsertDocument = typeof documents.$inferInsert;

/**
 * Chat 1:1 entre a psicóloga e cada paciente (fora da sessão). Cada mensagem
 * pertence a um "thread" identificado pelo par (therapistId, patientId).
 * `senderRole` diz de que lado veio; `readAt` marca quando o OUTRO lado leu
 * (base do indicador de não lidas). Anexo opcional no Storage (bucket documents),
 * baixado por URL assinada no servidor. Conteúdo é clínico: acesso só aos dois.
 */
export const chatMessages = pgTable(
  "chatMessages",
  {
    id: serial("id").primaryKey(),
    therapistId: integer("therapistId").notNull(),
    patientId: integer("patientId").notNull(),
    /** users.id de quem enviou (auditoria; o lado é o senderRole). */
    senderUserId: integer("senderUserId").notNull(),
    senderRole: varchar("senderRole", { length: 16 }).notNull(), // "therapist" | "patient"
    content: text("content"),
    /** Anexo opcional (path no bucket privado documents). */
    fileKey: varchar("fileKey", { length: 512 }),
    fileName: varchar("fileName", { length: 256 }),
    fileType: varchar("fileType", { length: 100 }),
    fileSize: integer("fileSize"),
    /** Quando o destinatário leu. Nulo = não lida. */
    readAt: timestamp("readAt", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    /** Editada pelo remetente (até 15 min). A tela mostra "Editada". */
    editedAt: timestamp("editedAt", { withTimezone: true, mode: "date" }),
    /** Apagada para todos (até 2 dias). O texto e o anexo são limpos na hora. */
    deletedAt: timestamp("deletedAt", { withTimezone: true, mode: "date" }),
  },
  (table) => [
    // Lista/lida por thread, em ordem cronológica.
    index("chatMessages_thread_idx").on(table.therapistId, table.patientId, table.createdAt),
  ],
);

export type ChatMessage = typeof chatMessages.$inferSelect;
export type InsertChatMessage = typeof chatMessages.$inferInsert;

// As tabelas do RAG (aiDocumentJobs e aiDocumentChunks, com embedding pgvector) saíram
// na migração 0055: a Luma não lê documentos desde 2026-10-28 e elas estavam vazias.

/**
 * Notificações/lembretes.
 */
export const notifications = pgTable("notifications", {
  id: serial("id").primaryKey(),
  appointmentId: integer("appointmentId").notNull(),
  recipientType: recipientTypeEnum("recipientType").notNull(),
  recipientEmail: varchar("recipientEmail", { length: 320 }).notNull(),
  notificationType: notificationTypeEnum("notificationType").notNull(),
  status: notificationStatusEnum("status").default("pending").notNull(),
  sentAt: timestamp("sentAt", { withTimezone: true, mode: "date" }),
  errorMessage: text("errorMessage"),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  /**
   * Quando o destinatário ocultou a notificação da sua lista. Não apaga: o
   * agendador ainda precisa "vê-la" para o dedupe, senão recriaria a
   * notificação e reenviaria o e-mail no ciclo seguinte. `list` filtra as que
   * têm este campo preenchido; os alerts (dedupe) ignoram este campo de propósito.
   */
  dismissedAt: timestamp("dismissedAt", { withTimezone: true, mode: "date" }),
});

export type Notification = typeof notifications.$inferSelect;
export type InsertNotification = typeof notifications.$inferInsert;

/**
 * Anotações da sessão salvas durante a videochamada.
 */
export const sessionNotes = pgTable("sessionNotes", {
  id: serial("id").primaryKey(),
  sessionId: integer("sessionId").notNull(),
  appointmentId: integer("appointmentId").notNull(),
  patientId: integer("patientId").notNull(),
  therapistId: integer("therapistId").notNull(),
  notes: text("notes").notNull(),
  savedAt: timestamp("savedAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" })
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull(),
});

export type SessionNote = typeof sessionNotes.$inferSelect;
export type InsertSessionNote = typeof sessionNotes.$inferInsert;

/**
 * Videochamadas (com histórico de gravações).
 */
export const videoCalls = pgTable("videoCalls", {
  id: serial("id").primaryKey(),
  sessionId: integer("sessionId"),
  appointmentId: integer("appointmentId").notNull(),
  therapistId: integer("therapistId").notNull(),
  patientId: integer("patientId").notNull(),
  roomId: varchar("roomId", { length: 256 }).notNull().unique(),
  startedAt: timestamp("startedAt", { withTimezone: true, mode: "date" }).notNull(),
  endedAt: timestamp("endedAt", { withTimezone: true, mode: "date" }),
  duration: integer("duration"), // em segundos
  recordingUrl: text("recordingUrl"),
  status: videoCallStatusEnum("status").default("waiting").notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
});

export type VideoCall = typeof videoCalls.$inferSelect;
export type InsertVideoCall = typeof videoCalls.$inferInsert;

/**
 * Conversas do agente. O escopo clínico é explícito: uma conversa de paciente
 * ou terapeuta nunca deve ser recuperada apenas pelo id sem validar o usuário.
 */
export const aiConversations = pgTable(
  "aiConversations",
  {
    id: serial("id").primaryKey(),
    userId: integer("userId").notNull(),
    therapistId: integer("therapistId"),
    patientId: integer("patientId"),
    status: aiConversationStatusEnum("status").default("active").notNull(),
    title: varchar("title", { length: 160 }),
    model: varchar("model", { length: 128 }),
    /** Chave do primeiro envio; evita conversas duplicadas após timeout/retry. */
    clientRequestId: varchar("clientRequestId", { length: 80 }),
    lastMessageAt: timestamp("lastMessageAt", { withTimezone: true, mode: "date" }),
    retentionExpiresAt: timestamp("retentionExpiresAt", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => ({
    userStatusIdx: index("ai_conversations_user_status_idx").on(table.userId, table.status),
    clinicalScopeIdx: index("ai_conversations_clinical_scope_idx").on(
      table.therapistId,
      table.patientId,
      table.updatedAt,
    ),
    clientRequestIdx: uniqueIndex("ai_conversations_user_request_idx").on(
      table.userId,
      table.clientRequestId,
    ),
  }),
);
export type AiConversation = typeof aiConversations.$inferSelect;
export type InsertAiConversation = typeof aiConversations.$inferInsert;

/** Mensagens do histórico. Conteúdo nunca deve conter segredos em metadata. */
export const aiMessages = pgTable(
  "aiMessages",
  {
    id: serial("id").primaryKey(),
    conversationId: integer("conversationId").notNull(),
    role: aiMessageRoleEnum("role").notNull(),
    content: text("content").notNull(),
    contentRedacted: boolean("contentRedacted").default(false).notNull(),
    providerMessageId: varchar("providerMessageId", { length: 256 }),
    /** Chave do envio originada no cliente; evita duplicação em retries. */
    clientRequestId: varchar("clientRequestId", { length: 80 }),
    tokenCount: integer("tokenCount"),
    createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => ({
    conversationCreatedIdx: index("ai_messages_conversation_created_idx").on(
      table.conversationId,
      table.createdAt,
    ),
    clientRequestIdx: uniqueIndex("ai_messages_conversation_request_idx").on(
      table.conversationId,
      table.clientRequestId,
    ),
  }),
);
export type AiMessage = typeof aiMessages.$inferSelect;
export type InsertAiMessage = typeof aiMessages.$inferInsert;

/** Avaliações profissionais das respostas, sem copiar prompt ou prontuário. */
export const aiMessageFeedback = pgTable(
  "aiMessageFeedback",
  {
    id: serial("id").primaryKey(),
    messageId: integer("messageId").notNull(),
    userId: integer("userId").notNull(),
    rating: aiFeedbackRatingEnum("rating").notNull(),
    reason: varchar("reason", { length: 80 }),
    comment: varchar("comment", { length: 500 }),
    createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => ({
    messageUserUnique: uniqueIndex("ai_message_feedback_message_user_unique").on(
      table.messageId,
      table.userId,
    ),
    userCreatedIdx: index("ai_message_feedback_user_created_idx").on(
      table.userId,
      table.createdAt,
    ),
  }),
);
export type AiMessageFeedback = typeof aiMessageFeedback.$inferSelect;
export type InsertAiMessageFeedback = typeof aiMessageFeedback.$inferInsert;

/** Memórias duráveis e minimizadas, sempre vinculadas a um escopo explícito. */
export const aiMemories = pgTable(
  "aiMemories",
  {
    id: serial("id").primaryKey(),
    scope: aiMemoryScopeEnum("scope").notNull(),
    memoryType: aiMemoryTypeEnum("memoryType").notNull(),
    userId: integer("userId").notNull(),
    therapistId: integer("therapistId"),
    patientId: integer("patientId"),
    content: text("content").notNull(),
    sourceConversationId: integer("sourceConversationId"),
    status: aiMemoryStatusEnum("status").default("active").notNull(),
    importance: integer("importance").default(50).notNull(),
    expiresAt: timestamp("expiresAt", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => ({
    userStatusIdx: index("ai_memories_user_status_idx").on(table.userId, table.status),
    scopeLookupIdx: index("ai_memories_scope_lookup_idx").on(
      table.scope,
      table.therapistId,
      table.patientId,
      table.status,
    ),
  }),
);
export type AiMemory = typeof aiMemories.$inferSelect;
export type InsertAiMemory = typeof aiMemories.$inferInsert;

/** Auditoria sem guardar o prompt/resposta integral por padrão. */
export const aiAuditEvents = pgTable(
  "aiAuditEvents",
  {
    id: serial("id").primaryKey(),
    userId: integer("userId").notNull(),
    conversationId: integer("conversationId"),
    action: varchar("action", { length: 64 }).notNull(),
    resourceType: varchar("resourceType", { length: 64 }),
    resourceId: integer("resourceId"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  },
  (table) => ({
    userCreatedIdx: index("ai_audit_events_user_created_idx").on(table.userId, table.createdAt),
    conversationIdx: index("ai_audit_events_conversation_idx").on(table.conversationId),
  }),
);
export type AiAuditEvent = typeof aiAuditEvents.$inferSelect;
export type InsertAiAuditEvent = typeof aiAuditEvents.$inferInsert;

// ── Relations ─────────────────────────────────────────────────────────────────
export const usersRelations = relations(users, ({ one }) => ({
  therapist: one(therapists, {
    fields: [users.id],
    references: [therapists.userId],
  }),
}));

export const therapistsRelations = relations(therapists, ({ one, many }) => ({
  user: one(users, {
    fields: [therapists.userId],
    references: [users.id],
  }),
  patients: many(patients),
  appointments: many(appointments),
  sessions: many(sessions),
  documents: many(documents),
  videoCalls: many(videoCalls),
}));

export const patientsRelations = relations(patients, ({ one, many }) => ({
  therapist: one(therapists, {
    fields: [patients.therapistId],
    references: [therapists.id],
  }),
  appointments: many(appointments),
  sessions: many(sessions),
  documents: many(documents),
  videoCalls: many(videoCalls),
}));

export const appointmentsRelations = relations(appointments, ({ one, many }) => ({
  therapist: one(therapists, {
    fields: [appointments.therapistId],
    references: [therapists.id],
  }),
  patient: one(patients, {
    fields: [appointments.patientId],
    references: [patients.id],
  }),
  session: one(sessions),
  videoCall: one(videoCalls),
  notifications: many(notifications),
}));

export const sessionsRelations = relations(sessions, ({ one, many }) => ({
  appointment: one(appointments, {
    fields: [sessions.appointmentId],
    references: [appointments.id],
  }),
  patient: one(patients, {
    fields: [sessions.patientId],
    references: [patients.id],
  }),
  therapist: one(therapists, {
    fields: [sessions.therapistId],
    references: [therapists.id],
  }),
  documents: many(documents),
  videoCall: one(videoCalls),
}));

export const documentsRelations = relations(documents, ({ one }) => ({
  patient: one(patients, {
    fields: [documents.patientId],
    references: [patients.id],
  }),
  therapist: one(therapists, {
    fields: [documents.therapistId],
    references: [therapists.id],
  }),
  session: one(sessions, {
    fields: [documents.sessionId],
    references: [sessions.id],
  }),
}));

export const videoCallsRelations = relations(videoCalls, ({ one }) => ({
  appointment: one(appointments, {
    fields: [videoCalls.appointmentId],
    references: [appointments.id],
  }),
  session: one(sessions, {
    fields: [videoCalls.sessionId],
    references: [sessions.id],
  }),
  therapist: one(therapists, {
    fields: [videoCalls.therapistId],
    references: [therapists.id],
  }),
  patient: one(patients, {
    fields: [videoCalls.patientId],
    references: [patients.id],
  }),
}));

export const notificationsRelations = relations(notifications, ({ one }) => ({
  appointment: one(appointments, {
    fields: [notifications.appointmentId],
    references: [appointments.id],
  }),
}));
