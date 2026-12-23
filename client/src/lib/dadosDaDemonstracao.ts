/**
 * Dados FICTÍCIOS da demonstração (lib/demonstracao.ts). Pessoas, telefones e
 * e-mails inventados; datas calculadas a partir de hoje, para a agenda sempre
 * parecer atual. Cada valor é tipado com a saída real da rota: se o servidor
 * mudar o formato, o typecheck acusa aqui.
 */
import type { RouterOutputs } from "./trpc";
import { prontuarioDeExemplo } from "./prontuarioExemplo";
import { planoEfetivo, valorDoPlano } from "@shared/precos";
import { avisosComPadrao } from "@shared/avisosPorEmail";
import { origemDeIndicacao } from "@shared/indicacao";

type O = RouterOutputs;
const DIA = 86_400_000;

/** Hoje + N dias, na hora dada (horário do aparelho). */
function dia(n: number, hora: number, minuto = 0): Date {
  const d = new Date(Date.now() + n * DIA);
  d.setHours(hora, minuto, 0, 0);
  return d;
}

const ID_PSICOLOGA = 9001;
const ID_USUARIA = 9000;

const PACIENTES = [
  { id: 101, firstName: "Ana Beatriz", lastName: "Rocha", phone: "(81) 90000-1001", status: "active", desde: 120 },
  { id: 102, firstName: "Carlos", lastName: "Menezes", phone: "(81) 90000-1002", status: "active", desde: 75 },
  { id: 103, firstName: "Juliana", lastName: "Prates", phone: "(81) 90000-1003", status: "active", desde: 40 },
  { id: 104, firstName: "Marcos", lastName: "Vieira", phone: "(81) 90000-1004", status: "active", desde: 20 },
  { id: 105, firstName: "Helena", lastName: "Duarte", phone: "(81) 90000-1005", status: "pending", desde: 3 },
] as const;

/**
 * O que muda de um paciente para outro. Ana Beatriz usa o prontuário de exemplo
 * inteiro; os outros têm demanda, anotações e documentos próprios, para a
 * demonstração não mostrar o mesmo prontuário em todo mundo.
 */
type Historia = {
  dateOfBirth: Date | null;
  initialDemand: string | null;
  therapeuticGoals: string | null;
  medicalHistory: string | null;
  profissao: string | null;
  queixaPrincipal: string | null;
  /** Avaliação da demanda e TCLE ainda por fazer (o aviso de pendência do prontuário). */
  semAvaliacao?: boolean;
  /** Anotações das sessões, da mais recente para a primeira. */
  notas: string[];
  documentos: string[];
};

const HISTORIAS: Record<number, Historia | undefined> = {
  102: {
    dateOfBirth: new Date("1979-08-22T12:00:00Z"),
    initialDemand: "Luto pela perda do pai há seis meses; dificuldade de retomar a rotina.",
    therapeuticGoals: "Elaborar o luto e voltar às atividades que deixou de lado.",
    medicalHistory: "Hipertensão controlada.",
    profissao: "Professor",
    queixaPrincipal: "Tristeza e cansaço desde a morte do pai.",
    notas: [
      "Voltou a correr aos sábados. Falou do pai com saudade, sem o peso de antes.",
      "Trouxe fotos da família. Trabalhamos as lembranças boas.",
      "Retomou o contato com o irmão. Combinado escrever uma carta ao pai.",
      "Psicoeducação sobre o luto. Sono irregular.",
      "Primeira sessão: relata tristeza e afastamento dos amigos.",
    ],
    documentos: ["Declaração de comparecimento.pdf"],
  },
  103: {
    dateOfBirth: new Date("1997-02-14T12:00:00Z"),
    initialDemand: "Dificuldade de se posicionar no relacionamento e no trabalho.",
    therapeuticGoals: "Comunicação assertiva e fortalecimento da autoestima.",
    medicalHistory: null,
    profissao: "Designer",
    queixaPrincipal: "Sente que sempre cede para evitar conflito.",
    notas: [
      "Ensaio de conversa difícil com a chefe. Saiu confiante.",
      "Identificou situações em que cede por medo de desagradar.",
      "Registro de situações da semana. Boa adesão.",
      "Primeira sessão: conta que evita conflitos a qualquer custo.",
    ],
    documentos: [],
  },
  104: {
    dateOfBirth: new Date("1988-11-03T12:00:00Z"),
    initialDemand: null,
    therapeuticGoals: null,
    medicalHistory: null,
    profissao: "Engenheiro",
    queixaPrincipal: null,
    semAvaliacao: true,
    notas: ["Primeira sessão: veio por indicação da esposa. Avaliação em andamento."],
    documentos: [],
  },
  105: {
    dateOfBirth: null,
    initialDemand: null,
    therapeuticGoals: null,
    medicalHistory: null,
    profissao: null,
    queixaPrincipal: null,
    semAvaliacao: true,
    notas: [],
    documentos: [],
  },
};

