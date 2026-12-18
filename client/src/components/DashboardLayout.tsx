import { useAuth } from "@/_core/hooks/useAuth";
import { AvisoInstalarApp, ItemInstalarApp } from "@/components/InstalarAppNoSistema";
import { preCarregarPaginas } from "@/paginas";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { useIsMobile } from "@/hooks/useMobile";
import { useRole } from "@/hooks/useRole";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { emDemonstracao } from "@/lib/demonstracao";
import { guardarVoltaDepoisDoLogin } from "@/lib/voltarDepoisDoLogin";
import { NotificationsBell } from "./NotificationsBell";
import { PatientNotificationsBell } from "./PatientNotificationsBell";
import { LogoFull, LogoLockup, LumaOwlIcon } from "./Logo";
import LumaOnboarding from "./LumaOnboarding";
import { AvisoDoPlano } from "./SeuPlano";
import { ConviteDaPsicologa } from "./ConviteDaPsicologa";
import { FaixaDaDemonstracaoNoTopo } from "./FaixaDaDemonstracao";
import { usePalavrasDaConta } from "@/hooks/usePalavrasDaConta";
import { BadgeCheck, Brain, Calendar, CircleHelp, CreditCard, FileText, Gift, Handshake, LayoutDashboard, LogOut, MessageSquare, MessageSquareHeart, PanelLeft, Settings, Stethoscope, UserRound, Users, Video, Wallet } from "lucide-react";
import { CSSProperties, useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { DashboardLayoutSkeleton } from './DashboardLayoutSkeleton';
import { Button } from "./ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "./ui/alert-dialog";

// Menu da psicóloga (acesso clínico completo).
// "Videochamada" NÃO é um item: toda sala nasce de um agendamento
// (apt<id>-<token>), que é o que liga prontuário, anotações e gravação. Uma sala
// avulsa seria "cega" — sem paciente, as anotações da sessão se perderiam.
const therapistMenu = [
  // "Início", não "Dashboard": o resto do menu é em português (QA de 09/12/2026).
  { icon: LayoutDashboard, label: "Início", path: "/dashboard" },
  { icon: Users, label: "Pacientes / Prontuários", path: "/records" },
  { icon: MessageSquare, label: "Mensagens", path: "/mensagens" },
  { icon: LumaOwlIcon, label: "Luma — Assistente IA", path: "/luma" },
  { icon: Calendar, label: "Agendamentos / Videochamada", path: "/appointments" },
  // Rede (2026-11-16): mural de pacientes, convites, pedidos e o perfil na busca.
  { icon: Handshake, label: "Rede", path: "/rede" },
  { icon: Wallet, label: "Financeiro", path: "/financeiro" },
  // A assinatura DELA com o VozInterior (o Financeiro é o que os pacientes pagam a ela).
  { icon: CreditCard, label: "Assinatura", path: "/assinatura" },
  // Indicação (2026-11-19): o link dela; quando a colega assina, as duas ganham 1 mês.
  { icon: Gift, label: "Indique colegas", path: "/indique" },
  { icon: UserRound, label: "Perfil", path: "/profile" },
  // Configurações é separada do Perfil de propósito: lá ficam os dados que os
  // pacientes veem (bio, especialidades); aqui, os dados de ACESSO à conta.
  { icon: Settings, label: "Configurações da conta", path: "/configuracoes" },
  // Ajuda no menu, não escondida no menu da conta: ninguém abre "Sair" para
  // procurar ajuda — quem precisa dela está com um problema, não indo embora.
  { icon: CircleHelp, label: "Ajuda", path: "/ajuda" },
  // Feedback para a equipe (17/12/2026): sugestão, problema ou elogio; o admin lê em /feedbacks.
  { icon: MessageSquareHeart, label: "Feedback", path: "/feedback" },
];

// Só a dona da clínica (admin) aprova quem pede acesso profissional.
const adminMenu = [
  { icon: BadgeCheck, label: "Solicitações", path: "/solicitacoes" },
  { icon: MessageSquareHeart, label: "Feedbacks das assinantes", path: "/feedbacks" },
];

// Menu do paciente: as consultas vêm primeiro (é o que ele abre no dia a dia);
// o cadastro fica ao lado, para quando mudar telefone/endereço. A videochamada
// NÃO entra aqui de propósito — sala avulsa seria um link vazio; o paciente
// entra pela consulta ("Entrar na sala"), que garante a mesma sala da psicóloga.
const patientMenu = [
  { icon: Calendar, label: "Minhas Consultas", path: "/consultas" },
  { icon: MessageSquare, label: "Mensagens", path: "/mensagens" },
  { icon: FileText, label: "Meus documentos", path: "/documentos" },
  { icon: LumaOwlIcon, label: "Luma — Meu apoio", path: "/luma" },
  { icon: Stethoscope, label: "Quem me atende", path: "/psicologa" },
  // "Meu Cadastro" saiu: o cadastro do paciente agora vive DENTRO de
  // "Configurações da conta" (uma aba só, sem duplicar telefone).
  { icon: Settings, label: "Configurações da conta", path: "/configuracoes" },
  { icon: CircleHelp, label: "Ajuda", path: "/ajuda" },
];

const SIDEBAR_WIDTH_KEY = "sidebar-width";
const DEFAULT_WIDTH = 280;
const MIN_WIDTH = 200;
const MAX_WIDTH = 480;

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    const saved = localStorage.getItem(SIDEBAR_WIDTH_KEY);
    return saved ? parseInt(saved, 10) : DEFAULT_WIDTH;
  });
  const { loading, user } = useAuth();
  const [location, setLocation] = useLocation();

  useEffect(() => {
    localStorage.setItem(SIDEBAR_WIDTH_KEY, sidebarWidth.toString());
  }, [sidebarWidth]);

  // Logado: baixa as outras telas em segundo plano, para a primeira entrada em
  // cada uma abrir na hora (ver paginas.tsx).
  const papel = user?.role;
  useEffect(() => {
    if (!papel) return;
    return preCarregarPaginas(papel === "admin" || papel === "therapist");
  }, [papel]);

  if (loading) {
    return <DashboardLayoutSkeleton />
  }

  if (!user) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="flex flex-col items-center gap-8 p-8 max-w-md w-full">
          <LogoFull className="w-52" />
          <div className="flex flex-col items-center gap-6">
            <h1 className="text-2xl font-semibold tracking-tight text-center">
              Entre para continuar
            </h1>
            <p className="text-sm text-muted-foreground text-center max-w-sm">
              Esta área exige login. Acesse com sua conta ou crie uma em segundos.
            </p>
          </div>
          <Button
            onClick={() => {
              // Quem chegou pelo link da sala (ou de outra página) volta para lá depois de entrar.
              guardarVoltaDepoisDoLogin(window.location.pathname + window.location.search);
              setLocation("/login");
            }}
            size="lg"
            className="w-full shadow-lg hover:shadow-xl transition-all"
          >
            Entrar / Criar conta
          </Button>
        </div>
      </div>
    );
  }

  return (
    // Na videochamada o menu abre recolhido (só os ícones): o vídeo ganha a largura.
    // Cada página monta o próprio layout, então ao sair da chamada ele volta aberto.
    <SidebarProvider
      defaultOpen={!location.startsWith("/videocall")}
      style={
        {
          "--sidebar-width": `${sidebarWidth}px`,
        } as CSSProperties
      }
    >
      <DashboardLayoutContent setSidebarWidth={setSidebarWidth}>
        {children}
      </DashboardLayoutContent>
    </SidebarProvider>
  );
}

