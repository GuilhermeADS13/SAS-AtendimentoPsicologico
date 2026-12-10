import { useEffect, useState } from "react";
import { formatarData, formatarDataHora, formatarHora, formatarMesAno } from "@shared/datas";
import { usePalavrasDaConta } from "@/hooks/usePalavrasDaConta";

/**
 * Data e hora da consulta — e, quando o aparelho está em outro fuso, a hora local.
 *
 * Toda a agenda é exibida no horário de Brasília. Para quem está em outro fuso
 * (Manaus, Rio Branco, ou viajando), "15:00" sem contexto é lido como horário
 * local, e a pessoa entra na consulta uma hora antes ou depois. Antes esta tela
 * não dizia em lugar nenhum que o horário era o de Brasília.
 *
 * Mostra os dois só quando diferem: para a maioria, que já está em Brasília, não
 * acrescenta ruído nenhum.
 */
function HorarioDaConsulta({ quando }: { quando: Date | string }) {
  const d = new Date(quando);
  const horaLocal = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  // Longe o bastante (Europa, Ásia), a consulta cai em OUTRO dia no horário local:
  // aí só a hora enganaria, então a data local vai junto.
  const mesmoDia = d.toLocaleDateString("pt-BR") === formatarData(d);
  const difere = !mesmoDia || horaLocal !== formatarHora(d);
  const local = mesmoDia
    ? horaLocal
    : `${d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })} às ${horaLocal}`;
  return (
    <>
      {formatarDataHora(d)}
      {difere && (
        <span className="ml-1 text-xs text-muted-foreground">
          (Brasília · {local} no seu horário)
        </span>
      )}
    </>
  );
}
import { useLocation } from "wouter";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import DashboardLayout from "@/components/DashboardLayout";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { BadgeCheck, Calendar, MessageCircle, Search, Video, UserRound, CheckCircle2 } from "lucide-react";
import { linkWhatsAppDoSuporte } from "@/lib/suporte";
import { DIAS_DE_TESTE_GRATIS, DIAS_PARA_O_PRIMEIRO_PACIENTE } from "@shared/precos";
import { LumaOwlIcon } from "@/components/Logo";
import AddToCalendar from "@/components/AddToCalendar";
import { PagamentoDaConsulta } from "@/components/PagamentoDaConsulta";
import { AvatarDaPessoa } from "@/components/AvatarDaPessoa";
import { getAvatarSignedUrl } from "@/lib/supabase";
import { aguardandoDesfecho, jaComecou, salaEncerrada } from "@shared/situacaoDaConsulta";

const STATUS_LABEL: Record<string, string> = {
  scheduled: "Agendada",
  completed: "Realizada",
  cancelled: "Cancelada",
  no_show: "Não compareceu",
};