function paciente(p: (typeof PACIENTES)[number]): O["patients"]["get"] {
  const base = prontuarioDeExemplo().paciente;
  const h = HISTORIAS[p.id];
  const propria = h
    ? {
        dateOfBirth: h.dateOfBirth,
        initialDemand: h.initialDemand,
        therapeuticGoals: h.therapeuticGoals,
        medicalHistory: h.medicalHistory,
        anamnesis: h.profissao ? { ...base.anamnesis, profissao: h.profissao, queixaPrincipal: h.queixaPrincipal ?? "" } : null,
        tcle: h.semAvaliacao ? null : base.tcle,
        tcleSignedAt: h.semAvaliacao ? null : dia(-p.desde, 10),
        emergencyContact: null,
        emergencyPhone: null,
        address: null,
      }
    : {};
  return {
    ...(base as unknown as NonNullable<O["patients"]["get"]>),
    ...propria,
    id: p.id,
    therapistId: ID_PSICOLOGA,
    firstName: p.firstName,
    lastName: p.lastName,
    email: `${p.firstName.split(" ")[0].toLowerCase()}@exemplo.com`,
    phone: p.phone,
    status: p.status,
    createdAt: dia(-p.desde, 10),
    updatedAt: dia(-1, 10),
  } as NonNullable<O["patients"]["get"]>;
}

let proximoId = 5000;
function consulta(patientId: number, quando: Date, extra: Partial<O["appointments"]["list"][number]> = {}): O["appointments"]["list"][number] {
  const passou = quando.getTime() < Date.now();
  return {
    id: proximoId++,
    therapistId: ID_PSICOLOGA,
    patientId,
    scheduledAt: quando,
    duration: 50,
    status: passou ? "completed" : "scheduled",
    notes: null,
    price: 15_000,
    paid: passou,
    paidAt: passou ? quando : null,
    roomToken: "demonstracao",
    confirmedAt: passou ? quando : null,
    pagamentoInformadoEm: null,
    remarcadaEm: null,
    createdAt: dia(-30, 9),
    updatedAt: quando,
    paymentUpdatedBy: null,
    paymentUpdatedByName: null,
    ...extra,
  };
}

/** A agenda é montada uma vez por carregamento (ids estáveis enquanto a pessoa navega). */
let agendaMontada: O["appointments"]["list"] | null = null;
function agenda(): O["appointments"]["list"] {
  if (agendaMontada) return agendaMontada;
  const lista: O["appointments"]["list"] = [];
  // Histórico semanal de quem já está em atendimento.
  PACIENTES.slice(0, 4).forEach((p, i) => {
    for (let semana = Math.floor(p.desde / 7); semana >= 1; semana--) {
      lista.push(consulta(p.id, dia(-semana * 7 + i, 9 + i * 2)));
    }
  });
  // Hoje e os próximos dias.
  lista.push(consulta(101, dia(0, 14), { confirmedAt: dia(-1, 20) }));
  lista.push(consulta(102, dia(0, 16)));
  lista.push(consulta(103, dia(1, 10), { confirmedAt: dia(0, 8) }));
  lista.push(consulta(104, dia(2, 18)));
  lista.push(consulta(105, dia(3, 15)));
  lista.push(consulta(101, dia(7, 14)));
  // Uma que ficou sem pagar e uma em que o paciente avisou o Pix.
  lista.push(consulta(102, dia(-5, 16), { paid: false, paidAt: null }));
  lista.push(consulta(103, dia(-3, 10), { paid: false, paidAt: null, pagamentoInformadoEm: dia(-2, 19) }));
  // Uma desmarcada na semana que vem (a lista de espera tem quem queira o horário).
  lista.push(consulta(104, dia(6, 10), { status: "cancelled", confirmedAt: null }));
  agendaMontada = lista.sort((a, b) => +new Date(a.scheduledAt) - +new Date(b.scheduledAt));
  return agendaMontada;
}

const usuaria: NonNullable<O["auth"]["me"]> = {
  id: ID_USUARIA,
  name: "Camila Andrade",
  email: "demonstracao@exemplo.com",
  loginMethod: "demonstracao",
  role: "therapist",
  createdAt: dia(-150, 9),
  lastSignedIn: dia(0, 8),
  aparelhoVerificado: true,
  cadastroPendente: false,
};

