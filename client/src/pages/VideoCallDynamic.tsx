import { useState, useEffect, useRef } from "react";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { usePresence } from "@/hooks/usePresence";
import { useConviteDeIndicacao } from "@/hooks/useConviteDeIndicacao";
import { SESSAO_MINIMA_PARA_CONVITE_S } from "@shared/conviteDeIndicacao";
import { playPresenceChime } from "@/lib/sound";
import { toast } from "sonner";
import DashboardLayout from "@/components/DashboardLayout";
import WebRTCCall from "@/components/WebRTCCall";
import VideoCallLobby from "@/components/VideoCallLobby";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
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
import { AlertCircle, ChevronUp, CheckCircle2, Columns2, Copy, ShieldAlert, Loader2, MessageSquare, NotebookPen } from "lucide-react";
import { useLocation } from "wouter";
import { emDemonstracao } from "@/lib/demonstracao";
import { formatarData, formatarDataHora, formatarNascimento } from "@shared/datas";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { MODELOS_INTERNOS } from "@shared/prontuario";
import { telefoneParaExibir } from "@shared/telefone";
import { palavrasDoGenero } from "@shared/genero";
import EditorDeAnotacao from "@/components/EditorDeAnotacao";
import { textoSemMarkdown } from "@shared/notasMarkdown";
import { tempoDaSessao } from "@shared/tempoDaSessao";
import ChatConversa from "@/components/ChatConversa";
import { ParticipantesDaConsulta } from "@/components/ParticipantesDaConsulta";

interface VideoCallDynamicProps {
  /** Nome da sala (apt<id>-<token>), sempre vindo da rota /videocall/:roomId. */
  roomId: string;
}