/** Tela principal do paciente: suas consultas e o acesso à sala. */
export default function MyAppointments() {
  const [, setLocation] = useLocation();
  const utils = trpc.useUtils();
  const { data: appointments = [], isLoading } = trpc.me.appointments.useQuery();
  const { data: profile } = trpc.me.profile.useQuery();
  const { quemMeAtende } = usePalavrasDaConta();
  const { data: pedidoProfissional } = trpc.me.therapistRequest.useQuery();
  const whatsLiberacao =
    pedidoProfissional?.status === "pending"
      ? linkWhatsAppDoSuporte("Olá! Criei minha conta de psicóloga no VozInterior e estou aguardando a liberação do CRP.")
      : null;
  // Foto da psicóloga nos cards (bucket privado → URL assinada; a regra do bucket
  // libera a foto de psicóloga para quem está logado).
  const { data: psi } = trpc.me.therapist.useQuery();
  const [fotoPsi, setFotoPsi] = useState<string | null>(null);
  useEffect(() => {
    let ativo = true;
    if (!psi?.photoKey) {
      setFotoPsi(null);
      return;
    }
    getAvatarSignedUrl(psi.photoKey).then((url) => {
      if (ativo) setFotoPsi(url);
    });
    return () => {
      ativo = false;
    };
  }, [psi?.photoKey]);
  const [busca, setBusca] = useState("");
  // Pix da psicóloga, só se há consulta com pagamento em aberto (Minhas Consultas
  // mostra o pagamento das que já aconteceram — shared/pagamentoDaConsulta).
  const temEmAberto = appointments.some((a) => a.pagamento?.situacao === "em_aberto");
  const { data: pix } = trpc.me.pixDaPsicologa.useQuery(undefined, { enabled: temEmAberto });

  const confirmar = trpc.me.confirmAppointment.useMutation({
    onSuccess: () => {
      utils.me.appointments.invalidate();
      toast.success("Presença confirmada! A psicóloga foi avisada.");
    },
    onError: (e) => toast.error(e.message || "Não foi possível confirmar"),
  });

  const termo = busca.trim().toLowerCase();

  // Busca no que está escrito no card: psicóloga, CRP, data e status. Filtrar só
  // pelo nome da psicóloga seria inútil — o paciente tem uma só, então devolveria
  // sempre tudo ou nada.
  const filtradas = appointments.filter((a) => {
    if (!termo) return true;
    const data = new Date(a.scheduledAt);
    const texto = [
      a.therapistName ?? "",
      a.therapistCrp ?? "",
      STATUS_LABEL[a.status] ?? a.status,
      aguardandoDesfecho(a) ? "Aguardando a psicóloga registrar" : "",
      formatarDataHora(data),
      formatarMesAno(data),
    ]
      .join(" ")
      .toLowerCase();
    return texto.includes(termo);
  });

  // "Próximas" = agendada com a sala ainda aberta. A que passou e a psicóloga não
  // registrou desfecho ia para "Próximas" com Confirmar/Entrar ativos (07/12/2026);
  // agora vai para "Anteriores", sem botões (a sala já não abre para o paciente).
  const agora = new Date();
  const proximas = filtradas.filter((a) => a.status === "scheduled" && !salaEncerrada(a, agora));
  const anteriores = filtradas.filter((a) => !(a.status === "scheduled" && !salaEncerrada(a, agora)));
  const situacaoNaLista = (a: (typeof appointments)[number]) =>
    aguardandoDesfecho(a, agora) ? "Aguardando a psicóloga registrar" : (STATUS_LABEL[a.status] ?? a.status);

  return (
    <DashboardLayout>
      <div className="space-y-6 max-w-3xl">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2">
            <h1 className="text-3xl font-bold text-foreground" data-tour="minhas-consultas">Minhas Consultas</h1>
            <p className="text-muted-foreground">
              Entre na sala no horário marcado. O link abre a videochamada com a psicóloga.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setLocation("/luma")}>
              <LumaOwlIcon className="h-5 w-5 mr-2" />
              Conversar com a Luma
            </Button>
            <Button variant="outline" onClick={() => setLocation("/psicologa")}>
              <UserRound className="w-4 h-4 mr-2" />
              {quemMeAtende}
            </Button>
          </div>
        </div>

        {/* Psicóloga que acabou de se cadastrar cai aqui (a conta é de paciente até o
            CRP ser verificado). Sem este aviso, ela via uma área de paciente vazia e
            não sabia que o pedido estava em análise: o aviso só existia no Perfil. */}
        {pedidoProfissional?.status === "pending" && (
          <Card className="border-primary/40 bg-primary/5">
            <CardContent className="space-y-3 p-5">
              <div className="flex items-start gap-3">
                <BadgeCheck className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
                <div className="space-y-1">
                  <p className="font-semibold text-foreground">Seu acesso de psicóloga está em análise</p>
                  <p className="text-sm text-muted-foreground">
                    Estamos conferindo o CRP {pedidoProfissional.crp} no Cadastro Nacional de Psicólogos. Quando
                    for liberado, você recebe um e-mail e, ao entrar de novo, o seu painel já aparece. Até lá, esta é a
                    área do paciente.
                  </p>
                  <p className="text-sm text-muted-foreground">
                    Os {DIAS_DE_TESTE_GRATIS} dias grátis só começam a contar quando você cadastrar o primeiro
                    paciente (você tem até {DIAS_PARA_O_PRIMEIRO_PACIENTE} dias para isso).
                  </p>
                </div>
              </div>
              {whatsLiberacao && (
                <Button asChild variant="outline" className="w-full sm:w-auto">
                  <a href={whatsLiberacao} target="_blank" rel="noopener noreferrer">
                    <MessageCircle className="mr-2 h-4 w-4" />
                    Falar com a gente no WhatsApp
                  </a>
                </Button>
              )}
            </CardContent>
          </Card>
        )}

        <Card className="overflow-hidden border-primary/25 bg-gradient-to-r from-primary/10 via-white to-secondary/20 shadow-sm">
          <CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              {/* A coruja da LUMA (não a marca do VozInterior, que é outra coruja):
                  o cartão mostrava as duas lado a lado, cada uma de um desenho. */}
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-white shadow-sm ring-1 ring-primary/15">
                <LumaOwlIcon className="h-9 w-9" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <p className="font-semibold text-foreground">Converse com a Luma</p>
                </div>
                <p className="mt-1 max-w-xl text-sm text-muted-foreground">
                  Sua coruja de apoio para organizar dúvidas e preparar a próxima conversa com a psicóloga.
                </p>
                <p className="mt-1 text-xs text-muted-foreground">A Luma acessa somente informações autorizadas e não substitui atendimento profissional.</p>
              </div>
            </div>
            {/* Ícone de conversa, não a coruja: ela é verde-escura e sumia no fundo
                verde-escuro do botão. */}
            <Button onClick={() => setLocation("/luma")} className="shrink-0">
              <MessageCircle className="mr-2 h-5 w-5" />
              Abrir chatbot
            </Button>
          </CardContent>
        </Card>

        {/* Sem cadastro ainda, a psicóloga não consegue agendar. */}
        {/* Psicóloga aguardando o CRP não é paciente: o "complete seu cadastro para a
            psicóloga" só confundia. */}
        {!isLoading && !profile && pedidoProfissional?.status !== "pending" && (
          <Card className="border-primary/40 bg-primary/5">
            <CardContent className="flex items-center justify-between gap-4">
              <div>
                <p className="font-medium text-foreground">Complete seu cadastro</p>
                <p className="text-sm text-muted-foreground">
                  A psicóloga precisa dos seus dados para agendar a consulta.
                </p>
              </div>
              <Button onClick={() => setLocation("/profile")}>
                <UserRound className="w-4 h-4 mr-2" />
                Meu Cadastro
              </Button>
            </CardContent>
          </Card>
        )}

        {/* A busca só aparece quando há lista o bastante para valer a pena. */}
        {appointments.length > 3 && (
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input
              placeholder="Buscar por psicóloga, data ou status..."
              className="pl-10"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
            />
          </div>
        )}

        {isLoading ? (
          <p className="text-muted-foreground">Carregando...</p>
        ) : appointments.length === 0 ? (
          <Card>
            <CardContent className="text-muted-foreground">
              <Calendar className="w-5 h-5 mb-2" />
              Nenhuma consulta agendada ainda. Quando a psicóloga marcar, ela aparece aqui.
              {/* Sem psicóloga (e sem pedido de conta profissional): o caminho é a busca. */}
              {psi === null && pedidoProfissional?.status !== "pending" && (
                <div className="mt-3">
                  <Button size="sm" onClick={() => setLocation("/encontrar-psicologa")}>
                    Encontrar uma psicóloga
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        ) : filtradas.length === 0 ? (
          <Card>
            <CardContent className="text-muted-foreground">
              Nenhuma consulta encontrada para "{busca}".
            </CardContent>
          </Card>
        ) : (
          <>
            {proximas.length > 0 && (
              <div className="space-y-3">
                <h2 className="text-lg font-semibold text-foreground">Próximas</h2>
                {proximas.map((a) => (
                  <Card key={a.id} className="border-primary/30">
                    <CardContent className="flex flex-wrap items-center justify-between gap-4">
                      <div className="flex min-w-0 items-center gap-3">
                        <AvatarDaPessoa url={fotoPsi} nome={a.therapistName || "Sua psicóloga"} />
                      <div className="min-w-0">
                        {/* Com quem é a consulta vem primeiro: é o que o
                            paciente procura ao bater o olho. */}
                        <p className="font-semibold text-foreground">
                          {a.therapistName || "Sua psicóloga"}
                          {a.therapistCrp ? (
                            <span className="font-normal text-muted-foreground">
                              {" "}
                              · CRP {a.therapistCrp}
                            </span>
                          ) : null}
                        </p>
                        <p className="text-sm text-foreground/80">
                          <HorarioDaConsulta quando={a.scheduledAt} />
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {a.duration} min
                          {/* Participante (casal; pais + criança): a consulta é de outro
                              paciente, e a presença é confirmada por ele. */}
                          {a.participante ? " · você foi incluído(a) nesta consulta" : a.confirmedAt ? " · presença confirmada ✓" : ""}
                        </p>
                      </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {!a.confirmedAt && !a.participante && !jaComecou(a, agora) && (
                          <Button
                            variant="outline"
                            onClick={() => confirmar.mutate({ appointmentId: a.id })}
                            disabled={confirmar.isPending}
                          >
                            <CheckCircle2 className="w-4 h-4 mr-2" />
                            Confirmar presença
                          </Button>
                        )}
                        <Button
                          onClick={() =>
                            setLocation(
                              `/videocall/${
                                a.roomToken ? `apt${a.id}-${a.roomToken}` : `sala-apt${a.id}`
                              }?apt=${a.id}&pat=${a.patientId}`,
                            )
                          }
                        >
                          <Video className="w-4 h-4 mr-2" />
                          Entrar na sala
                        </Button>
                        {/* Manda a consulta para o calendário da pessoa, que passa a
                            lembrá-la sozinho — além do nosso e-mail. Depois que
                            começou, não há o que lembrar. */}
                        {!jaComecou(a, agora) && (
                        <AddToCalendar
                          evento={{
                            titulo: "Consulta — VozInterior",
                            inicio: new Date(a.scheduledAt),
                            duracaoMin: a.duration ?? 60,
                            descricao: "Sessão online pelo VozInterior. Entre pela sua lista de consultas no horário marcado.",
                            url: `${window.location.origin}/videocall/${
                              a.roomToken ? `apt${a.id}-${a.roomToken}` : `sala-apt${a.id}`
                            }?apt=${a.id}&pat=${a.patientId}`,
                            uid: `apt${a.id}@vozinterior`,
                          }}
                        />
                        )}
                      </div>
                      {a.pagamento && (
                        <PagamentoDaConsulta appointmentId={a.id} pagamento={a.pagamento} pixDaPsicologa={pix?.codigo ?? null} />
                      )}
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}

            {anteriores.length > 0 && (
              <div className="space-y-3">
                <h2 className="text-lg font-semibold text-foreground">Anteriores</h2>
                {anteriores.map((a) => (
                  <Card key={a.id}>
                    <CardContent className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <AvatarDaPessoa url={fotoPsi} nome={a.therapistName || "Sua psicóloga"} className="size-10" />
                        <div className="min-w-0">
                          <p className="font-semibold text-foreground">
                            {a.therapistName || "Sua psicóloga"}
                          </p>
                          <p className="text-sm text-muted-foreground">
                            <HorarioDaConsulta quando={a.scheduledAt} />
                          </p>
                        </div>
                      </div>
                      <span className="text-xs text-muted-foreground">{situacaoNaLista(a)}</span>
                      {a.pagamento && (
                        <PagamentoDaConsulta appointmentId={a.id} pagamento={a.pagamento} pixDaPsicologa={pix?.codigo ?? null} />
                      )}
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </DashboardLayout>
  );
}