type Mensagem = O["chat"]["messages"]["messages"][number];

/** Mensagens fictícias (da mais antiga para a mais recente), só de quem já está em atendimento. */
const CONVERSAS: Record<number, Array<{ de: "therapist" | "patient"; texto: string; dia: number; hora: number }>> = {
  101: [
    { de: "therapist", texto: "Oi, Ana! Lembrete da nossa sessão de hoje às 14h. O link está na sua agenda.", dia: 0, hora: 9 },
    { de: "patient", texto: "Oi! Estarei lá. Posso mandar o registro de sono da semana antes?", dia: 0, hora: 9 },
    { de: "therapist", texto: "Pode sim, pode mandar por aqui mesmo.", dia: 0, hora: 10 },
    { de: "patient", texto: "Obrigada! Até mais tarde.", dia: 0, hora: 10 },
  ],
  103: [
    { de: "patient", texto: "Consigo trocar a sessão de amanhã para mais cedo?", dia: -1, hora: 18 },
    { de: "therapist", texto: "Consegue! Combinado às 10h, te espero.", dia: -1, hora: 19 },
  ],
};

function mensagensDe(patientId: number): Mensagem[] {
  return (CONVERSAS[patientId] ?? []).map((m, i) => {
    const quando = dia(m.dia, m.hora, i * 7);
    return {
      id: patientId * 100 + i,
      therapistId: ID_PSICOLOGA,
      patientId,
      senderUserId: m.de === "therapist" ? ID_USUARIA : patientId,
      senderRole: m.de,
      content: m.texto,
      fileKey: null,
      fileName: null,
      fileType: null,
      fileSize: null,
      readAt: quando,
      createdAt: quando,
      editedAt: null,
      deletedAt: null,
    };
  });
}

