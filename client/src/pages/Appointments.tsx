import { useState, useEffect, useRef } from "react";
import { urlDaSala } from "@/lib/sala";
import { HorarioLivre, ListaDeEspera } from "@/components/ListaDeEspera";
import { LembretesDoDia } from "@/components/LembretesDoDia";
import { FeriasDaAgenda } from "@/components/FeriasDaAgenda";
import { querEsteHorario } from "@shared/listaDeEspera";
import { numeroDoWhatsApp } from "@shared/telefone";
import DashboardLayout from "@/components/DashboardLayout";
import { trpc } from "@/lib/trpc";
import { formatarData, formatarHora, instanteEmBrasilia, partesEmBrasilia } from "@shared/datas";
import { intervalo, dentroDoIntervalo, type Periodo } from "@/lib/periodo";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "sonner";
import { useLocation, useSearch } from "wouter";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Plus, Calendar, Clock, CheckCircle, XCircle, Copy, ExternalLink, CreditCard, Table as TableIcon, CalendarDays, Filter, Loader2, Pencil, RotateCcw, Search, ChevronLeft, ChevronRight, Hourglass, UserX } from "lucide-react";
import { useAuth } from "@/_core/hooks/useAuth";
import { WhatsAppIcon } from "@/components/WhatsAppIcon";
import { CalendarioAgenda } from "@/components/CalendarioAgenda";
import AddToCalendar from "@/components/AddToCalendar";
import { AvatarDaPessoa } from "@/components/AvatarDaPessoa";
import { MAX_PARTICIPANTES_EXTRAS } from "@shared/chamadaEmGrupo";
import { aguardandoDesfecho, contagemDeConsultas, horarioJaPassou, jaComecou, pagamentoNaAgenda, type PagamentoNaAgenda } from "@shared/situacaoDaConsulta";
import { reaisParaCentavos, centavosParaInput, formatarBRL } from "@shared/dinheiro";
import { ajudaDoValorDaConsulta, valorInicialDaConsulta } from "@shared/valorDaConsulta";
import { errosDaNovaConsulta, temErro } from "@shared/validacaoDosFormularios";
import { AvisoDeValorAlto, useConferirValor } from "@/components/ConferirValor";
import { PedidosParaConhecer } from "@/components/PedidosParaConhecer";

type Status = "scheduled" | "completed" | "cancelled" | "no_show";
type FiltroSituacao = "todas" | "scheduled" | "aConfirmar" | "semDesfecho" | "completed" | "cancelled";

/** O título da lista acompanha o filtro (antes era sempre "Consultas Agendadas"). */
const TITULO_DA_LISTA: Record<FiltroSituacao, string> = {
  todas: "Consultas",
  scheduled: "Consultas agendadas",
  aConfirmar: "Consultas a confirmar",
  semDesfecho: "Consultas aguardando desfecho",
  completed: "Consultas realizadas",
  cancelled: "Consultas canceladas",
};

/**
 * Selo de pagamento. Cancelada ou falta sem pagamento não é "pendente" (não entra
 * no a receber); sem valor não tem o que marcar (shared/situacaoDaConsulta).
 */
const SELO_DE_PAGAMENTO: Record<Exclude<PagamentoNaAgenda, "sem_valor" | "cancelada">, { rotulo: string; acao: string; cor: string }> = {
  pago: { rotulo: "Pago", acao: "alterar", cor: "bg-green-100 text-green-800 hover:bg-green-200" },
  pendente: { rotulo: "Pagamento pendente", acao: "alterar", cor: "bg-yellow-100 text-yellow-800 hover:bg-yellow-200" },
  nao_cobrada: { rotulo: "Falta não cobrada", acao: "registrar pagamento", cor: "bg-muted text-muted-foreground hover:bg-muted/70" },
  pago_sem_valor: { rotulo: "Pago sem valor", acao: "desfazer", cor: "bg-amber-100 text-amber-900 hover:bg-amber-200" },
  // Cancelada não recebe pagamento; a paga antes de cancelar só registra a devolução.
  cancelada_paga: { rotulo: "Paga antes do cancelamento", acao: "registrar devolução", cor: "bg-amber-100 text-amber-900 hover:bg-amber-200" },
};

const PERIODOS: { valor: Periodo | "todas"; rotulo: string }[] = [
  { valor: "semana", rotulo: "Semana" },
  { valor: "mes", rotulo: "Mês" },
  { valor: "todas", rotulo: "Todas" },
];

// O formato da sala vive em client/src/lib/sala.ts: o Dashboard monta o mesmo
// link, e duas cópias divergiriam em silêncio.
const roomUrlFor = urlDaSala;

const emptyForm = { patientId: "", date: "", time: "", duration: "60", repetir: "1", valor: "", participantes: [] as number[], jaAconteceu: false };