export default function VideoCallDynamic({ roomId }: VideoCallDynamicProps) {
  const { user } = useAuth();
  const [, setLocation] = useLocation();
  const room = roomId;
  const [error, setError] = useState<string | null>(null);
  const [showChat, setShowChat] = useState(false);
  // Vídeo + prontuário + chat: é o que cobre a tela na tela cheia (ver WebRTCCall).
  const [areaChamada, setAreaChamada] = useState<HTMLDivElement | null>(null);
  const [telaCheia, setTelaCheia] = useState(false);
  // O prontuário fica ABERTO junto do vídeo também no celular (deitado: à
  // direita; em pé: embaixo), com ou sem tela cheia. Antes, no celular, era uma
  // gaveta POR CIMA do vídeo: escondia o paciente e era ruim de escrever. O botão
  // "Prontuário" esconde/mostra, para quem quiser o vídeo maior. No desktop ele
  // fica sempre ao lado.
  const [mostrarProntuario, setMostrarProntuario] = useState(true);
  // "Ampliar" (desktop): o prontuário divide a tela com o vídeo, para escrever com
  // folga. Fica lembrado neste aparelho.
  const [prontuarioLargo, setProntuarioLargo] = useState(() => {
    try {
      return localStorage.getItem("sas-prontuario-largo") === "1";
    } catch {
      return false;
    }
  });
  const alternarProntuarioLargo = () => {
    const novo = !prontuarioLargo;
    setProntuarioLargo(novo);
    try {
      localStorage.setItem("sas-prontuario-largo", novo ? "1" : "0");
    } catch {
      /* armazenamento bloqueado: vale só nesta sala */
    }
  };
  // Confirmações de encerrar a chamada / marcar como realizada (modal, no lugar
  // do window.confirm).
  const [confirmarEncerrar, setConfirmarEncerrar] = useState(false);
  const [perguntarRealizada, setPerguntarRealizada] = useState(false);
  const [salvarNoProntuario, setSalvarNoProntuario] = useState(true);
  const [patientPresent, setPatientPresent] = useState(false);
  const [psicologaPresente, setPsicologaPresente] = useState(false);
  const [sessionNotes, setSessionNotes] = useState("");

  // Edição de markdown no textarea controlado: aplica a transformação e restaura
  // o cursor (senão o caret pula para o fim a cada clique da barra).
  // Só entra na chamada depois de passar pela tela de preparação.
  const [joined, setJoined] = useState(false);
  const [nowTs, setNowTs] = useState(() => Date.now());
  const joinedAtRef = useRef(0);
  // O cronômetro da SESSÃO conta a partir de quando os dois estão na sala.
  const sessionStartRef = useRef(0);

  // Controle de acesso da sala. O servidor confere, pelo token embutido no nome
  // da sala (apt<id>-<token>), que o usuário logado é participante DESTA consulta
  // — a psicóloga dona ou o paciente dela. Ninguém mais entra, mesmo com o link.
  // (Anônimo nem chega aqui: o DashboardLayout exige login, sem acesso sem conta.)
  const roomAccess = trpc.appointments.roomAccess.useQuery(
    { roomId: room },
    { enabled: !!user, retry: false },
  );
  const access = roomAccess.data;
  const allowed = access?.allowed === true;
  // IDs vêm do servidor, não da query string: o token é a fonte da verdade, então
  // não dá para entrar noutra consulta trocando ?apt= na URL.
  const appointmentId = access?.allowed ? access.appointmentId : 0;
  const patientId = access?.allowed ? access.patientId : 0;
  const scheduledAt = access?.allowed ? access.scheduledAt : undefined;
  const durationMin = access?.allowed ? access.duration : undefined;
  // Prontuário/anotações/gravação são exclusivos da psicóloga DESTA consulta.
  const isTherapist = access?.allowed ? access.role === "therapist" : false;
  const notesEnabled = isTherapist && appointmentId > 0 && patientId > 0;
  // Para o "Convidar" (chamada em grupo): os pacientes da psicóloga.
  const pacientesDaPsicologa = trpc.patients.list.useQuery(undefined, { enabled: isTherapist });

  // Chat DENTRO da chamada (estilo Meet), no MESMO thread da aba Mensagens
  // (conectados). Disponível quando há thread: psicóloga com paciente, ou o
  // próprio paciente. O badge de não lidas ajuda a achar o chat.
  const podeChat = allowed && (isTherapist ? patientId > 0 : true);
  // Psicóloga: só a conversa DESTE paciente (sem o filtro, o selo somava todos).
  const chatUnread = trpc.chat.unreadCount.useQuery(isTherapist ? { patientId } : undefined, {
    enabled: podeChat,
    refetchInterval: 15000,
    retry: false,
  });
  const chatNaoLidas = chatUnread.data ?? 0;
  // Nome da psicóloga no cabeçalho do chat do paciente (em vez de "Quem me atende").
  const psicologa = trpc.me.therapist.useQuery(undefined, {
    enabled: allowed && !isTherapist,
    retry: false,
  });

  // Carrega as anotações já salvas para este agendamento.
  const savedNotes = trpc.sessionNotes.getByAppointment.useQuery(
    { appointmentId },
    { enabled: notesEnabled },
  );
  // Modelos do psicólogo (para os botões de inserir e o padrão que pré-carrega).
  const templatesQuery = trpc.noteTemplates.list.useQuery(undefined, { enabled: notesEnabled });
  const templates = templatesQuery.data ?? [];
  const modeloPadrao = templates.find((t) => t.padrao);

  // Inicializa as anotações UMA vez: carrega o que já foi salvo; se a anotação
  // está em branco e existe um modelo padrão, pré-carrega esse modelo. O ref
  // impede que um refetch sobrescreva o que a psicóloga já está digitando.
  const notesInitRef = useRef(false);
  useEffect(() => {
    if (notesInitRef.current || !notesEnabled) return;
    if (savedNotes.isLoading || templatesQuery.isLoading) return;
    notesInitRef.current = true;
    const saved = savedNotes.data?.[0]?.notes;
    if (typeof saved === "string" && saved.trim()) {
      setSessionNotes(saved);
    } else if (modeloPadrao?.corpo) {
      setSessionNotes(modeloPadrao.corpo);
    }
  }, [notesEnabled, savedNotes.isLoading, savedNotes.data, templatesQuery.isLoading, modeloPadrao]);

  // Auto-save real: persiste no router sessionNotes (debounce de 1,5s). Depois de
  // carregar o que já estava salvo, texto apagado também é salvo (antes o texto
  // vazio era ignorado e a anotação antiga voltava). O que ainda não foi salvo
  // vai na hora ao sair da chamada ou esconder a aba, para não perder o fim.
  const saveNotes = trpc.sessionNotes.save.useMutation();
  const notasPendentesRef = useRef<string | null>(null);
  const salvarNotasAgoraRef = useRef<() => void>(() => {});
  salvarNotasAgoraRef.current = () => {
    const notas = notasPendentesRef.current;
    if (notas === null || !notesEnabled) return;
    notasPendentesRef.current = null;
    saveNotes.mutate({ appointmentId, patientId, notes: notas });
  };
  useEffect(() => {
    if (!notesEnabled || !notesInitRef.current) return;
    notasPendentesRef.current = sessionNotes;
    const timer = setTimeout(() => salvarNotasAgoraRef.current(), 1500);
    return () => clearTimeout(timer);
  }, [sessionNotes, appointmentId, patientId, notesEnabled]);
  useEffect(() => {
    const salvar = () => salvarNotasAgoraRef.current();
    const aoEsconder = () => {
      if (document.visibilityState === "hidden") salvar();
    };
    document.addEventListener("visibilitychange", aoEsconder);
    window.addEventListener("pagehide", salvar);
    return () => {
      document.removeEventListener("visibilitychange", aoEsconder);
      window.removeEventListener("pagehide", salvar);
      salvar();
    };
  }, []);

  const autoSaveStatus: "idle" | "saving" | "saved" | "error" = saveNotes.isPending
    ? "saving"
    : saveNotes.isError
      ? "error"
      : saveNotes.isSuccess
        ? "saved"
        : "idle";

  // Registro da videochamada + histórico de gravações no banco (videoCalls).
  const startCall = trpc.videoCalls.start.useMutation();
  const finishCall = trpc.videoCalls.finish.useMutation();
  const markStatus = trpc.appointments.updateStatus.useMutation();
  const criarSessao = trpc.sessions.create.useMutation();
  const convidarParaIndicar = useConviteDeIndicacao();
  // Sessão de verdade (o paciente entrou e a sessão durou 15 min ou mais): ao sair, convida a indicar.
  const sessaoLongaRef = useRef(false);
  const recordings = trpc.videoCalls.getByPatient.useQuery(
    { patientId },
    { enabled: notesEnabled },
  );
  const startedAtRef = useRef<number>(Date.now());
  const startedRef = useRef(false);
  useEffect(() => {
    // Só registra a sessão depois que a pessoa entrou de fato (passou pela tela
    // de preparação) e o acesso está liberado. Dispara uma única vez por sala.
    if (joined && notesEnabled && !startedRef.current) {
      startedRef.current = true;
      startedAtRef.current = Date.now();
      startCall.mutate({ appointmentId, patientId, roomId: room });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [joined, notesEnabled, appointmentId, patientId, room]);

  // Cronômetro da sessão: atualiza a cada segundo enquanto a chamada estiver ativa.
  useEffect(() => {
    if (!joined) return;
    const t = setInterval(() => setNowTs(Date.now()), 1000);
    return () => clearInterval(t);
  }, [joined]);

  // A sessão está em andamento quando o OUTRO lado está na sala. Antes, para o
  // paciente, bastava ele mesmo entrar: o relógio dele corria com a sala vazia,
  // esperando a psicóloga (10/12/2026).
  const sessaoEmAndamento = isTherapist ? patientPresent : psicologaPresente;

  // O relógio só COMEÇA quando os dois estão na sala, e guarda esse momento:
  // sem isso, recarregar a página no meio da sessão devolveria a hora inteira.
  useEffect(() => {
    if (!sessaoEmAndamento || sessionStartRef.current !== 0) return;
    const chave = `sas-sessao-${appointmentId}`;
    let inicio = Date.now();
    try {
      const salvo = Number(sessionStorage.getItem(chave));
      if (salvo > 0) inicio = salvo;
      else sessionStorage.setItem(chave, String(inicio));
    } catch {
      /* armazenamento bloqueado: conta a partir de agora */
    }
    sessionStartRef.current = inicio;
  }, [sessaoEmAndamento, appointmentId]);

  // Presença em tempo real: o papel vem do usuário (paciente também loga).
  // A psicóloga é avisada quando o paciente entra; o paciente, quando ela entra.
  const presenceRole: "therapist" | "patient" = isTherapist ? "therapist" : "patient";
  const presenceName = user?.name || "Paciente";
  // Só conecta a presença quando o acesso foi liberado (sala vazia = não conecta).
  usePresence(joined && allowed ? room : "", presenceRole, presenceName, (msg) => {
    if (msg.type === "patient-joined") {
      setPatientPresent(true);
      // Só a psicóloga é avisada (som + toast) quando o paciente entra. Se ele já
      // estava (ela entrou depois ou recarregou), avisa sem o som de chegada.
      // Avisos da chamada no TOPO: embaixo à direita cobriam as anotações.
      if (isTherapist && msg.jaNaSala) {
        toast.info(`${msg.name} já está na sala`, { position: "top-center" });
      } else if (isTherapist) {
        playPresenceChime();
        toast.info(`${msg.name} entrou na sala`, { position: "top-center" });
      }
    }
    if (msg.type === "patient-left") setPatientPresent(false);
    if (msg.type === "therapist-joined") setPsicologaPresente(true);
    if (msg.type === "therapist-left") setPsicologaPresente(false);
  });

  // A confirmação de presença saiu da sala (era redundante — quem está na sala
  // já está presente). Agora o paciente confirma ANTES, em "Minhas Consultas",
  // e a psicóloga é avisada na sineta. Ver me.confirmAppointment.

  // Prontuário real do paciente vinculado à sala (?pat=). Em sala avulsa
  // (sem paciente) o painel não é exibido — prontuário e vídeo ficam separados.
  const { data: patient } = trpc.patients.get.useQuery(
    { id: patientId },
    { enabled: isTherapist && patientId > 0 },
  );
  const { data: patientSessions = [] } = trpc.sessions.getByPatient.useQuery(
    { patientId },
    { enabled: isTherapist && patientId > 0 },
  );
  const lastSession = patientSessions[0];

  // Quem está do outro lado, pelo nome (cabeçalho e aviso de mensagem nova).
  const nomeDoOutroLado = isTherapist
    ? patient ? `${patient.firstName} ${patient.lastName}`.trim() : ""
    : psicologa.data?.nome?.trim() ?? "";

  // Mensagem nova com o chat fechado: aviso no topo com "Abrir". Só o selo no
  // botão passava despercebido, dos dois lados (teste de 10/12/2026). As que já
  // estavam sem ler quando a sala abriu ficam só no selo, sem aviso.
  const naoLidasAntesRef = useRef<number | null>(null);
  useEffect(() => {
    if (chatUnread.data === undefined) return;
    const antes = naoLidasAntesRef.current;
    naoLidasAntesRef.current = chatUnread.data;
    if (antes === null || chatUnread.data <= antes || showChat) return;
    toast.info(nomeDoOutroLado ? `Nova mensagem de ${nomeDoOutroLado}` : "Nova mensagem no chat", {
      position: "top-center",
      duration: 8000, // no meio da conversa, os 4 s padrão passam sem ser vistos
      action: { label: "Abrir", onClick: () => setShowChat(true) },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatUnread.data]);

  /**
   * Dá para virar sessão do prontuário? Precisa de anotação escrita, de consulta
   * vinculada e de NÃO existir já uma sessão desta mesma consulta — senão
   * encerrar a chamada duas vezes gravaria o registro repetido.
   */
  const jaTemSessaoDesteAtendimento = patientSessions.some(
    (s) => (s as { appointmentId?: number }).appointmentId === appointmentId,
  );
  const podeRegistrarSessao =
    notesEnabled && appointmentId > 0 && sessionNotes.trim().length > 0 && !jaTemSessaoDesteAtendimento;

  // Na demonstração não há sala: sem isto a pessoa caía em "Você não tem acesso".
  if (emDemonstracao()) {
    return (
      <DashboardLayout>
        <div className="flex items-center justify-center min-h-[60vh]">
          <Card className="max-w-md p-6 text-center space-y-4">
            <div className="space-y-1">
              <p className="font-semibold text-foreground">Na demonstração a videochamada não abre</p>
              <p className="text-sm text-muted-foreground">
                Na sua conta, você e o paciente entram por aqui, direto no navegador, sem instalar
                nada. Antes de entrar, cada um confere a câmera e o microfone.
              </p>
            </div>
            <Button variant="outline" onClick={() => setLocation("/appointments")}>
              Voltar para a agenda
            </Button>
          </Card>
        </div>
      </DashboardLayout>
    );
  }

  // Sala fechada. Quem não está logado já foi barrado pelo DashboardLayout
  // (tela "Entre para continuar"). Aqui tratamos o usuário logado: enquanto o
  // servidor verifica, e quando ele não é participante da consulta.
  if (user && roomAccess.isLoading) {
    return (
      <DashboardLayout>
        <div className="flex items-center justify-center min-h-[60vh]">
          <Card className="p-6 flex items-center gap-3 text-muted-foreground">
            <Loader2 className="w-5 h-5 animate-spin" />
            Verificando seu acesso à sala…
          </Card>
        </div>
      </DashboardLayout>
    );
  }
  if (user && !allowed) {
    return (
      <DashboardLayout>
        <div className="flex items-center justify-center min-h-[60vh]">
          <Card className="max-w-md p-6 text-center space-y-4">
            <ShieldAlert className="w-9 h-9 text-destructive mx-auto" />
            <div className="space-y-1">
              <p className="font-semibold text-foreground">Você não tem acesso a esta sala</p>
              <p className="text-sm text-muted-foreground">
                Esta videochamada é reservada à psicóloga e ao paciente da consulta.
                Se você deveria estar aqui, entre pela sua própria lista de consultas.
              </p>
            </div>
            <Button variant="outline" onClick={() => window.history.back()}>
              Voltar
            </Button>
          </Card>
        </div>
      </DashboardLayout>
    );
  }

  // Tela de preparação (checar câmera/mic) antes de entrar na chamada.
  if (user && allowed && !joined) {
    return (
      <DashboardLayout>
        <VideoCallLobby
          title="Pronto para entrar?"
          subtitle={patient ? `Consulta com ${patient.firstName} ${patient.lastName}` : "Confira sua câmera e seu microfone"}
          onJoin={() => {
            joinedAtRef.current = Date.now();
            setJoined(true);
          }}
        />
      </DashboardLayout>
    );
  }

  const sairDaChamada = () => {
    setLocation(isTherapist ? "/dashboard" : "/consultas");
    if (sessaoLongaRef.current) convidarParaIndicar("videochamada");
  };

  // Botão "Encerrar": abre o modal de confirmação.
  const handleEndCall = () => setConfirmarEncerrar(true);

  // Passo 1 (confirmado): registra o fim da sessão e decide se ainda pergunta
  // sobre marcar como realizada, ou já sai.
  const encerrarChamada = async () => {
    setConfirmarEncerrar(false);
    if (notesEnabled) {
      const durationSeconds = Math.round((Date.now() - startedAtRef.current) / 1000);
      // Conta da entrada do paciente (o início do relógio), não da sala aberta.
      sessaoLongaRef.current =
        sessionStartRef.current > 0 &&
        Date.now() - sessionStartRef.current >= SESSAO_MINIMA_PARA_CONVITE_S * 1000;
      try {
        await finishCall.mutateAsync({ roomId: room, durationSeconds });
      } catch (err) {
        console.error("Falha ao registrar fim da videochamada:", err);
      }
      if (appointmentId > 0) {
        setPerguntarRealizada(true);
        return;
      }
    }
    sairDaChamada();
  };

  // Passo 2: opcionalmente marca como realizada e sai (a chamada já foi encerrada,
  // então qualquer escolha leva embora — igual ao fluxo anterior).
  const marcarRealizadaESair = async (marcar: boolean) => {
    setPerguntarRealizada(false);
    // Primeiro o registro clínico: se algo falhar, é o que a psicóloga menos
    // pode perder (o status da consulta ela corrige em dois cliques na agenda).
    if (podeRegistrarSessao && salvarNoProntuario) {
      try {
        await criarSessao.mutateAsync({ appointmentId, patientId, clinicalNotes: sessionNotes.trim() });
        toast.success("Anotação registrada no prontuário.");
      } catch (err) {
        console.error("Falha ao registrar a sessão no prontuário:", err);
        toast.error("Não consegui registrar no prontuário. A anotação continua salva nesta consulta.");
      }
    }
    if (marcar && appointmentId > 0) {
      try {
        await markStatus.mutateAsync({ id: appointmentId, status: "completed" });
      } catch (err) {
        console.error("Falha ao marcar consulta como realizada:", err);
      }
    }
    sairDaChamada();
  };

  const copyRoomLink = () => {
    const url = `${window.location.origin}/videocall/${room}`;
    navigator.clipboard.writeText(url);
    toast.success("Link da sala copiado! Envie para o paciente.");
  };

  // Relógio: desce da duração até zero, a partir de quando os dois estão na sala.
  const elapsedSec = sessaoEmAndamento && sessionStartRef.current > 0
    ? Math.max(0, Math.floor((nowTs - sessionStartRef.current) / 1000))
    : 0;
  const relogio = tempoDaSessao(elapsedSec, durationMin);

  return (
    <DashboardLayout>
      {/* Celular DEITADO (~390px de altura): o título grande, a linha do horário e
          os botões ocupavam a tela inteira e o VÍDEO — que é o motivo da página —
          começava abaixo da dobra. Abaixo de 560px de altura, o cabeçalho encolhe
          para uma linha: o nome do paciente basta (a barra do topo já diz
          "Videochamada") e a data sai, porque a consulta é agora.
          No desktop e no celular deitado a altura é FIXA (a tela menos a barra do
          topo, 3,5rem, e o respiro de 2rem): o `h-full` sozinho não segurava,
          nenhum pai tem altura definida, e quando o vídeo do outro lado chegava, o
          tamanho natural dele (4:3, 16:9, celular em pé) esticava a página e jogava
          os controles para baixo da dobra (teste de 10/12/2026).
          O título é "Consulta com <nome>", dos dois lados: "Videochamada" vinha
          repetido (a barra do topo já diz) e o paciente lia "Consulta em tempo
          real", sem saber com quem. Mais baixo, sobra altura para o vídeo e as
          anotações. */}
      <div className="space-y-4 h-full lg:h-[calc(100dvh-5.5rem)] [@media(max-height:560px)]:h-[calc(100dvh-5.5rem)] flex flex-col [@media(max-height:560px)]:space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="truncate text-xl font-bold text-foreground sm:text-2xl [@media(max-height:560px)]:text-base">
              {nomeDoOutroLado ? `Consulta com ${nomeDoOutroLado}` : "Videochamada"}
            </h1>
            {scheduledAt && (
              <p className="text-sm text-muted-foreground [@media(max-height:560px)]:hidden">
                {new Date(scheduledAt).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}
                {durationMin ? ` · ${durationMin} min` : ""}
              </p>
            )}
          </div>
          {/* flex-wrap: no celular em pé os 4 botões da psicóloga saíam pela lateral. */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Chat dentro da chamada. Mesmo nome/ícone do menu "Mensagens" e
                sempre visível — uma cliente não achava o chat na sessão. Botão
                CHEIO (cor da marca) e com o número dentro: contornado e pequeno,
                passava despercebido dos dois lados (teste de 10/12/2026). Há
                outro igual na barra de controles do vídeo. */}
            {podeChat && (
              <Button
                onClick={() => setShowChat(true)}
                title="Abrir mensagens"
                aria-label={chatNaoLidas > 0 ? `Abrir mensagens, ${chatNaoLidas} não lidas` : "Abrir mensagens"}
              >
                <MessageSquare className="size-4" />
                Mensagens
                {chatNaoLidas > 0 && (
                  <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1.5 text-xs font-bold text-white">
                    {chatNaoLidas}
                  </span>
                )}
              </Button>
            )}
            {/* No celular, esconde/mostra o prontuário (no desktop ele fica sempre ao lado). */}
            {isTherapist && patient && (
              <Button
                variant="outline"
                size="sm"
                className="lg:hidden"
                onClick={() => setMostrarProntuario((v) => !v)}
                aria-pressed={mostrarProntuario}
              >
                Prontuário
              </Button>
            )}
            {/* Chamada em grupo: a psicóloga inclui alguém NA HORA (o cônjuge, o
                outro responsável). A pessoa entra pela sala em "Minhas Consultas". */}
            {isTherapist && appointmentId > 0 && patientId > 0 && (
              <ParticipantesDaConsulta
                appointmentId={appointmentId}
                pacientePrincipalId={patientId}
                pacientes={pacientesDaPsicologa.data ?? []}
                rotulo="Convidar participantes"
              />
            )}
            {/* Só a psicóloga compartilha a sala — o link não serve ao paciente. */}
            {isTherapist && (
              <Button variant="outline" size="sm" onClick={copyRoomLink}>
                <Copy className="w-4 h-4 sm:mr-2" />
                <span className="hidden sm:inline">Copiar link da sala</span>
              </Button>
            )}
          </div>
        </div>

        {error && (
          <Card className="bg-destructive/10 border-destructive/30 p-4">
            <div className="flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-destructive mt-0.5" />
              <div>
                <p className="font-semibold text-destructive">Erro</p>
                <p className="text-sm text-destructive/80">{error}</p>
              </div>
            </div>
          </Card>
        )}

        {/* Main Content — empilha no mobile, lado a lado no desktop.
            Na tela cheia (data-tela-cheia) cobre a tela: z-[45] fica acima da
            barra do topo (z-40) e abaixo de menus e diálogos (z-50), que nascem
            no <body> — o seletor de emoji e o "Encerrar?" continuam aparecendo.
            No celular o vídeo vai de ponta a ponta (sem margem nem canto
            arredondado): com a moldura, a barra de controles quebrava em duas
            linhas e passava por cima da própria miniatura. No desktop há
            margem, porque o prontuário fica ao lado. */}
        <div
          ref={setAreaChamada}
          className="group/area flex-1 flex flex-col gap-4 min-h-0 lg:flex-row max-lg:landscape:flex-row data-[tela-cheia=sim]:fixed data-[tela-cheia=sim]:inset-0 data-[tela-cheia=sim]:z-[45] data-[tela-cheia=sim]:h-[100dvh] data-[tela-cheia=sim]:gap-0 data-[tela-cheia=sim]:bg-black lg:data-[tela-cheia=sim]:gap-4 lg:data-[tela-cheia=sim]:bg-background lg:data-[tela-cheia=sim]:p-3"
        >
          {/* Vídeo (WebRTC P2P) */}
          {/* Deitado, 55vh = ~215px e ainda sobrava página para rolar; aí o vídeo
              usa a altura que restou na tela, sem empurrar nada para baixo. */}
          <div className="relative flex-1 min-h-[55vh] bg-black rounded-lg overflow-hidden flex flex-col lg:min-h-0 [@media(max-height:560px)]:min-h-0 group-data-[tela-cheia=sim]/area:min-h-0 group-data-[tela-cheia=sim]/area:rounded-none lg:group-data-[tela-cheia=sim]/area:rounded-lg">
            {sessaoEmAndamento && (
              // No zero, pisca só para a psicóloga: é ela quem conduz o fim da sessão,
              // e um alerta piscando na tela do paciente interromperia a fala dele.
              <div
                role="timer"
                aria-label={relogio.esgotado ? "Tempo da consulta encerrado" : "Tempo restante da consulta"}
                className={`pointer-events-none absolute right-3 top-3 z-10 rounded-full px-3 py-1 font-medium text-white shadow ${
                  relogio.esgotado ? "bg-red-600 text-sm" : "bg-black/70 text-xs"
                } ${relogio.esgotado && isTherapist ? "relogio-esgotado" : ""}`}
              >
                {relogio.esgotado && isTherapist ? "Tempo encerrado · 00:00" : relogio.texto}
              </div>
            )}
            {!error && (
              <WebRTCCall
                roomName={room}
                role={presenceRole}
                // Um aviso só (havia dois: "entrar", da presença, e "conectar", da
                // chamada), e que some quando o vídeo conecta.
                textoEsperando={
                  isTherapist
                    ? patientPresent
                      ? "Conectando com o paciente…"
                      : "Aguardando o paciente entrar…"
                    : psicologaPresente
                      ? palavrasDoGenero(psicologa.data?.genero).conectandoCom
                      : palavrasDoGenero(psicologa.data?.genero).aguardandoEntrar
                }
                onError={(err) => setError(err)}
                onEndCall={handleEndCall}
                areaTelaCheia={areaChamada}
                aoMudarTelaCheia={setTelaCheia}
                // Mensagens na barra do vídeo também, SEMPRE (antes só aparecia em
                // tela cheia): é para onde se olha na chamada. Com mensagem nova,
                // fica na cor da marca.
                extrasNaBarra={
                  podeChat && (
                    <Button
                      variant={chatNaoLidas > 0 ? "default" : "secondary"}
                      onClick={() => setShowChat(true)}
                      className="relative h-9 rounded-full px-3 sm:px-4"
                      aria-label={chatNaoLidas > 0 ? `Mensagens, ${chatNaoLidas} não lidas` : "Mensagens"}
                      title="Mensagens"
                    >
                      <MessageSquare className="size-4" />
                      {/* O nome só onde a barra cabe numa linha (no celular, só o ícone). */}
                      <span className="hidden lg:inline [@media(max-height:560px)]:hidden">Mensagens</span>
                      {chatNaoLidas > 0 && (
                        <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1 text-xs font-bold text-white">
                          {chatNaoLidas}
                        </span>
                      )}
                    </Button>
                  )
                }
                extrasTelaCheia={
                  <>
                    {/* No desktop o prontuário já fica ao lado do vídeo. */}
                    {isTherapist && patient && (
                      <Button
                        variant="secondary"
                        size="icon"
                        onClick={() => setMostrarProntuario((v) => !v)}
                        className="rounded-full lg:hidden"
                        aria-label="Prontuário"
                        title="Prontuário"
                      >
                        <NotebookPen className="h-4 w-4" />
                      </Button>
                    )}
                  </>
                }
              />
            )}
          </div>

          {/* Chat da chamada — painel que desliza sobre o vídeo (estilo Meet),
              nos dois papéis. É o MESMO thread da aba Mensagens (conectados). */}
          {podeChat && (
            <>
              <div
                className={`fixed inset-0 z-40 bg-black/40 transition-opacity ${showChat ? "opacity-100" : "pointer-events-none opacity-0"}`}
                onClick={() => setShowChat(false)}
                aria-hidden="true"
              />
              {/* Fechada, a gaveta só sai da tela (translate): sem `inert`, o Tab
                  ainda chegava na caixa de texto invisível e dava para mandar
                  mensagem sem ver (teste de 10/12/2026). Esc fecha. */}
              <div
                inert={!showChat}
                onKeyDown={(e) => {
                  // Não fecha quando o Esc era de outra coisa: busca/edição do chat
                  // (marcam preventDefault) ou um seletor aberto em portal (emoji, GIF).
                  if (e.key === "Escape" && !e.defaultPrevented && e.currentTarget.contains(e.target as Node)) {
                    setShowChat(false);
                  }
                }}
                className={`fixed inset-y-0 right-0 z-50 flex w-96 max-w-[92vw] flex-col overflow-hidden border-l border-border bg-card shadow-xl transition-transform ${showChat ? "translate-x-0" : "translate-x-full"}`}
              >
                <ChatConversa
                  patientId={isTherapist ? patientId : undefined}
                  titulo={isTherapist ? (patient ? `${patient.firstName} ${patient.lastName}` : "Mensagens") : psicologa.data?.nome?.trim() || palavrasDoGenero(psicologa.data?.genero).quemMeAtende}
                  onClose={() => setShowChat(false)}
                  ativo={showChat}
                />
              </div>
            </>
          )}

          {/* Prontuário — no fluxo, junto do vídeo: ao lado (desktop e celular
              deitado) ou embaixo (celular em pé). Ver `mostrarProntuario`.
              Anotações vêm PRIMEIRO e o campo ocupa a altura toda: é o que a
              psicóloga usa durante a sessão. No desktop o painel ficou mais largo
              (com 320px a barra de formatação quebrava em 4 linhas e sobravam
              ~150px para escrever) e "Ampliar" divide a tela com o vídeo. O
              histórico saiu de baixo do campo para uma aba própria (teste de
              10/12/2026). */}
          {patient && (
            <>
              <div
                className={`flex shrink-0 flex-col overflow-hidden border-border bg-card lg:rounded-lg lg:border ${
                  prontuarioLargo ? "lg:w-1/2" : "lg:w-96 xl:w-[26rem]"
                } max-lg:landscape:h-auto max-lg:landscape:w-[42%] ${
                  telaCheia
                    ? // Tela cheia no celular: colado no vídeo, sem moldura.
                      "max-lg:h-[52%] max-lg:border-t max-lg:landscape:border-l max-lg:landscape:border-t-0"
                    : // Em pé, embaixo do vídeo; a página rola até ele.
                      "max-lg:h-[70vh] max-lg:rounded-lg max-lg:border"
                } ${mostrarProntuario ? "" : "max-lg:hidden"}`}
              >
                <div className="flex items-center justify-between gap-2 border-b border-border bg-primary/10 px-4 py-2">
                  <h2 className="font-semibold text-foreground">Prontuário</h2>
                  <div className="flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="hidden lg:inline-flex"
                      onClick={alternarProntuarioLargo}
                      aria-pressed={prontuarioLargo}
                      title={prontuarioLargo ? "Voltar o vídeo ao tamanho maior" : "Dividir a tela: mais espaço para escrever"}
                    >
                      <Columns2 className="size-4" />
                      {prontuarioLargo ? "Reduzir" : "Ampliar"}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="lg:hidden"
                      onClick={() => setMostrarProntuario(false)}
                      aria-label="Esconder o prontuário"
                    >
                      <ChevronUp className="w-4 h-4" />
                    </Button>
                  </div>
                </div>

                <Tabs defaultValue="notes" className="min-h-0 flex-1 gap-0">
                  <TabsList className="h-10 w-full shrink-0 rounded-none border-b">
                    <TabsTrigger value="notes">Anotações</TabsTrigger>
                    <TabsTrigger value="historico">
                      Histórico
                      {patientSessions.length > 0 && (
                        <span className="tabular-nums text-muted-foreground">({patientSessions.length})</span>
                      )}
                    </TabsTrigger>
                    <TabsTrigger value="info">Paciente</TabsTrigger>
                  </TabsList>

                  {/* Anotações — SOAP/markdown, modelos e auto-save. O campo cresce
                      até o fim do painel. */}
                  <TabsContent value="notes" className="flex min-h-0 flex-col overflow-y-auto p-3">
                    <EditorDeAnotacao
                      className="flex-1"
                      minAltura="min-h-[160px]"
                      valor={sessionNotes}
                      aoMudar={setSessionNotes}
                      modelos={[...MODELOS_INTERNOS, ...templates.map((t) => ({ nome: t.nome, corpo: t.corpo }))]}
                      placeholder="O que você quer registrar desta sessão. Um modelo acima já monta a estrutura, e o que você escreve salva sozinho."
                      rodape={
                        <>
                          <span className="text-muted-foreground">
                            {!notesEnabled && "Sala avulsa — a anotação não fica vinculada a uma consulta"}
                            {notesEnabled && autoSaveStatus === "saving" && (
                              <span className="flex items-center gap-1"><Loader2 className="size-3 animate-spin" /> Salvando…</span>
                            )}
                            {notesEnabled && autoSaveStatus === "saved" && (
                              <span className="flex items-center gap-1 text-green-700 dark:text-green-400">
                                <CheckCircle2 className="size-3" /> Salvo
                              </span>
                            )}
                            {notesEnabled && autoSaveStatus === "error" && (
                              <span className="text-destructive">Não consegui salvar — verifique a conexão</span>
                            )}
                            {notesEnabled && autoSaveStatus === "idle" && "Salva sozinho enquanto você escreve."}
                          </span>
                          {sessionNotes.trim() && (
                            <span className="shrink-0 tabular-nums text-muted-foreground">
                              {sessionNotes.trim().split(/\s+/).length} palavras
                            </span>
                          )}
                        </>
                      }
                    />
                  </TabsContent>

                  {/* Sessões anteriores (e as chamadas), para consultar sem sair da sala. */}
                  <TabsContent value="historico" className="min-h-0 space-y-4 overflow-y-auto p-4">
                    {patientSessions.length === 0 ? (
                      <p className="text-sm text-muted-foreground">Nenhuma sessão registrada ainda.</p>
                    ) : (
                      <ul className="space-y-2">
                        {patientSessions.map((session) => (
                          <li key={session.id} className="rounded-md border border-border/60 bg-muted/30 p-3 text-sm">
                            <p className="font-semibold text-foreground">{formatarData(session.startedAt)}</p>
                            <p className="mt-1 line-clamp-4 text-muted-foreground">
                              {textoSemMarkdown(session.clinicalNotes || session.subjective || session.assessment || "—")}
                            </p>
                          </li>
                        ))}
                      </ul>
                    )}

                    {notesEnabled && (recordings.data?.length ?? 0) > 0 && (
                      <div className="border-t border-border pt-3">
                        <p className="text-xs font-semibold text-foreground mb-2">
                          Gravações
                        </p>
                        <div className="space-y-2">
                          {recordings.data?.map((rec) => (
                            <div key={rec.id} className="bg-muted/30 rounded p-2 text-xs border border-border/50 flex items-center justify-between gap-2">
                              <span className="text-muted-foreground">
                                {rec.startedAt ? formatarDataHora(rec.startedAt) : "—"}
                                {rec.duration ? ` · ${Math.round(rec.duration / 60)}min` : ""}
                              </span>
                              {rec.recordingUrl ? (
                                <a
                                  href={rec.recordingUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="text-primary underline shrink-0"
                                >
                                  Ver
                                </a>
                              ) : (
                                <span className="text-muted-foreground shrink-0">sem gravação</span>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </TabsContent>

                  {/* Dados do paciente */}
                  <TabsContent value="info" className="min-h-0 space-y-4 overflow-y-auto p-4">
                    <div>
                      <p className="text-xs text-muted-foreground uppercase">
                        Nome
                      </p>
                      <p className="font-semibold text-foreground">
                        {patient?.firstName} {patient?.lastName}
                      </p>
                    </div>

                    <div>
                      <p className="text-xs text-muted-foreground uppercase">
                        E-mail
                      </p>
                      <p className="text-sm text-foreground">{patient?.email}</p>
                    </div>

                    <div>
                      <p className="text-xs text-muted-foreground uppercase">
                        Telefone
                      </p>
                      <p className="text-sm text-foreground">{patient?.phone ? telefoneParaExibir(patient.phone) : "—"}</p>
                    </div>

                    <div>
                      <p className="text-xs text-muted-foreground uppercase">
                        Data de Nascimento
                      </p>
                      <p className="text-sm text-foreground">
                        {formatarNascimento(patient?.dateOfBirth)}
                      </p>
                    </div>

                    <div>
                      <p className="text-xs text-muted-foreground uppercase">
                        Histórico Médico
                      </p>
                      <p className="text-sm text-foreground whitespace-pre-wrap">
                        {patient?.medicalHistory || "—"}
                      </p>
                    </div>

                    <div className="pt-2 border-t border-border">
                      <p className="text-xs text-muted-foreground uppercase mb-2">
                        Última Sessão
                      </p>
                      <p className="text-sm text-foreground">
                        {lastSession
                          ? formatarDataHora(lastSession.startedAt)
                          : "Nenhuma sessão registrada"}
                      </p>
                    </div>
                  </TabsContent>
                </Tabs>
              </div>
            </>
          )}
        </div>

        {/* O botão de encerrar mudou para DENTRO da barra de controles do vídeo
            (ver WebRTCCall): aqui embaixo ele centralizava na largura da página,
            não na do vídeo, e ficava desalinhado dos outros controles. */}
      </div>

      <AlertDialog open={confirmarEncerrar} onOpenChange={(o) => !o && setConfirmarEncerrar(false)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Encerrar a videochamada?</AlertDialogTitle>
            <AlertDialogDescription>
              A chamada vai terminar para você.
              {isTherapist ? " Em seguida você pode registrar a consulta como realizada." : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={(e) => { e.preventDefault(); setConfirmarEncerrar(false); }}>
              Voltar
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => { e.preventDefault(); encerrarChamada(); }}
              className="bg-destructive hover:bg-destructive/90"
            >
              Encerrar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={perguntarRealizada} onOpenChange={(o) => { if (!o) marcarRealizadaESair(false); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Marcar consulta como realizada?</AlertDialogTitle>
            <AlertDialogDescription>
              A videochamada foi encerrada. Deseja marcar esta consulta como realizada?
            </AlertDialogDescription>
          </AlertDialogHeader>

          {/* A anotação feita durante a chamada ficava SÓ presa ao link da sala:
              não aparecia no prontuário nem no histórico de sessões, e a
              psicóloga teria de digitar tudo de novo em "Nova Sessão". Aqui ela
              vira uma sessão do prontuário — marcado por padrão, porque é onde o
              registro deve estar (Resolução CFP 001/2009). */}
          {podeRegistrarSessao && (
            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border bg-muted/40 p-3 text-sm">
              <input
                type="checkbox"
                checked={salvarNoProntuario}
                onChange={(e) => setSalvarNoProntuario(e.target.checked)}
                className="mt-0.5 size-4 accent-primary"
              />
              <span>
                <span className="font-medium text-foreground">Registrar a anotação no prontuário</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  O que você escreveu na aba “Anotações” entra como uma sessão no histórico do paciente.
                </span>
              </span>
            </label>
          )}

          <AlertDialogFooter>
            <AlertDialogCancel onClick={(e) => { e.preventDefault(); marcarRealizadaESair(false); }}>
              Agora não
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => { e.preventDefault(); marcarRealizadaESair(true); }}
              className="bg-primary hover:bg-primary/90"
            >
              Marcar como realizada
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </DashboardLayout>
  );
}