type DashboardLayoutContentProps = {
  children: React.ReactNode;
  setSidebarWidth: (width: number) => void;
};

function DashboardLayoutContent({
  children,
  setSidebarWidth,
}: DashboardLayoutContentProps) {
  const { user, logout } = useAuth();
  const { isTherapist, isAdmin } = useRole();
  const [location, setLocation] = useLocation();

  const { data: solicitacoes = [] } = trpc.admin.therapistRequests.useQuery(undefined, {
    enabled: isAdmin,
    refetchInterval: 60_000,
    retry: false,
  });
  const solicitacoesPendentes = solicitacoes.filter((r) => r.status === "pending").length;

  // Mensagens não lidas para o badge do menu (psicóloga ou paciente).
  const { data: chatNaoLidas = 0 } = trpc.chat.unreadCount.useQuery(undefined, {
    enabled: !isAdmin,
    refetchInterval: 30_000,
    retry: false,
  });

  // Pacientes que avisaram "Já paguei" e esperam a confirmação (badge do Financeiro).
  const { data: pagamentosInformados = [] } = trpc.appointments.pagamentosInformados.useQuery(undefined, {
    enabled: isTherapist,
    refetchInterval: 60_000,
    retry: false,
  });

  // Logout: encerra a sessão do Supabase e a do backend (useAuth), e volta ao login.
  const handleLogout = async () => {
    await logout();
    setLocation("/login");
  };

  const { state, toggleSidebar } = useSidebar();
  const isCollapsed = state === "collapsed";
  const [isResizing, setIsResizing] = useState(false);
  const sidebarRef = useRef<HTMLDivElement>(null);
  // Selo da Rede: pedidos esperando a psicóloga, ou convites esperando o paciente.
  const { data: pedidosNaRede = [] } = trpc.conhecer.pedidosRecebidos.useQuery(undefined, {
    enabled: isTherapist,
    refetchInterval: 60_000,
    retry: false,
  });
  const { data: situacaoNaRede } = trpc.conhecer.minhaSituacao.useQuery(undefined, {
    enabled: !isTherapist && Boolean(user),
    refetchInterval: 60_000,
    retry: false,
  });
  // Rede para o paciente só enquanto ele não tem psicóloga (ficha ativa ou convite pelo
  // e-mail): quem já é paciente de alguém não vê outras psicólogas pelo menu. Ficha
  // inativa ou arquivada não conta, e essa pessoa pode receber convites.
  const pacienteSemPsicologa = !isTherapist && Boolean(situacaoNaRede) && situacaoNaRede?.motivo !== "vinculado";
  const seloDaRede = isTherapist
    ? (pedidosNaRede ?? []).filter((p) => p.status === "pendente").length
    : (situacaoNaRede?.convites ?? []).filter((c) => c.status === "pendente").length;
  // "Indique…" e "Minha psicóloga…" seguem o gênero da conta (shared/genero.ts).
  const palavras = usePalavrasDaConta();
  const menuItems = (isTherapist
    ? [...therapistMenu, ...(isAdmin ? adminMenu : [])]
    : pacienteSemPsicologa
      ? [...patientMenu.slice(0, 5), { icon: Handshake, label: "Rede", path: "/rede" }, ...patientMenu.slice(5)]
      : patientMenu
  ).map((item) =>
    item.path === "/indique" ? { ...item, label: palavras.indique }
    : item.path === "/psicologa" ? { ...item, label: palavras.quemMeAtende }
    : item,
  );
  const activeMenuItem = menuItems.find(item => item.path === location);

  // Durante a videochamada, clicar num item do menu trocaria a rota e ENCERRARIA
  // a chamada sem querer. Pede confirmação antes de sair.
  const [saindoParaPath, setSaindoParaPath] = useState<string | null>(null);
  const emChamada = location.startsWith("/videocall");
  const irPara = (path: string) => {
    if (path === location) return;
    if (emChamada) setSaindoParaPath(path);
    else setLocation(path);
  };
  // A sala de vídeo não está no menu do paciente, mas o cabeçalho deve nomeá-la.
  const headerTitle =
    activeMenuItem?.label ?? (location.startsWith("/videocall") ? "Videochamada" : "Menu");
  const isMobile = useIsMobile();

  useEffect(() => {
    if (isCollapsed) {
      setIsResizing(false);
    }
  }, [isCollapsed]);

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!isResizing) return;

      const sidebarLeft = sidebarRef.current?.getBoundingClientRect().left ?? 0;
      const newWidth = e.clientX - sidebarLeft;
      if (newWidth >= MIN_WIDTH && newWidth <= MAX_WIDTH) {
        setSidebarWidth(newWidth);
      }
    };

    const handleMouseUp = () => {
      setIsResizing(false);
    };

    if (isResizing) {
      document.addEventListener("mousemove", handleMouseMove);
      document.addEventListener("mouseup", handleMouseUp);
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
    }

    return () => {
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
  }, [isResizing, setSidebarWidth]);

  return (
    <>
      <VoltarAoTopo pagina={location} />
      {/* Para quem navega pelo teclado: pula o menu lateral e cai no conteúdo. */}
      <a
        href="#conteudo"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[100] focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-primary-foreground"
      >
        Pular para o conteúdo
      </a>
      <div className="relative" ref={sidebarRef}>
        <Sidebar
          collapsible="icon"
          className="border-r-0"
          disableTransition={isResizing}
        >
          <SidebarHeader className="h-16 justify-center">
            <div className="flex items-center gap-3 px-2 transition-all w-full">
              <button
                onClick={toggleSidebar}
                className="h-8 w-8 flex items-center justify-center hover:bg-accent rounded-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring shrink-0"
                aria-label="Alternar menu lateral"
              >
                <PanelLeft className="h-4 w-4 text-muted-foreground" />
              </button>
              {!isCollapsed ? <LogoLockup /> : null}
            </div>
          </SidebarHeader>

          <SidebarContent className="gap-0">
            <SidebarMenu className="px-2 py-1">
              {menuItems.map(item => {
                const isActive = location === item.path;
                return (
                  <SidebarMenuItem key={item.path}>
                    <SidebarMenuButton
                      isActive={isActive}
                      onClick={() => irPara(item.path)}
                      tooltip={item.label}
                      data-tour-path={item.path}
                      className={`h-10 transition-all font-normal`}
                    >
                      <item.icon
                        className={`h-4 w-4 ${isActive ? "text-primary" : ""}`}
                      />
                      <span>{item.label}</span>
                      {/* Solicitações pendentes ficam visíveis aqui: o aviso não
                          pode depender de o e-mail ter chegado. */}
                      {item.path === "/solicitacoes" && solicitacoesPendentes > 0 && (
                        <span className="ml-auto min-w-5 h-5 px-1.5 rounded-full bg-primary text-primary-foreground text-xs font-medium flex items-center justify-center">
                          {solicitacoesPendentes}
                        </span>
                      )}
                      {item.path === "/financeiro" && pagamentosInformados.length > 0 && (
                        <span
                          className="ml-auto min-w-5 h-5 px-1.5 rounded-full bg-amber-500 text-amber-950 text-xs font-semibold flex items-center justify-center"
                          title="Pagamentos para confirmar"
                        >
                          {pagamentosInformados.length}
                        </span>
                      )}
                      {item.path === "/rede" && seloDaRede > 0 && (
                        <span className="ml-auto min-w-5 h-5 px-1.5 rounded-full bg-primary text-primary-foreground text-xs font-medium flex items-center justify-center">
                          {seloDaRede}
                        </span>
                      )}
                      {item.path === "/mensagens" && chatNaoLidas > 0 && (
                        <span className="ml-auto min-w-5 h-5 px-1.5 rounded-full bg-primary text-primary-foreground text-xs font-medium flex items-center justify-center">
                          {chatNaoLidas}
                        </span>
                      )}
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                );
              })}
              <ItemInstalarApp />
            </SidebarMenu>
          </SidebarContent>

          <SidebarFooter className="p-3">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button className="flex items-center gap-3 rounded-lg px-1 py-1 hover:bg-accent/50 transition-colors w-full text-left group-data-[collapsible=icon]:justify-center focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <Avatar className="h-9 w-9 border shrink-0">
                    <AvatarFallback className="text-xs font-medium">
                      {user?.name?.charAt(0).toUpperCase()}
                    </AvatarFallback>
                  </Avatar>
                  <div className="flex-1 min-w-0 group-data-[collapsible=icon]:hidden">
                    <p className="text-sm font-medium truncate leading-none">
                      {user?.name || "-"}
                    </p>
                    <p className="text-xs text-muted-foreground truncate mt-1.5">
                      {user?.email || "-"}
                    </p>
                  </div>
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                <DropdownMenuItem
                  onClick={handleLogout}
                  className="cursor-pointer text-destructive focus:text-destructive"
                >
                  <LogOut className="mr-2 h-4 w-4" />
                  <span>Sair</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarFooter>
        </Sidebar>
        <div
          className={`absolute top-0 right-0 w-1 h-full cursor-col-resize hover:bg-primary/20 transition-colors ${isCollapsed ? "hidden" : ""}`}
          onMouseDown={() => {
            if (isCollapsed) return;
            setIsResizing(true);
          }}
          style={{ zIndex: 50 }}
        />
      </div>

      <SidebarInset>
        <div data-barra-topo className="flex border-b h-14 items-center justify-between bg-background/95 px-3 backdrop-blur supports-[backdrop-filter]:backdrop-blur sticky top-0 z-40">
          <div className="flex items-center gap-2">
            {isMobile && <SidebarTrigger className="h-9 w-9 rounded-lg bg-background" />}
            <span className="tracking-tight text-foreground font-medium">
              {headerTitle}
            </span>
          </div>
          <FaixaDaDemonstracaoNoTopo />
          {/* Na chamada, o sino e os avisos saem: o selo de notificações distraía, e
              os avisos acima da página empurravam a barra de controles para baixo
              da dobra (a sala ocupa 100% da altura). Teste de 10/12/2026. */}
          {!emChamada && (isTherapist ? <NotificationsBell /> : <PatientNotificationsBell />)}
        </div>
        {/* div, não main: o SidebarInset já é o <main> da página (dois confundem o leitor de tela). */}
        {/* Na demonstração, no celular, a faixa fica fixa embaixo: o pb-20 evita que ela cubra o fim da tela. */}
        <div id="conteudo" tabIndex={-1} className={cn("flex-1 p-4 outline-none", emDemonstracao() && "pb-20 md:pb-4")}>
          {!emChamada && (isTherapist ? <AvisoDoPlano /> : <ConviteDaPsicologa />)}
          {!emChamada && <AvisoInstalarApp />}
          {children}
        </div>
      </SidebarInset>

      {/* Tour de boas-vindas na primeira entrada (paciente ou psicóloga). */}
      <LumaOnboarding role={isTherapist ? "therapist" : "patient"} userId={user?.id} />

      <AlertDialog open={!!saindoParaPath} onOpenChange={(o) => !o && setSaindoParaPath(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Sair da videochamada?</AlertDialogTitle>
            <AlertDialogDescription>
              Se você sair agora, a videochamada será encerrada.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Continuar na chamada</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                const alvo = saindoParaPath;
                setSaindoParaPath(null);
                if (alvo) setLocation(alvo);
              }}
              className="bg-destructive hover:bg-destructive/90"
            >
              Sair da chamada
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/**
 * Página nova abre no topo. Sem isso ela herdava a rolagem da anterior (relatório
 * de 07/12/2026: Configurações abria no meio). Fica ANTES dos irmãos na árvore
 * porque o React roda os efeitos nessa ordem: o tour da Luma e os destaques da
 * página (?ap= da Agenda) rolam depois e continuam valendo.
 */
function VoltarAoTopo({ pagina }: { pagina: string }) {
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pagina]);
  return null;
}