export default function Appointments() {
  const [, setLocation] = useLocation();
  const utils = trpc.useUtils();
  const { user } = useAuth();

  const { data: appointments = [] } = trpc.appointments.list.useQuery();
  const { data: patients = [] } = trpc.patients.list.useQuery();
  // Lista de espera: ao cancelar uma consulta futura, quem da lista quer aquele horário.
  const { data: listaDeEspera = [] } = trpc.listaDeEspera.listar.useQuery();
  // `cancelado`: só logo depois de cancelar, para a janela trazer também o aviso
  // ao paciente desmarcado (o toast com esse aviso ficaria atrás da janela).
  const [horarioLivre, setHorarioLivre] = useState<{
    quando: Date;
    patientId: number;
    cancelado?: { nome: string; href: string | null };
  } | null>(null);
  const interessadosNo = (quando: Date, patientId: number) =>
    listaDeEspera.filter((e) => e.patientId !== patientId && querEsteHorario(e, quando));
  // Fotos dos pacientes (assinadas no servidor; a URL vale 1 h).
  const { data: fotos = {} } = trpc.patients.fotos.useQuery(undefined, { staleTime: 50 * 60_000 });
  // Preço padrão da psicóloga: preenche o valor de cada consulta nova.
  const { data: therapist } = trpc.therapists.me.useQuery();

  // Consulta a destacar quando se chega pela sineta (/agendamentos?ap=<id>):
  // a notificação leva direto aqui e realça qual consulta é.
  const search = useSearch();
  const highlightId = Number(new URLSearchParams(search).get("ap")) || 0;

  useEffect(() => {
    if (!highlightId || appointments.length === 0) return;
    const el = document.querySelector(`[data-appt="${highlightId}"]`);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [highlightId, appointments.length]);

  // "Nova consulta" no Dashboard chega com ?novo=1: abre o formulário direto.
  const [isOpen, setIsOpen] = useState(() => abrirPeloLink());
  // "Agendar consulta" na lista de pacientes chega com ?paciente=<id>: o
  // formulário já abre com o paciente escolhido.
  const [formData, setFormData] = useState(() => ({ ...emptyForm, patientId: pacienteDoLink() }));
  // Aberto por link (?novo=1), o Dialog não passa pelo onOpenChange, que é quem
  // preenche o valor com o preço padrão. Este ref faz esse preenchimento uma vez,
  // quando o perfil da psicóloga (com o preço) chegar.
  const precoPendente = useRef(isOpen);
  useEffect(() => {
    if (!precoPendente.current || !therapist) return;
    precoPendente.current = false;
    setFormData((f) => ({ ...f, valor: f.valor || valorInicialDaConsulta(therapist.sessionPrice) }));
  }, [therapist]);
  const [vista, setVista] = useState<"tabela" | "calendario">("tabela");
  const [filtroPagamento, setFiltroPagamento] = useState<"todos" | "pendentes" | "pagos">("todos");
  // "aConfirmar" não é um status do banco: é uma consulta agendada cujo paciente
  // ainda não confirmou presença — que é o que a profissional quer cobrar.
  // "semDesfecho" também não: agendada cujo horário já passou sem ninguém marcar o
  // que houve. O Início e o Financeiro abrem a Agenda já nela (?situacao=semDesfecho).
  const [filtroSituacao, setFiltroSituacao] = useState<FiltroSituacao>(() =>
    new URLSearchParams(search).get("situacao") === "semDesfecho" ? "semDesfecho" : "todas",
  );
  const [filtroData, setFiltroData] = useState("");
  const [busca, setBusca] = useState("");
  // Período mostrado na tabela (setas ‹ ›, como no Financeiro). Abre em
  // "Todas"; quem quiser recorta por semana ou mês. (Também garante que a
  // consulta destacada pela sineta, ?ap=<id>, esteja na lista.)
  const [periodo, setPeriodo] = useState<Periodo | "todas">("todas");
  // Quantas semanas/meses para trás (-) ou para a frente (+) do atual.
  const [deslocamento, setDeslocamento] = useState(0);
  const [paymentUpdatingId, setPaymentUpdatingId] = useState<number | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  // Erros do formulário junto ao campo (QA de 09/12/2026): aparecem ao sair do
  // campo ou ao tentar agendar, e somem quando o diálogo fecha.
  const [tentouAgendar, setTentouAgendar] = useState(false);
  const [tocadosConsulta, setTocadosConsulta] = useState<Record<string, boolean>>({});
  useEffect(() => {
    if (!isOpen) {
      setTentouAgendar(false);
      setTocadosConsulta({});
    }
  }, [isOpen]);
  const tocarConsulta = (campo: string) =>
    setTocadosConsulta((t) => (t[campo] ? t : { ...t, [campo]: true }));
  const errosConsulta = errosDaNovaConsulta(formData);
  const erroConsulta = (campo: keyof typeof errosConsulta) =>
    tentouAgendar || tocadosConsulta[campo] ? errosConsulta[campo] : "";

  const patientOf = (patientId: number) => patients.find((pt) => pt.id === patientId);

  const patientName = (patientId: number) => {
    const p = patientOf(patientId);
    return p ? `${p.firstName} ${p.lastName}` : "Paciente";
  };

  // Monta o link wa.me que abre o WhatsApp com o número do paciente e a mensagem
  // pronta. Quem envia é a psicóloga (abre no aparelho dela) — não é automático.
  // Retorna null se o paciente não tem telefone (aí o botão fica desabilitado).
  //
  // O cancelamento também passa por aqui porque o e-mail não é confiável: o
  // remetente é de domínio gratuito e cai em spam. Um lembrete perdido é um
  // aborrecimento; um CANCELAMENTO perdido faz o paciente entrar numa sala vazia
  // esperando por uma consulta que não vai acontecer.
  const whatsappHref = (
    appt: (typeof appointments)[number],
    tipo: "lembrete" | "cancelamento" = "lembrete",
  ): string | null => {
    const numero = numeroDoWhatsApp(patientOf(appt.patientId)?.phone);
    if (!numero) return null;

    const dt = new Date(appt.scheduledAt);
    const data = formatarData(dt);
    const hora = formatarHora(dt);
    const url = `${window.location.origin}${roomUrlFor(appt.id, appt.patientId, appt.roomToken)}`;
    const primeiroNome = patientName(appt.patientId).split(" ")[0];
    const comPsi = user?.name ? ` com ${user.name}` : "";

    // No cancelamento não vai link de sala: mandar a sala de uma consulta que não
    // vai acontecer é justamente o engano que se quer evitar.
    const msg =
      tipo === "cancelamento"
        ? `Olá, ${primeiroNome}!\n\n` +
          `Preciso cancelar nossa consulta do dia ${data} às ${hora}.\n\n` +
          `Me avise um horário que funcione para você que eu remarco. Desculpe o transtorno!`
        : `Olá, ${primeiroNome}! 👋\n\n` +
          `Lembrete da sua consulta${comPsi}: ${data} às ${hora}.\n\n` +
          `No horário, é só entrar pela sala: ${url}\n\n` +
          `Qualquer dúvida, me chame por aqui.`;

    return `https://wa.me/${numero}?text=${encodeURIComponent(msg)}`;
  };

  const createAppt = trpc.appointments.create.useMutation({
    onSuccess: (data) => {
      utils.appointments.list.invalidate();
      setFormData(emptyForm);
      setIsOpen(false);
      toast.success(
        data.criadas > 1
          ? `${data.criadas} consultas agendadas, uma por semana!`
          : "Consulta agendada com sucesso!",
      );
      // Semanas que ficaram de fora, com o motivo: antes a tela dizia só o número
      // criado, e a psicóloga não sabia quais datas faltavam (item 18).
      if (data.puladas.length) {
        const lista = data.puladas
          .map((p) => `${formatarData(new Date(p.quando))} (${p.motivo === "conflito" ? "já tem consulta" : "já passou"})`)
          .join(", ");
        toast.warning(`Não agendei ${data.puladas.length === 1 ? "esta data" : "estas datas"}: ${lista}.`, { duration: 12_000 });
      }
    },
    onError: (e) => toast.error(e.message || "Erro ao agendar"),
  });

  const editarAppt = trpc.appointments.editar.useMutation({
    onSuccess: () => {
      utils.appointments.list.invalidate();
      setFormData(emptyForm);
      setEditingId(null);
      setIsOpen(false);
      toast.success("Consulta atualizada!");
    },
    onError: (e) => toast.error(e.message || "Erro ao editar"),
  });

  const updateStatus = trpc.appointments.updateStatus.useMutation({
    onSuccess: (_data, vars) => {
      utils.appointments.list.invalidate();

      if (vars.status !== "cancelled") {
        toast.success("Status atualizado");
        return;
      }

      // Cancelamento é o aviso que não pode se perder. O e-mail sai, mas pode
      // cair em spam — e aí o paciente entra numa sala vazia esperando por uma
      // consulta que não existe mais. Então oferece o WhatsApp na hora.
      //
      // Não abre sozinho de propósito: o navegador bloquearia a janela fora de
      // um clique, e a psicóloga precisa ler a mensagem antes de enviar.
      const appt = appointments.find((a) => a.id === vars.id);
      if (appt && semDesfecho(appt)) {
        toast.success("Consulta marcada como cancelada");
        return;
      }
      const href = appt ? whatsappHref(appt, "cancelamento") : null;
      // Alguém da lista de espera quer o horário: a janela "Horário livre" abre e
      // traz o aviso ao paciente cancelado no topo, em vez do toast. Uma janela
      // aberta por cima do toast tirava o clique dele, e esse aviso não pode se perder.
      if (appt) {
        const quando = new Date(appt.scheduledAt);
        if (quando > new Date() && interessadosNo(quando, appt.patientId).length) {
          setHorarioLivre({ quando, patientId: appt.patientId, cancelado: { nome: patientName(appt.patientId), href } });
          toast.success("Consulta cancelada");
          return;
        }
      }

      if (!href) {
        toast.success("Consulta cancelada", {
          description:
            "Avise o paciente: ele não tem telefone no cadastro para o WhatsApp.",
          className: "bg-card text-card-foreground border-border shadow-md",
          descriptionClassName: "text-foreground opacity-100",
          duration: 10_000,
        });
        return;
      }

      toast.success("Consulta cancelada", {
        description: "Avise o paciente — o e-mail pode cair no spam dele.",
        className: "bg-card text-card-foreground border-border shadow-md",
        descriptionClassName: "text-foreground opacity-100",
        duration: 15_000,
        action: {
          label: "Avisar no WhatsApp",
          onClick: () => window.open(href, "_blank", "noopener"),
        },
      });
    },
    onError: (e) => toast.error(e.message || "Erro ao atualizar status"),
  });

  // Confirmações via modal (no lugar do window.confirm).
  const [confirmarRealizada, setConfirmarRealizada] = useState<(typeof appointments)[number] | null>(null);
  const [confirmarPago, setConfirmarPago] = useState<(typeof appointments)[number] | null>(null);
  const [confirmarDevolucao, setConfirmarDevolucao] = useState<(typeof appointments)[number] | null>(null);

  const setPayment = trpc.appointments.setPayment.useMutation({
    onSuccess: (_data, vars) => {
      setPaymentUpdatingId(null);
      utils.appointments.list.invalidate();
      toast.success(vars.paid ? "Pagamento marcado como pago" : "Pagamento voltou para pendente");
    },
    onError: (e) => {
      setPaymentUpdatingId(null);
      toast.error(e.message || "Erro ao atualizar o pagamento");
    },
  });

  const efetivarPagamento = (appointment: (typeof appointments)[number], paid: boolean) => {
    setPaymentUpdatingId(appointment.id);
    setPayment.mutate({ id: appointment.id, paid });
  };

  const togglePayment = (appointment: (typeof appointments)[number]) => {
    // Marcar como PAGO pede confirmação (modal); voltar para pendente é direto.
    if (!appointment.paid) {
      setConfirmarPago(appointment);
      return;
    }
    // Devolução de consulta cancelada também pede confirmação: depois dela a
    // consulta não volta a ser "paga" (cancelada não recebe pagamento).
    if (appointment.status === "cancelled") {
      setConfirmarDevolucao(appointment);
      return;
    }
    efetivarPagamento(appointment, false);
  };

  const copyToClipboard = (path: string) => {
    navigator.clipboard.writeText(`${window.location.origin}${path}`);
    toast.success("Link copiado para a área de transferência!");
  };

  const valorLiberado = useConferirValor();
  // Data e hora escolhidas já passaram? Aí a consulta só entra como registro.
  const horarioPassado =
    Boolean(formData.date && formData.time) && horarioJaPassou(instanteEmBrasilia(formData.date, formData.time));

  const handleAddAppointment = () => {
    setTentouAgendar(true);
    if (temErro(errosConsulta)) return;
    const dur = parseInt(formData.duration, 10);
    if (!valorLiberado(formData.valor)) return;
    if (horarioPassado && !formData.jaAconteceu) {
      toast.error("Esse horário já passou. Marque \"Já aconteceu\" para registrar a consulta, ou escolha outra data.");
      return;
    }
    // Em Brasília: `new Date("2026-10-10T14:00")` leria no fuso do aparelho.
    const scheduledAt = instanteEmBrasilia(formData.date, formData.time).toISOString();
    createAppt.mutate({
      patientId: Number(formData.patientId),
      scheduledAt,
      duration: dur,
      jaAconteceu: horarioPassado && formData.jaAconteceu,
      repetirSemanas: parseInt(formData.repetir) || 1,
      price: reaisParaCentavos(formData.valor),
      // Chamada em grupo: valem para todas as semanas criadas juntas.
      participantes: formData.participantes.filter((id) => String(id) !== formData.patientId),
    });
  };

  // Abre o mesmo dialog em modo de edição, pré-preenchido com a consulta.
  const startEdit = (appointment: (typeof appointments)[number]) => {
    // Em Brasília, como o resto da tela (antes era o fuso do aparelho).
    const { data, hora } = partesEmBrasilia(appointment.scheduledAt);
    setFormData({
      patientId: String(appointment.patientId),
      date: data,
      time: hora,
      duration: String(appointment.duration ?? 60),
      repetir: "1",
      valor: centavosParaInput(appointment.price),
      participantes: [], // ao editar, convida-se de dentro da chamada
      jaAconteceu: false,
    });
    setEditingId(appointment.id);
    setIsOpen(true);
  };

  const handleEditAppointment = () => {
    if (editingId == null) return;
    setTentouAgendar(true);
    if (temErro({ ...errosConsulta, patientId: "" })) return;
    const dur = parseInt(formData.duration, 10);
    if (!valorLiberado(formData.valor)) return;
    // Em Brasília: `new Date("2026-10-10T14:00")` leria no fuso do aparelho.
    const scheduledAt = instanteEmBrasilia(formData.date, formData.time).toISOString();
    editarAppt.mutate({
      id: editingId,
      scheduledAt,
      duration: dur,
      price: reaisParaCentavos(formData.valor),
    });
  };

  // Valores (recebido / a receber) ficam só no Financeiro; aqui o período só
  // escolhe quais consultas aparecem.
  const faixa = periodo === "todas" ? null : intervalo(periodo, deslocamento);
  const noPeriodo = (quando: string | Date) => !faixa || dentroDoIntervalo(quando, faixa);
  const periodoLabel = faixa?.label ?? "todo o período";
  /** "2026-07-15" da consulta no horário de Brasília — comparável ao <input type="date">. */
  const diaDaConsulta = (quando: string | Date) =>
    new Date(quando).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });

  // A "próxima consulta": a agendada mais perto de acontecer (>= agora). Ganha um
  // selo destacado na lista, na Luma e no lembrete por e-mail.
  const proximaConsultaId = (() => {
    const agora = Date.now();
    let melhor: { id: number; t: number } | null = null;
    for (const a of appointments) {
      if (a.status !== "scheduled") continue;
      const t = new Date(a.scheduledAt).getTime();
      if (t < agora) continue;
      if (!melhor || t < melhor.t) melhor = { id: a.id, t };
    }
    return melhor?.id ?? null;
  })();

  // Consulta que passou e segue "scheduled" ganha selo e ações próprias: nada de
  // sala, WhatsApp ou calendário; a psicóloga registra o desfecho (07/12/2026).
  const agoraDaLista = new Date();
  const semDesfecho = (a: (typeof appointments)[number]) => aguardandoDesfecho(a, agoraDaLista);

  const buscaNome = busca.trim().toLowerCase();
  const filteredAppointments = appointments
    .filter((appointment) => {
      const pagamentoOk =
        filtroPagamento === "todos" ||
        (filtroPagamento === "pagos" ? appointment.paid : pagamentoNaAgenda(appointment) === "pendente");

      const passou = semDesfecho(appointment);
      const situacaoOk =
        filtroSituacao === "todas" ||
        (filtroSituacao === "aConfirmar"
          ? appointment.status === "scheduled" && !appointment.confirmedAt && !jaComecou(appointment, agoraDaLista)
          : filtroSituacao === "semDesfecho"
            ? passou
            : filtroSituacao === "scheduled"
              ? appointment.status === "scheduled" && !passou
              : appointment.status === filtroSituacao);

      const dataOk = !filtroData || diaDaConsulta(appointment.scheduledAt) === filtroData;

      const nomeOk = !buscaNome || patientName(appointment.patientId).toLowerCase().includes(buscaNome);

      // Uma data escolhida no filtro vale mais que o período (senão um dia fora
      // do mês mostrado não acharia nada). O calendário tem as próprias setas.
      const periodoOk = vista === "calendario" || !!filtroData || noPeriodo(appointment.scheduledAt);

      return pagamentoOk && situacaoOk && dataOk && nomeOk && periodoOk;
    })
    // Próximas primeiro (a mais perto no topo); depois as passadas (mais recente
    // primeiro). Assim a psicóloga abre e já vê o que vem a seguir.
    .sort((a, b) => {
      const agora = Date.now();
      const ta = new Date(a.scheduledAt).getTime();
      const tb = new Date(b.scheduledAt).getTime();
      const aFut = ta >= agora;
      const bFut = tb >= agora;
      if (aFut !== bFut) return aFut ? -1 : 1;
      return aFut ? ta - tb : tb - ta;
    });

  const semFiltros = filtroPagamento === "todos" && filtroSituacao === "todas" && !filtroData && !busca;

  const getStatusColor = (status: Status) => {
    switch (status) {
      case "scheduled":
        return "bg-blue-100 text-blue-800";
      case "completed":
        return "bg-green-100 text-green-800";
      case "cancelled":
        return "bg-red-100 text-red-800";
      case "no_show":
        return "bg-yellow-100 text-yellow-800";
      default:
        return "bg-gray-100 text-gray-800";
    }
  };

  const seloDaSituacao = (a: (typeof appointments)[number]) =>
    semDesfecho(a)
      ? { rotulo: "Aguardando desfecho", cor: "bg-amber-100 text-amber-900" }
      : { rotulo: getStatusLabel(a.status as Status), cor: getStatusColor(a.status as Status) };

  const getStatusLabel = (status: Status) => {
    switch (status) {
      // No feminino, como "consulta" (QA de 09/12/2026: "Realizado" ao lado de "Realizada").
      case "scheduled":
        return "Agendada";
      case "completed":
        return "Realizada";
      case "cancelled":
        return "Cancelada";
      case "no_show":
        return "Não compareceu";
      default:
        return status;
    }
  };

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div className="space-y-2">
          <h1 className="text-3xl font-bold text-foreground">Agendamentos</h1>
          <p className="text-muted-foreground">
            Gerencie as consultas e acompanhamento dos pacientes
          </p>
        </div>

        <PedidosParaConhecer />

        {/* O tour destaca este bloco inteiro: o texto do passo fala do botão
            E das setas de período. */}
        <div className="space-y-6" data-tour="nova-consulta">
        {/* Nova Consulta */}
        <div className="flex flex-col gap-2 sm:flex-row">
        <Dialog
          open={isOpen}
          onOpenChange={(aberto) => {
            setIsOpen(aberto);
            // Ao abrir para CRIAR, preenche o valor com o preço padrão (se vazio).
            if (aberto && editingId == null) {
              setFormData((f) => ({
                ...f,
                valor: f.valor || valorInicialDaConsulta(therapist?.sessionPrice),
              }));
            }
            // Ao fechar, sai do modo de edição e limpa o formulário.
            if (!aberto) {
              setEditingId(null);
              setFormData(emptyForm);
            }
          }}
        >
          <DialogTrigger asChild>
            <Button className="w-full bg-primary hover:bg-primary/90 text-primary-foreground sm:w-auto">
              <Plus className="w-4 h-4 mr-2" />
              Nova Consulta
            </Button>
          </DialogTrigger>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{editingId ? "Editar Consulta" : "Agendar Nova Consulta"}</DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              <p className="text-xs text-muted-foreground">
                <span className="text-destructive">*</span> obrigatório
              </p>
              <div className="space-y-2">
                <Label htmlFor="patient">
                  Paciente<span className="text-destructive"> *</span>
                </Label>
                {patients.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    Nenhum paciente cadastrado. Cadastre um paciente em Prontuários primeiro.
                  </p>
                ) : (
                  <Select
                    value={formData.patientId}
                    onValueChange={(value) =>
                      // O novo principal não pode continuar marcado como participante.
                      setFormData({ ...formData, patientId: value, participantes: formData.participantes.filter((id) => String(id) !== value) })
                    }
                    disabled={editingId != null}
                  >
                    <SelectTrigger
                      id="patient"
                      aria-invalid={erroConsulta("patientId") ? true : undefined}
                      aria-describedby={erroConsulta("patientId") ? "patient-erro" : undefined}
                    >
                      <SelectValue placeholder="Selecione o paciente" />
                    </SelectTrigger>
                    <SelectContent>
                      {patients.map((p) => (
                        <SelectItem key={p.id} value={String(p.id)}>
                          {p.firstName} {p.lastName}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                <ErroDoCampo id="patient-erro" erro={erroConsulta("patientId")} />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="date">
                    Data<span className="text-destructive"> *</span>
                  </Label>
                  <Input
                    id="date"
                    type="date"
                    value={formData.date}
                    onChange={(e) => setFormData({ ...formData, date: e.target.value })}
                    onBlur={() => tocarConsulta("date")}
                    aria-invalid={erroConsulta("date") ? true : undefined}
                    aria-describedby={erroConsulta("date") ? "date-erro" : undefined}
                  />
                  <ErroDoCampo id="date-erro" erro={erroConsulta("date")} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="time">
                    Hora<span className="text-destructive"> *</span>
                  </Label>
                  <Input
                    id="time"
                    type="time"
                    value={formData.time}
                    onChange={(e) => setFormData({ ...formData, time: e.target.value })}
                    onBlur={() => tocarConsulta("time")}
                    aria-invalid={erroConsulta("time") ? true : undefined}
                    aria-describedby={erroConsulta("time") ? "time-erro" : undefined}
                  />
                  <ErroDoCampo id="time-erro" erro={erroConsulta("time")} />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="duration">
                  Duração (minutos)<span className="text-destructive"> *</span>
                </Label>
                <Input
                  id="duration"
                  type="number"
                  min={5}
                  max={480}
                  step={5}
                  value={formData.duration}
                  onChange={(e) => setFormData({ ...formData, duration: e.target.value })}
                  onBlur={() => tocarConsulta("duration")}
                  aria-invalid={erroConsulta("duration") ? true : undefined}
                  aria-describedby={erroConsulta("duration") ? "duration-erro" : undefined}
                  placeholder="Ex.: 50"
                />
                {erroConsulta("duration") ? (
                  <ErroDoCampo id="duration-erro" erro={erroConsulta("duration")} />
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Escolha a duração em minutos (ex.: 50). De 5 a 480 minutos.
                  </p>
                )}
              </div>
              {/* Terapia é semanal: repetir cria N consultas independentes, no
                  mesmo dia/hora das semanas seguintes, cada uma com sua sala.
                  Só ao CRIAR — ao editar uma consulta, a recorrência não aparece. */}
              {editingId == null && (
              <div className="space-y-2">
                <Label htmlFor="repetir">Repetir semanalmente</Label>
                <Select
                  value={formData.repetir}
                  onValueChange={(value) => setFormData({ ...formData, repetir: value })}
                >
                  <SelectTrigger id="repetir">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="1">Não repetir (só esta)</SelectItem>
                    <SelectItem value="4">Por 4 semanas</SelectItem>
                    <SelectItem value="8">Por 8 semanas</SelectItem>
                    <SelectItem value="12">Por 12 semanas</SelectItem>
                  </SelectContent>
                </Select>
                {formData.repetir !== "1" && (
                  <p className="text-xs text-muted-foreground">
                    Serão criadas {formData.repetir} consultas, sempre no mesmo dia e
                    horário. Cada uma pode ser cancelada ou remarcada sozinha.
                  </p>
                )}
              </div>
              )}
              {/* Data no passado só entra como registro do que já aconteceu (auditoria
                  de 07/12/2026, item 18): antes a consulta passada entrava calada. */}
              {editingId == null && horarioPassado && (
                <label className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                  <input
                    type="checkbox"
                    className="mt-0.5 size-4"
                    checked={formData.jaAconteceu}
                    onChange={(e) => setFormData({ ...formData, jaAconteceu: e.target.checked })}
                  />
                  <span>
                    <strong>Já aconteceu.</strong> Esse horário já passou: marque para só registrar a
                    consulta. O paciente não recebe aviso.
                  </span>
                </label>
              )}
              <div className="space-y-2">
                <Label htmlFor="valor">Valor da consulta</Label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
                    R$
                  </span>
                  <Input
                    id="valor"
                    value={formData.valor}
                    onChange={(e) => setFormData({ ...formData, valor: e.target.value })}
                    // Sem número de exemplo: "150,00" em cinza parecia valor aplicado (QA de 09/12/2026).
                    placeholder="Sem valor"
                    inputMode="decimal"
                    className="pl-9"
                  />
                </div>
                <AvisoDeValorAlto texto={formData.valor} />
                <p className="text-xs text-muted-foreground">
                  {ajudaDoValorDaConsulta({ editando: editingId != null, precoPadraoCentavos: therapist?.sessionPrice })}
                </p>
              </div>
              {/* Chamada em grupo (terapia de casal; responsáveis + criança). Só ao
                  CRIAR; numa consulta já marcada, convida-se de dentro da chamada. */}
              {editingId == null && formData.patientId && (
                <div className="space-y-2">
                  <Label>Convidar participantes (opcional)</Label>
                  <div className="flex flex-wrap gap-2" role="group" aria-label="Participantes da consulta">
                    {patients
                      .filter((p) => String(p.id) !== formData.patientId)
                      .map((p) => {
                        const marcado = formData.participantes.includes(p.id);
                        const cheio = !marcado && formData.participantes.length >= MAX_PARTICIPANTES_EXTRAS;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            aria-pressed={marcado}
                            disabled={cheio}
                            onClick={() =>
                              setFormData((f) => ({
                                ...f,
                                participantes: marcado
                                  ? f.participantes.filter((id) => id !== p.id)
                                  : [...f.participantes, p.id],
                              }))
                            }
                            className={`rounded-full border px-3 py-1 text-sm transition-colors disabled:opacity-40 ${
                              marcado
                                ? "border-primary bg-primary text-primary-foreground"
                                : "border-border bg-background text-foreground hover:bg-muted"
                            }`}
                          >
                            {p.firstName} {p.lastName}
                          </button>
                        );
                      })}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Para terapia de casal ou para os responsáveis acompanharem a criança: até{" "}
                    {MAX_PARTICIPANTES_EXTRAS} pessoas além do paciente. Cada uma entra na chamada com a própria conta.
                  </p>
                </div>
              )}
              <Button
                onClick={editingId ? handleEditAppointment : handleAddAppointment}
                disabled={createAppt.isPending || editarAppt.isPending}
                className="w-full bg-primary hover:bg-primary/90"
              >
                {editingId
                  ? (editarAppt.isPending ? "Salvando..." : "Salvar alterações")
                  : (createAppt.isPending ? "Agendando..." : "Agendar")}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
        <ListaDeEspera pacientes={patients} />
        <LembretesDoDia consultas={appointments} nomeDoPaciente={patientName} linkDoLembrete={(a) => whatsappHref(a)} />
        <FeriasDaAgenda
          consultas={appointments}
          nomeDoPaciente={patientName}
          linkDoCancelamento={(a) => whatsappHref(a, "cancelamento")}
        />
        </div>

        {/* Período: Semana / Mês / Todas, com setas para andar (inclusive para a
            frente, nas consultas futuras). Vale só para a tabela: o calendário tem o
            próprio Semana/Mês, e os dois juntos confundiam (07/12/2026). */}
        {vista === "tabela" && (
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex rounded-xl border border-border bg-card p-1" role="group" aria-label="Período">
            {PERIODOS.map((p) => (
              <button
                key={p.valor}
                onClick={() => {
                  setPeriodo(p.valor);
                  setDeslocamento(0);
                }}
                aria-pressed={periodo === p.valor}
                className={`rounded-lg px-4 py-1.5 text-sm font-medium transition-colors ${
                  periodo === p.valor ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {p.rotulo}
              </button>
            ))}
          </div>
          {periodo !== "todas" && (
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="icon"
                className="size-9"
                onClick={() => setDeslocamento((d) => d - 1)}
                aria-label={periodo === "semana" ? "Semana anterior" : "Mês anterior"}
                title="Anterior"
              >
                <ChevronLeft className="size-4" />
              </Button>
              <p className="min-w-40 text-center text-base font-semibold text-foreground first-letter:uppercase" aria-live="polite">
                {periodoLabel}
              </p>
              <Button
                variant="outline"
                size="icon"
                className="size-9"
                onClick={() => setDeslocamento((d) => d + 1)}
                aria-label={periodo === "semana" ? "Próxima semana" : "Próximo mês"}
                title="Próximo"
              >
                <ChevronRight className="size-4" />
              </Button>
              {deslocamento !== 0 && (
                <Button variant="ghost" size="sm" className="h-9" onClick={() => setDeslocamento(0)}>
                  Hoje
                </Button>
              )}
            </div>
          )}
        </div>
        )}
        </div>

        {/* Consultas: tabela ou calendário — os mesmos dados, duas visões. */}
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 space-y-0">
            <CardTitle>{TITULO_DA_LISTA[filtroSituacao]}</CardTitle>
            <div className="inline-flex rounded-lg border border-border p-0.5">
              <button
                onClick={() => setVista("tabela")}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-sm transition-colors ${
                  vista === "tabela"
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <TableIcon className="w-4 h-4" /> Tabela
              </button>
              <button
                onClick={() => setVista("calendario")}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-sm transition-colors ${
                  vista === "calendario"
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <CalendarDays className="w-4 h-4" /> Calendário
              </button>
            </div>
          </CardHeader>
          <CardContent>
            {vista === "tabela" && (
              <div className="mb-4 space-y-3 rounded-lg border border-border bg-muted/20 p-3" data-tour="filtros-agenda">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2 text-sm text-muted-foreground">
                    <Filter className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                    <div>
                      <p className="font-medium text-foreground">Filtros</p>
                      <p>Clique em <strong>Pagamento pendente · alterar</strong> ou <strong>Pago · alterar</strong> para atualizar o status.</p>
                    </div>
                  </div>
                  {/* Só aparece quando há algo filtrado: senão é um botão morto na tela. */}
                  {(filtroPagamento !== "todos" || filtroSituacao !== "todas" || filtroData || busca) && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="shrink-0"
                      onClick={() => { setFiltroPagamento("todos"); setFiltroSituacao("todas"); setFiltroData(""); setBusca(""); }}
                    >
                      Limpar filtros
                    </Button>
                  )}
                </div>

                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={busca}
                    onChange={(e) => setBusca(e.target.value)}
                    placeholder="Buscar paciente pelo nome..."
                    aria-label="Buscar paciente pelo nome"
                    className="pl-9"
                  />
                </div>

                <div className="grid gap-2 sm:grid-cols-3">
                  <Select value={filtroSituacao} onValueChange={(value) => setFiltroSituacao(value as typeof filtroSituacao)}>
                    <SelectTrigger aria-label="Filtrar por situação da consulta">
                      <SelectValue placeholder="Situação" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="todas">Todas as situações</SelectItem>
                      <SelectItem value="scheduled">Agendadas</SelectItem>
                      <SelectItem value="aConfirmar">A confirmar</SelectItem>
                      <SelectItem value="semDesfecho">Aguardando desfecho</SelectItem>
                      <SelectItem value="completed">Realizadas</SelectItem>
                      <SelectItem value="cancelled">Canceladas</SelectItem>
                    </SelectContent>
                  </Select>

                  <Select value={filtroPagamento} onValueChange={(value) => setFiltroPagamento(value as typeof filtroPagamento)}>
                    <SelectTrigger aria-label="Filtrar por pagamento">
                      <SelectValue placeholder="Pagamento" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="todos">Todos os pagamentos</SelectItem>
                      <SelectItem value="pendentes">Somente pendentes</SelectItem>
                      <SelectItem value="pagos">Somente pagos</SelectItem>
                    </SelectContent>
                  </Select>

                  {/* Vazio, o <input type="date"> do iPhone não mostra NADA — nem
                      "dd/mm/aaaa", nem ícone: o filtro virava uma caixa branca sem
                      explicação. Enquanto não há data escolhida, o rótulo é nosso
                      (e o texto nativo fica transparente, senão no computador os
                      dois apareciam um sobre o outro). */}
                  <div className="relative">
                    <CalendarDays
                      aria-hidden
                      className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                    />
                    <Input
                      type="date"
                      value={filtroData}
                      onChange={(e) => setFiltroData(e.target.value)}
                      aria-label="Filtrar por data da consulta"
                      title="Mostra apenas as consultas deste dia"
                      className={`pl-9 ${filtroData ? "" : "text-transparent"}`}
                    />
                    {!filtroData && (
                      <span className="pointer-events-none absolute left-9 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
                        Qualquer data
                      </span>
                    )}
                  </div>
                </div>

                <p className="text-xs text-muted-foreground">
                  {contagemDeConsultas(filteredAppointments.length, appointments.length)}
                </p>
              </div>
            )}
            {vista === "calendario" ? (
              <CalendarioAgenda
                appointments={filteredAppointments}
                patientName={patientName}
                onSelect={(a) =>
                  setLocation(roomUrlFor(a.id, a.patientId, a.roomToken))
                }
              />
            ) : (
            // A troca cartões → tabela mede o espaço DESTA área (container query),
            // não a tela. Era `2xl` (tela ≥ 1536px), mas a tabela precisa de 1450px
            // só para ela: com o menu lateral e as margens, entre ~1536 e ~1830px de
            // tela ela não cabia, rolava para o lado e as colunas se sobrepunham.
            <div className="@container">
            <div className="grid gap-3 @min-[1460px]:hidden">
              {appointments.length === 0 ? (
                <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                  Nenhuma consulta agendada.
                </div>
              ) : filteredAppointments.length === 0 ? (
                <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                  {semFiltros ? "Nenhuma consulta neste período." : "Nenhuma consulta encontrada neste filtro."}
                </div>
              ) : (
                filteredAppointments.map((appointment) => {
                  const scheduled = new Date(appointment.scheduledAt);
                  const status = appointment.status as Status;
                  const roomUrl = roomUrlFor(appointment.id, appointment.patientId, appointment.roomToken);
                  const href = whatsappHref(appointment);
                  return (
                    <article key={appointment.id} className={`space-y-3 rounded-xl border bg-card p-4 shadow-sm ${appointment.id === proximaConsultaId ? "ring-2 ring-primary/60" : ""}`}>
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 items-center gap-3">
                          <AvatarDaPessoa url={fotos[appointment.patientId]} nome={patientName(appointment.patientId)} />
                          <div className="min-w-0">
                            <h2 className="truncate text-base font-semibold">{patientName(appointment.patientId)}</h2>
                            <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
                              <Calendar className="size-4 shrink-0" aria-hidden />
                              {formatarData(scheduled)} às {formatarHora(scheduled)} · {appointment.duration} min
                            </p>
                          </div>
                        </div>
                        <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                          {appointment.id === proximaConsultaId && (
                            <span className="rounded-full bg-primary px-2 py-0.5 text-[10px] font-bold text-primary-foreground">
                              Próxima
                            </span>
                          )}
                          <span className={`rounded-full px-2 py-1 text-xs font-semibold ${seloDaSituacao(appointment).cor}`}>
                            {seloDaSituacao(appointment).rotulo}
                          </span>
                        </div>
                      </div>
                      {/* Presença confirmada só importa enquanto a consulta está marcada. */}
                      {appointment.confirmedAt && status === "scheduled" ? (
                        <p className="text-xs text-green-700 dark:text-green-400">✓ Presença confirmada</p>
                      ) : null}
                      {status === "cancelled" && scheduled > new Date() && (() => {
                        const n = interessadosNo(scheduled, appointment.patientId).length;
                        return n ? (
                          <button
                            type="button"
                            onClick={() => setHorarioLivre({ quando: scheduled, patientId: appointment.patientId })}
                            className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/5 px-2.5 py-1 text-xs font-semibold text-primary hover:bg-primary/10"
                          >
                            <Hourglass className="size-3.5" aria-hidden />
                            {n} da lista de espera {n === 1 ? "quer" : "querem"} este horário
                          </button>
                        ) : null;
                      })()}
                      <div className="flex flex-wrap items-center justify-between gap-2 border-y py-2.5">
                        <div className="flex items-start gap-2">
                          <CreditCard className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                          <div>
                            <p className="text-sm font-semibold">{formatarBRL(appointment.price, "Sem preço")}</p>
                            {appointment.paidAt ? (
                              <p className="text-xs text-muted-foreground">Pago em {formatarData(appointment.paidAt)}</p>
                            ) : appointment.updatedAt ? (
                              <p className="text-xs text-muted-foreground">Atualizado em {formatarData(appointment.updatedAt)}</p>
                            ) : null}
                          </div>
                        </div>
                        {(() => {
                          const estado = pagamentoNaAgenda(appointment);
                          if (estado === "sem_valor" || estado === "cancelada") return null;
                          const selo = SELO_DE_PAGAMENTO[estado];
                          return (
                            <button
                              onClick={() => togglePayment(appointment)}
                              disabled={paymentUpdatingId !== null}
                              title={`Clique para ${selo.acao}`}
                              aria-label={`Pagamento: ${selo.rotulo}. Clique para ${selo.acao}.`}
                              className={`inline-flex min-h-9 items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold ${selo.cor}`}
                            >
                              {paymentUpdatingId === appointment.id ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> : appointment.paid ? <CheckCircle className="h-3 w-3" aria-hidden="true" /> : <Clock className="h-3 w-3" aria-hidden="true" />}
                              {selo.rotulo} · {selo.acao}
                            </button>
                          );
                        })()}
                      </div>
                      {appointment.paymentUpdatedByName ? (
                        <p className="text-xs text-muted-foreground">Alterado por {appointment.paymentUpdatedByName}</p>
                      ) : null}
                      {/* Consulta cancelada ou já realizada não tem sala para copiar nem
                          para entrar: TODAS as ações (inclusive "Copiar sala") valem só
                          enquanto ela está agendada. */}
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {status === "scheduled" && semDesfecho(appointment) ? (
                          <>
                            <p className="text-xs text-muted-foreground sm:col-span-2">O horário já passou. Registre o que aconteceu:</p>
                            <Button variant="outline" size="sm" onClick={() => setConfirmarRealizada(appointment)} className="h-10 justify-center gap-1.5 border-green-200 bg-green-50 text-green-700 hover:bg-green-100 hover:text-green-800 dark:border-green-900 dark:bg-green-950/40 dark:text-green-400" title="Marcar consulta como realizada">
                              <CheckCircle className="h-4 w-4" /> Marcar realizada
                            </Button>
                            <Button variant="outline" size="sm" onClick={() => updateStatus.mutate({ id: appointment.id, status: "no_show" })} className="h-10 justify-center gap-1.5" title="O paciente não compareceu">
                              <UserX className="h-4 w-4" /> Não compareceu
                            </Button>
                            <Button variant="outline" size="sm" onClick={() => startEdit(appointment)} className="h-10 justify-center gap-1.5" title="Remarcar ou corrigir data, hora, duração ou valor">
                              <Pencil className="h-4 w-4" /> Remarcar ou corrigir
                            </Button>
                            <Button variant="outline" size="sm" onClick={() => updateStatus.mutate({ id: appointment.id, status: "cancelled" })} className="h-10 justify-center gap-1.5 border-red-200 bg-red-50 text-red-700 hover:bg-red-100 hover:text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-400" title="Marcar como cancelada">
                              <XCircle className="h-4 w-4" /> Marcar cancelada
                            </Button>
                          </>
                        ) : status === "scheduled" ? (
                          <>
                            <Button variant="outline" size="sm" onClick={() => copyToClipboard(roomUrl)} className="h-10 justify-center gap-1.5" title="Copiar link da sala">
                              <Copy className="h-4 w-4" /> Copiar sala
                            </Button>
                            <Button variant="outline" size="sm" disabled={!href} onClick={() => href && window.open(href, "_blank", "noopener")} className="h-10 justify-center gap-1.5 border-green-200 bg-green-50 text-green-700 hover:bg-green-100 hover:text-green-800 dark:border-green-900 dark:bg-green-950/40 dark:text-green-400" title={href ? "Abrir mensagem pronta no WhatsApp" : "Paciente sem telefone cadastrado"}>
                              <WhatsAppIcon className="h-4 w-4" /> Avisar no WhatsApp
                            </Button>
                            <Button variant="outline" size="sm" onClick={() => startEdit(appointment)} className="h-10 justify-center gap-1.5" title="Editar data, hora, duração ou valor">
                              <Pencil className="h-4 w-4" /> Editar
                            </Button>
                            <Button variant="outline" size="sm" onClick={() => setLocation(roomUrl)} className="h-10 justify-center gap-1.5 text-primary" title="Entrar na videochamada">
                              <ExternalLink className="h-4 w-4" /> Entrar na videochamada
                            </Button>
                            <AddToCalendar
                              className="h-10 w-full justify-center gap-1.5"
                              evento={{
                                titulo: `Consulta com ${patientName(appointment.patientId)}`,
                                inicio: new Date(appointment.scheduledAt),
                                duracaoMin: appointment.duration ?? 60,
                                descricao: "Consulta pelo VozInterior.",
                                url: `${window.location.origin}${roomUrl}`,
                                uid: `apt${appointment.id}@vozinterior`,
                              }}
                            />
                            <Button variant="outline" size="sm" onClick={() => setConfirmarRealizada(appointment)} className="h-10 justify-center gap-1.5 border-green-200 bg-green-50 text-green-700 hover:bg-green-100 hover:text-green-800 dark:border-green-900 dark:bg-green-950/40 dark:text-green-400" title="Marcar consulta como realizada">
                              <CheckCircle className="h-4 w-4" /> Marcar realizada
                            </Button>
                            <Button variant="outline" size="sm" onClick={() => updateStatus.mutate({ id: appointment.id, status: "cancelled" })} className="h-10 justify-center gap-1.5 border-red-200 bg-red-50 text-red-700 hover:bg-red-100 hover:text-red-800 sm:col-span-2 dark:border-red-900 dark:bg-red-950/40 dark:text-red-400" title="Cancelar consulta">
                              <XCircle className="h-4 w-4" /> Cancelar
                            </Button>
                          </>
                        ) : status === "completed" || status === "no_show" ? (
                          <Button variant="outline" size="sm" onClick={() => updateStatus.mutate({ id: appointment.id, status: "scheduled" })} className="h-10 justify-center gap-1.5" title="Desfazer: volta a consulta para 'Agendada'">
                            <RotateCcw className="h-4 w-4" /> {status === "completed" ? "Desfazer consulta realizada" : "Desfazer falta"}
                          </Button>
                        ) : <span className="text-xs text-muted-foreground">Sem ações</span>}
                      </div>
                    </article>
                  );
                })
              )}
            </div>
            <div className="hidden overflow-x-auto @min-[1460px]:block">
              {/* min-w = SOMA das larguras das colunas abaixo (180+130+100+100+
                  150+210+340+240 = 1450). Com table-fixed, coluna mais estreita que
                  o conteúdo deixa os itens (whitespace-nowrap) vazarem por cima da
                  vizinha: Pagamento tinha 170px para o selo "Pagamento pendente ·
                  alterar" (~200px) e Sala 300px para os dois botões (~330px). */}
              <Table className="min-w-[1450px] table-fixed">
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[180px]">Paciente</TableHead>
                    <TableHead className="w-[130px]">Data</TableHead>
                    <TableHead className="w-[100px]">Hora</TableHead>
                    <TableHead className="w-[100px]">Duração</TableHead>
                    <TableHead className="w-[150px]">Status</TableHead>
                    <TableHead className="w-[210px]">Pagamento</TableHead>
                    <TableHead className="w-[340px]">Sala</TableHead>
                    <TableHead className="w-[240px] text-left">Ações</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {appointments.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={8} className="text-center py-8 text-muted-foreground">
                        Nenhuma consulta agendada.
                      </TableCell>
                    </TableRow>
                  ) : filteredAppointments.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={8} className="text-center py-8 text-muted-foreground">
                        {semFiltros ? "Nenhuma consulta neste período." : "Nenhuma consulta encontrada neste filtro."}
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredAppointments.map((appointment) => {
                      const scheduled = new Date(appointment.scheduledAt);
                      const status = appointment.status as Status;
                      const roomUrl = roomUrlFor(
                        appointment.id,
                        appointment.patientId,
                        appointment.roomToken,
                      );
                      const destacada = appointment.id === highlightId;
                      return (
                        <TableRow
                          key={appointment.id}
                          data-appt={appointment.id}
                          className={`${
                            destacada ? "bg-primary/10 ring-1 ring-primary/40" : ""
                          } ${
                            status === "cancelled"
                              ? "bg-red-50/60 dark:bg-red-950/20"
                              : status === "no_show"
                                ? "bg-yellow-50/50 dark:bg-yellow-950/20"
                                : ""
                          }`}
                        >
                          <TableCell className="font-medium">
                            <AvatarDaPessoa url={fotos[appointment.patientId]} nome={patientName(appointment.patientId)} className="mr-2 inline-flex size-7 align-middle" />
                            {patientName(appointment.patientId)}
                            {appointment.id === proximaConsultaId && (
                              <span className="ml-2 rounded-full bg-primary px-2 py-0.5 align-middle text-[10px] font-bold text-primary-foreground">
                                Próxima
                              </span>
                            )}
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center gap-2">
                              <Calendar className="w-4 h-4 text-muted-foreground" />
                              {formatarData(scheduled)}
                            </div>
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center gap-2">
                              <Clock className="w-4 h-4 text-muted-foreground" />
                              {formatarHora(scheduled)}
                            </div>
                          </TableCell>
                          <TableCell>{appointment.duration} min</TableCell>
                          <TableCell>
                            <span
                              className={`px-2 py-1 rounded-full text-xs font-semibold ${seloDaSituacao(appointment).cor}`}
                            >
                              {seloDaSituacao(appointment).rotulo}
                            </span>
                            {appointment.confirmedAt && appointment.status === "scheduled" ? (
                              <span className="block text-[10px] text-green-700 dark:text-green-400 mt-1">
                                ✓ Presença confirmada
                              </span>
                            ) : null}
                          </TableCell>
                          <TableCell>
                            <div className="flex flex-col items-start gap-1">
                              <span className="text-sm text-foreground">
                                {formatarBRL(appointment.price, "Sem preço")}
                              </span>
                              {/* Clicável: alterna pago/pendente na hora. Sem valor, não há o que marcar. */}
                              {(() => {
                                const estado = pagamentoNaAgenda(appointment);
                                if (estado === "sem_valor" || estado === "cancelada") return null;
                                const selo = SELO_DE_PAGAMENTO[estado];
                                return (
                                  <button
                                    onClick={() => togglePayment(appointment)}
                                    disabled={paymentUpdatingId !== null}
                                    title={`Clique para ${selo.acao}`}
                                    aria-label={`Pagamento: ${selo.rotulo}. Clique para ${selo.acao}.`}
                                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-semibold transition-colors ${selo.cor}`}
                                  >
                                    {paymentUpdatingId === appointment.id ? (
                                      <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                                    ) : appointment.paid ? (
                                      <CheckCircle className="h-3 w-3" aria-hidden="true" />
                                    ) : (
                                      <Clock className="h-3 w-3" aria-hidden="true" />
                                    )}
                                    <span>{selo.rotulo}</span>
                                    <span className="text-[10px] font-medium underline underline-offset-2 opacity-80">{selo.acao}</span>
                                  </button>
                                );
                              })()}
                              {appointment.paidAt ? (
                                <span className="text-[10px] text-muted-foreground" title="Data em que o pagamento foi registrado">
                                  Pago em {formatarData(appointment.paidAt)}
                                </span>
                              ) : appointment.updatedAt ? (
                                <span className="text-[10px] text-muted-foreground" title="Última atualização registrada para esta consulta">
                                  Atualizado em {formatarData(appointment.updatedAt)}
                                </span>
                              ) : null}
                              {appointment.paymentUpdatedByName ? (
                                <span className="text-[10px] text-muted-foreground" title="Usuário que registrou a última alteração do pagamento">
                                  Alterado por {appointment.paymentUpdatedByName}
                                </span>
                              ) : null}
                            </div>
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center gap-1">
                              {/* Só faz sentido copiar a sala de uma consulta ainda agendada:
                                  cancelada ou já realizada, a sala não serve para nada. */}
                              {status === "scheduled" && !semDesfecho(appointment) && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => copyToClipboard(roomUrl)}
                                  className="h-8 gap-1.5 whitespace-nowrap"
                                  title="Copiar link da sala"
                                  aria-label="Copiar link da sala"
                                >
                                  <Copy className="h-4 w-4" />
                                  <span>Copiar sala</span>
                                </Button>
                              )}
                              {status === "scheduled" && !semDesfecho(appointment) &&
                                (() => {
                                  const href = whatsappHref(appointment);
                                  return (
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      disabled={!href}
                                      onClick={() =>
                                        href && window.open(href, "_blank", "noopener")
                                      }
                                      className="h-8 gap-1.5 whitespace-nowrap text-green-700 hover:bg-green-50 hover:text-green-800 disabled:text-muted-foreground"
                                      title={
                                        href
                                          ? "Abrir mensagem pronta no WhatsApp"
                                          : "Paciente sem telefone cadastrado"
                                      }
                                      aria-label={
                                        href
                                          ? "Avisar paciente pelo WhatsApp"
                                          : "Paciente sem telefone cadastrado"
                                      }
                                    >
                                      <WhatsAppIcon className="h-4 w-4" />
                                      <span>Avisar no WhatsApp</span>
                                    </Button>
                                  );
                                })()}
                            </div>
                          </TableCell>
                          <TableCell className="align-top">
                            <div className="grid w-[220px] grid-cols-1 gap-2">
                              {status === "scheduled" && semDesfecho(appointment) ? (
                                <>
                                  <span className="text-xs text-muted-foreground">O horário já passou. Registre o que aconteceu:</span>
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => setConfirmarRealizada(appointment)}
                                    className="h-auto min-h-8 w-full justify-start gap-1.5 whitespace-normal text-left text-green-700 hover:bg-green-100 hover:text-green-800"
                                    title="Marcar consulta como realizada"
                                  >
                                    <CheckCircle className="h-4 w-4" />
                                    <span>Marcar realizada</span>
                                  </Button>
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => updateStatus.mutate({ id: appointment.id, status: "no_show" })}
                                    className="h-auto min-h-8 w-full justify-start gap-1.5 whitespace-normal text-left"
                                    title="O paciente não compareceu"
                                  >
                                    <UserX className="h-4 w-4" />
                                    <span>Não compareceu</span>
                                  </Button>
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => startEdit(appointment)}
                                    className="h-auto min-h-8 w-full justify-start gap-1.5 whitespace-normal text-left"
                                    title="Remarcar ou corrigir data, hora, duração ou valor"
                                  >
                                    <Pencil className="h-4 w-4" />
                                    <span>Remarcar ou corrigir</span>
                                  </Button>
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => updateStatus.mutate({ id: appointment.id, status: "cancelled" })}
                                    className="h-auto min-h-8 w-full justify-start gap-1.5 whitespace-normal text-left text-red-700 hover:bg-red-100 hover:text-red-800"
                                    title="Marcar como cancelada"
                                  >
                                    <XCircle className="h-4 w-4" />
                                    <span>Marcar cancelada</span>
                                  </Button>
                                </>
                              ) : status === "scheduled" ? (
                                <>
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => startEdit(appointment)}
                                    className="h-auto min-h-8 w-full justify-start gap-1.5 whitespace-normal text-left"
                                    title="Editar data, hora, duração ou valor"
                                    aria-label="Editar consulta"
                                  >
                                    <Pencil className="h-4 w-4" />
                                    <span>Editar</span>
                                  </Button>
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => setLocation(roomUrl)}
                                    className="h-auto min-h-8 w-full justify-start gap-1.5 whitespace-normal text-left text-primary hover:bg-primary/10"
                                    title="Entrar na videochamada"
                                    aria-label="Entrar na videochamada"
                                  >
                                    <ExternalLink className="h-4 w-4" />
                                    <span>Entrar na videochamada</span>
                                  </Button>
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => setConfirmarRealizada(appointment)}
                                    className="h-auto min-h-8 w-full justify-start gap-1.5 whitespace-normal text-left text-green-700 hover:bg-green-100 hover:text-green-800"
                                    title="Marcar consulta como realizada"
                                    aria-label="Marcar consulta como realizada"
                                  >
                                    <CheckCircle className="h-4 w-4" />
                                    <span>Marcar realizada</span>
                                  </Button>
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => updateStatus.mutate({ id: appointment.id, status: "cancelled" })}
                                    className="h-auto min-h-8 w-full justify-start gap-1.5 whitespace-normal text-left text-red-700 hover:bg-red-100 hover:text-red-800"
                                    title="Cancelar consulta"
                                    aria-label="Cancelar consulta"
                                  >
                                    <XCircle className="h-4 w-4" />
                                    <span>Cancelar</span>
                                  </Button>
                                </>
                              ) : status === "completed" || status === "no_show" ? (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => updateStatus.mutate({ id: appointment.id, status: "scheduled" })}
                                  className="h-auto min-h-8 w-full justify-start gap-1.5 whitespace-normal text-left"
                                  title="Desfazer: volta a consulta para 'Agendada'"
                                >
                                  <RotateCcw className="h-4 w-4" />
                                  <span>{status === "completed" ? "Desfazer consulta realizada" : "Desfazer falta"}</span>
                                </Button>
                              ) : (
                                <span className="text-xs text-muted-foreground">Sem ações</span>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </div>
            </div>
            )}
          </CardContent>
        </Card>
      </div>

      <HorarioLivre
        quando={horarioLivre?.quando ?? null}
        interessados={horarioLivre ? interessadosNo(horarioLivre.quando, horarioLivre.patientId) : []}
        cancelado={horarioLivre?.cancelado}
        aoFechar={() => setHorarioLivre(null)}
      />

      <AlertDialog open={!!confirmarRealizada} onOpenChange={(o) => !o && setConfirmarRealizada(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Marcar consulta como realizada?</AlertDialogTitle>
            <AlertDialogDescription>
              {confirmarRealizada
                ? `A consulta com ${patientName(confirmarRealizada.patientId)} será marcada como realizada. Você pode desfazer depois.`
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                if (confirmarRealizada) updateStatus.mutate({ id: confirmarRealizada.id, status: "completed" });
                setConfirmarRealizada(null);
              }}
              className="bg-primary hover:bg-primary/90"
            >
              Marcar como realizada
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!confirmarDevolucao} onOpenChange={(o) => !o && setConfirmarDevolucao(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Registrar a devolução?</AlertDialogTitle>
            <AlertDialogDescription>
              {confirmarDevolucao
                ? `A consulta cancelada com ${patientName(confirmarDevolucao.patientId)} deixa de contar como paga. Como foi cancelada, ela não poderá ser marcada como paga de novo.`
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Voltar</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                if (confirmarDevolucao) efetivarPagamento(confirmarDevolucao, false);
                setConfirmarDevolucao(null);
              }}
            >
              Registrar devolução
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!confirmarPago} onOpenChange={(o) => !o && setConfirmarPago(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Confirmar pagamento?</AlertDialogTitle>
            <AlertDialogDescription>
              {confirmarPago
                ? `A consulta com ${patientName(confirmarPago.patientId)} será marcada como paga.`
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                if (confirmarPago) efetivarPagamento(confirmarPago, true);
                setConfirmarPago(null);
              }}
              className="bg-primary hover:bg-primary/90"
            >
              Marcar como paga
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </DashboardLayout>
  );
}

/** Lê e consome o ?novo=1 (sai da URL para um F5 não reabrir o formulário). */
function abrirPeloLink(): boolean {
  if (typeof window === "undefined") return false;
  const params = new URLSearchParams(window.location.search);
  if (params.get("novo") !== "1") return false;
  params.delete("novo");
  const resto = params.toString();
  window.history.replaceState(null, "", `${window.location.pathname}${resto ? `?${resto}` : ""}`);
  return true;
}

/** Lê e consome o ?paciente=<id> (só um número; qualquer outra coisa é ignorada). */
function pacienteDoLink(): string {
  if (typeof window === "undefined") return "";
  const params = new URLSearchParams(window.location.search);
  const id = params.get("paciente");
  if (id === null) return "";
  params.delete("paciente");
  const resto = params.toString();
  window.history.replaceState(null, "", `${window.location.pathname}${resto ? `?${resto}` : ""}`);
  return /^\d+$/.test(id) ? id : "";
}

/** Erro de um campo do formulário, em vermelho logo abaixo dele. */
function ErroDoCampo({ id, erro }: { id: string; erro: string }) {
  if (!erro) return null;
  return (
    <p id={id} className="text-xs text-destructive" role="alert">
      {erro}
    </p>
  );
}