export function respostaDaDemonstracao(caminho: string, entrada: unknown): unknown {
  const e = (entrada ?? {}) as Record<string, unknown>;
  const exemplo = prontuarioDeExemplo();
  const pacienteDoId = (id: unknown) => PACIENTES.find((p) => p.id === Number(id));

  switch (caminho) {
    case "auth.me":
      return usuaria;
    case "therapists.me":
      return {
        id: ID_PSICOLOGA,
        userId: ID_USUARIA,
        crp: "02/00000",
        specialties: "Terapia Cognitivo-Comportamental",
        bio: "Psicóloga clínica. Atendimento online de adultos.",
        phone: "(81) 90000-0000",
        sessionPrice: 15_000,
        formacao: null,
        publicoAtendido: null,
        photoKey: null,
        noteTemplates: null,
        prontuarioModel: null,
        prontuarioModelName: null,
        contratoModelo: null,
        contratoModeloNome: null,
        pixTipo: "email",
        pixChave: "pix@exemplo.com",
        pixCidade: "RECIFE",
        cpf: null,
        endereco: null,
        naBusca: true,
        abordagem: "Terapia Cognitivo-Comportamental",
        modalidade: "online",
        cidade: "Recife",
        uf: "PE",
        genero: "feminino",
        createdAt: dia(-150, 9),
        updatedAt: dia(-1, 9),
      } satisfies O["therapists"]["me"];
    case "patients.list":
      return PACIENTES.map((p) => {
        const { id, firstName, lastName, email, phone, status, createdAt } = paciente(p)!;
        // Um prontuário com pendência, para o aviso aparecer como apareceria de verdade.
        const pendencias = p.id === 104 ? ["avaliação da demanda inicial", "TCLE assinado"] : [];
        return { id, firstName, lastName, email, phone, status, createdAt, vinculoRecusadoEm: null, pendencias };
      }) satisfies O["patients"]["list"];
    case "patients.get": {
      const p = pacienteDoId(e.id);
      return p ? paciente(p) : null;
    }
    case "patients.fotos":
      return {} as O["patients"]["fotos"];
    case "appointments.list":
      return agenda();
    case "appointments.pagamentosInformados":
      return agenda()
        .filter((a) => a.pagamentoInformadoEm && !a.paid)
        .map((a) => ({ id: a.id, patientId: a.patientId, scheduledAt: a.scheduledAt, price: a.price, pagamentoInformadoEm: a.pagamentoInformadoEm }));
    case "appointments.participantes":
      return [];
    case "sessions.getByPatient": {
      const h = HISTORIAS[Number(e.patientId)];
      const modelo = exemplo.sessoes[exemplo.sessoes.length - 1];
      const sessoes = h
        ? h.notas.map((texto, i) => {
            const quando = dia(-7 * (i + 1), 14);
            return { ...modelo, id: Number(e.patientId) * 100 + i, clinicalNotes: texto, subjective: null, objective: null, assessment: null, plan: null, mood: null, moodScore: Math.max(3, 7 - i), fase: null, startedAt: quando, createdAt: quando, updatedAt: quando };
          })
        : exemplo.sessoes;
      return sessoes.map((s) => ({ ...s, patientId: Number(e.patientId) })) as unknown as O["sessions"]["getByPatient"];
    }
    case "sessions.list":
      return [];
    case "documents.getByPatient": {
      const h = HISTORIAS[Number(e.patientId)];
      const documentos = h
        ? h.documentos.map((nome, i) => ({ ...exemplo.documentos[0], id: -(Number(e.patientId) * 10 + i), fileName: nome }))
        : exemplo.documentos;
      return documentos.map((d) => ({ ...d, patientId: Number(e.patientId) })) as unknown as O["documents"]["getByPatient"];
    }
    // Sem esta resposta a Agenda inteira quebrava na demonstração (19/11 a 25/11/2026).
    case "ferias.listar":
      return [] satisfies O["ferias"]["listar"];
    // "Gerar arquivo do mês" (Financeiro) também quebrava sem resposta. As consultas pagas da
    // agenda fictícia, sem CPF: a tela mostra onde completar, como mostraria de verdade.
    case "appointments.recibosParaReceitaSaude":
      return agenda()
        .filter((a) => a.paid && (a.price ?? 0) > 0 && new Date(a.scheduledAt).getFullYear() === Number(e.ano))
        .map((a) => {
          const p = pacienteDoId(a.patientId)!;
          return {
            id: a.id,
            scheduledAt: a.scheduledAt,
            status: a.status,
            price: a.price,
            paidAt: a.paidAt,
            pagamentoInformadoEm: a.pagamentoInformadoEm,
            patientId: p.id,
            firstName: p.firstName,
            lastName: p.lastName,
            cpf: null,
            dateOfBirth: null,
            guardianName: null,
          };
        }) satisfies O["appointments"]["recibosParaReceitaSaude"];
    // "Indique uma colega": sem isto o link aparecia vazio.
    case "indicacao.minha":
      return { origem: origemDeIndicacao(ID_USUARIA), contagem: { criaram: 0, assinaram: 0 } } satisfies O["indicacao"]["minha"];
    case "listaDeEspera.listar":
      return [
        { patientId: 105, firstName: "Helena", lastName: "Duarte", phone: "(81) 90000-1005", diasDaSemana: [], periodos: ["manha"], observacao: "Prefere online", createdAt: dia(-3, 9) },
      ] satisfies O["listaDeEspera"]["listar"];
    // Busca de psicólogas: perfil ligado, um pedido esperando, um convite e dois horários
    // livres (sem eles, não dá para convidar ninguém do mural da Rede).
    case "conhecer.minhaVitrine":
      return {
        id: ID_PSICOLOGA,
        naBusca: true,
        abordagem: "Terapia Cognitivo-Comportamental",
        modalidade: "online",
        cidade: "Recife",
        uf: "PE",
        falta: [],
        horarios: [
          { id: 1, inicio: dia(2, 9), duracao: 20, pedido: "pendente" },
          { id: 2, inicio: dia(3, 18), duracao: 20, pedido: "convite" },
          { id: 3, inicio: dia(4, 10), duracao: 20, pedido: null },
          { id: 4, inicio: dia(5, 15), duracao: 20, pedido: null },
        ],
      } satisfies O["conhecer"]["minhaVitrine"];
    case "conhecer.pedidosRecebidos":
      return [
        {
          id: 1,
          inicio: dia(2, 9),
          duracao: 20,
          status: "pendente",
          mensagem: null,
          createdAt: dia(0, 8),
          patientId: null,
          nome: "Rafael Lima",
          cidade: "Olinda",
          uf: "PE",
          modalidade: "online",
          idade: 29,
          oQueProcura: "Ando com muita ansiedade antes das reuniões do trabalho e queria entender o porquê.",
        },
      ] satisfies O["conhecer"]["pedidosRecebidos"];
    // Rede: duas pessoas no mural, uma já convidada.
    case "conhecer.mural":
      return {
        total: 2,
        temMais: false,
        itens: [
          { id: 501, primeiroNome: "Larissa", idade: 27, cidade: "Recife", uf: "PE", modalidade: "online", oQueProcura: "Tenho tido crises de ansiedade antes de provas e queria aprender a lidar com isso.", atualizadoEm: dia(-1, 10), convidado: false },
          { id: 502, primeiroNome: "Marcos", idade: 41, cidade: "Olinda", uf: "PE", modalidade: "ambos", oQueProcura: null, atualizadoEm: dia(-3, 9), convidado: true },
        ],
      } satisfies O["conhecer"]["mural"];
    case "conhecer.convitesEnviados":
      return [
        { id: 2, inicio: dia(3, 18), duracao: 20, status: "pendente", createdAt: dia(-1, 9), primeiroNome: "Marcos" },
      ] satisfies O["conhecer"]["convitesEnviados"];
    case "assinatura.minha": {
      // Plano Voz em teste, com tudo liberado: mostra o que ela teria nos 14 dias.
      const plano = planoEfetivo("max", PACIENTES.length);
      return {
        isento: false,
        cortesia: false,
        pacientes: PACIENTES.length,
        plano,
        planoEscolhido: "max",
        situacao: { liberado: true, motivo: "teste", ate: dia(9, 23, 59), diasRestantes: 9 },
        ciclo: "mensal",
        fundador: false,
        diaVencimento: null,
        valorCombinado: null,
        valorCentavos: valorDoPlano(PACIENTES.length, "max", { fundador: false, ciclo: "mensal" }),
        lumaHoje: 0,
        lumaLimite: plano.perguntasLumaPorDia,
        anexoMaxMb: plano.anexoMaxMb,
        // O relatório da clínica (Canto e Coro) fica de fora: sem dados de equipe para mostrar.
        recursos: { lumaNoProntuario: true, relatorioDeGestao: false },
      } satisfies O["assinatura"]["minha"];
    }
    case "me.avisosPorEmail":
      return avisosComPadrao(null) satisfies O["me"]["avisosPorEmail"];
    case "ai.resumoDoVigia":
      return { perguntas: 14, porTipo: [{ tipo: "name", perguntas: 12 }, { tipo: "cpf", perguntas: 1 }, { tipo: "phone", perguntas: 2 }] } satisfies O["ai"]["resumoDoVigia"];
    case "me.contato":
      return { email: usuaria.email ?? "", phone: "(81) 90000-0000" } satisfies O["me"]["contato"];
    case "ai.history":
      // A Luma lê `messages` direto: com [] a tela quebrava ao escolher o paciente.
      return { conversationId: undefined, messages: [] } satisfies O["ai"]["history"];
    case "chat.threads":
      return PACIENTES.map((p) => {
        const ultima = mensagensDe(p.id).at(-1);
        return {
          patientId: p.id,
          firstName: p.firstName,
          lastName: p.lastName,
          unread: 0,
          lastAt: ultima ? ultima.createdAt.toISOString() : null,
          preview: ultima?.content ?? "",
          lastFromMe: ultima?.senderRole === "therapist",
        };
      }).sort((a, b) => (b.lastAt ?? "").localeCompare(a.lastAt ?? "")) satisfies O["chat"]["threads"];
    case "chat.messages":
      return { role: "therapist", messages: mensagensDe(Number(e.patientId)) } satisfies O["chat"]["messages"];
    case "chat.limiteDeAnexo":
      return { maxMb: planoEfetivo("max", PACIENTES.length).anexoMaxMb ?? 20 } satisfies O["chat"]["limiteDeAnexo"];
    case "noteTemplates.getModelo":
      return { nome: null, temModelo: false } satisfies O["noteTemplates"]["getModelo"];
    case "noteTemplates.getContrato":
      return { texto: null, nome: null, crp: "02/00000", pixChave: "pix@exemplo.com" } satisfies O["noteTemplates"]["getContrato"];
    // Telas do paciente, se a pessoa digitar o endereço: vazias, sem quebrar.
    case "me.pixDaPsicologa":
      return { codigo: null } satisfies O["me"]["pixDaPsicologa"];
    case "notifications.list":
    case "patients.vinculosRecusados":
    case "noteTemplates.list":
    case "sessionNotes.getByAppointment":
    case "videoCalls.getByPatient":
    case "aparelho.listar":
    case "aparelho.sessoes":
    case "me.appointments":
    case "me.documentos":
    case "me.notifications":
      return [];
    case "chat.unreadCount":
      return 0;
    case "chat.typingStatus":
      return { typing: false };
    default:
      // Rota que a demonstração não conhece: a tela trata como "sem dados".
      if (import.meta.env.DEV) console.info("[demonstração] sem dados para", caminho);
      return null;
  }
}
