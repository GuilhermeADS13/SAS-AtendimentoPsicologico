import { ReactNode, useState } from "react";
import { toast } from "sonner";
import { Bell, Download, LogOut, ShieldCheck, Smartphone, UserMinus, UserX } from "lucide-react";
import { abertoComoApp, ehAparelhoApple, ehSafariNoMacQueInstala, instalarApp, usePodeInstalar } from "@/lib/instalarApp";
import { LogoDoNavegador } from "@/components/LogoDoNavegador";
import { trpc } from "@/lib/trpc";
import { authDaConta } from "@/lib/supabase";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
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
import { remocaoDoAparelho, saidaDaSessao } from "@/lib/remocaoDeAparelho";
import { formatarDataHora } from "@shared/datas";
import { palavrasDoGenero } from "@shared/genero";
import { ROTULO_DO_DADO } from "@shared/vigia";
import { AVISOS_DA_PSICOLOGA, TIPOS_DE_AVISO, type AvisosPorEmail } from "@shared/avisosPorEmail";

/**
 * Seções de Configurações pedidas em 2026-11-04: aparelhos conectados, sair de
 * todos os aparelhos, avisos por e-mail e "meus dados" (LGPD).
 */

const SUPORTE_EMAIL = "suportevozinterior@gmail.com";

/** Mesmo desenho das linhas de Configuracoes.tsx: rótulo à esquerda, ação à direita. */
function Linha({ titulo, descricao, children }: { titulo: string; descricao: string; children: ReactNode }) {
  return (
    <div className="grid gap-3 py-5 sm:grid-cols-[minmax(0,220px)_1fr] sm:gap-8">
      <div className="space-y-1">
        <h2 className="text-sm font-semibold text-foreground">{titulo}</h2>
        <p className="text-xs leading-relaxed text-muted-foreground">{descricao}</p>
      </div>
      <div className="space-y-3">{children}</div>
    </div>
  );
}


/**
 * Dois logins no mesmo navegador tinham o mesmo nome ("Chrome no Windows") na
 * lista e no "Sair do …?" (relatório de 07/12/2026). Quando o nome se repete, ele
 * leva junto a data e hora de entrada.
 */
function nomesDistintos<T>(itens: T[], nome: (i: T) => string, entrada: (i: T) => Date | string): (i: T) => string {
  const vezes = new Map<string, number>();
  for (const i of itens) vezes.set(nome(i), (vezes.get(nome(i)) ?? 0) + 1);
  return (i) => ((vezes.get(nome(i)) ?? 0) > 1 ? `${nome(i)} · entrou em ${formatarDataHora(entrada(i))}` : nome(i));
}

/**
 * Aparelhos conectados e "sair de todos". Psicóloga e admin veem os aparelhos
 * confirmados por código; o paciente, os logins abertos (server/sessoesDaConta.ts).
 */
export function SegurancaDaConta({ confirmaAparelho }: { confirmaAparelho: boolean }) {
  const utils = trpc.useUtils();
  const { data: aparelhos = [], isLoading } = trpc.aparelho.listar.useQuery(undefined, { enabled: confirmaAparelho });
  const [paraRemover, setParaRemover] = useState<{ id: number; nome: string; esteAparelho: boolean } | null>(null);
  const [sairDeTodos, setSairDeTodos] = useState(false);
  const [saindo, setSaindo] = useState(false);

  const remover = trpc.aparelho.remover.useMutation({
    onSuccess: (_r, vars) => {
      const eraEste = paraRemover?.id === vars.id && paraRemover.esteAparelho;
      setParaRemover(null);
      if (eraEste) {
        // Este aparelho deixou de ser confiável: recarregar mostra a tela do código.
        window.location.reload();
        return;
      }
      toast.success("Aparelho removido. Ele vai pedir o código de novo para entrar.");
      utils.aparelho.listar.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });
  const removerTodos = trpc.aparelho.sairDeTodos.useMutation();

  // Paciente não confirma aparelho por código: os aparelhos dele são os logins abertos.
  const { data: sessoes = [], isLoading: carregandoSessoes } = trpc.aparelho.sessoes.useQuery(undefined, {
    enabled: !confirmaAparelho,
  });
  const [sessaoParaEncerrar, setSessaoParaEncerrar] = useState<{ id: string; nome: string; estaSessao: boolean } | null>(null);
  const encerrar = trpc.aparelho.encerrarSessao.useMutation({
    onSuccess: async () => {
      const eraEsta = sessaoParaEncerrar?.estaSessao;
      setSessaoParaEncerrar(null);
      if (eraEsta) {
        await authDaConta()?.signOut({ scope: "local" });
        window.location.href = "/login";
        return;
      }
      toast.success("Pronto. Esse aparelho sai da sua conta em até 1 hora.");
      utils.aparelho.sessoes.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });

  const nomeDoAparelho = nomesDistintos(
    aparelhos,
    (a) => a.navegador ?? "Aparelho confirmado antes de novembro de 2026",
    (a) => a.confirmadoEm,
  );
  const nomeDaSessao = nomesDistintos(sessoes, (s) => s.navegador, (s) => s.criadaEm);

  const confirmarSairDeTodos = async () => {
    setSaindo(true);
    try {
      await removerTodos.mutateAsync();
      // Encerra as sessões do Supabase em todos os aparelhos, inclusive este.
      await authDaConta()?.signOut({ scope: "global" });
      window.location.href = "/login";
    } catch {
      toast.error("Não foi possível sair de todos os aparelhos. Tente de novo.");
      setSaindo(false);
    }
  };

  return (
    <Card data-tour="config-seguranca">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ShieldCheck className="w-5 h-5 text-primary" />
          Segurança
        </CardTitle>
      </CardHeader>
      <CardContent className="pt-0">
        {confirmaAparelho && (
          <>
            <Linha
              titulo="Aparelhos conectados"
              descricao="Onde você já confirmou o código de acesso. Cada navegador conta como um aparelho. Remova o que não reconhecer ou que não usa mais."
            >
              {isLoading ? (
                <p className="text-sm text-muted-foreground">Carregando...</p>
              ) : aparelhos.length === 0 ? (
                <p className="text-sm italic text-muted-foreground">Nenhum aparelho confirmado.</p>
              ) : (
                <ul className="divide-y divide-border rounded-lg border border-border">
                  {aparelhos.map((a) => {
                    const nome = nomeDoAparelho(a);
                    const textos = remocaoDoAparelho({ nome, esteAparelho: a.esteAparelho });
                    return (
                      <li key={a.id} className="flex flex-wrap items-center gap-3 p-3">
                        <LogoDoNavegador navegador={a.navegador} />
                        <div className="min-w-0 flex-1">
                          <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-foreground">
                            {nome}
                            {a.esteAparelho && <Badge variant="secondary">Este aparelho</Badge>}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {a.ultimoUsoEm ? `Último uso: ${formatarDataHora(a.ultimoUsoEm)}` : `Confirmado em ${formatarDataHora(a.confirmadoEm)}`}
                            {" · "}vale até {formatarDataHora(a.expiraEm)}
                          </p>
                          {textos.aviso && (
                            <p id={`aviso-aparelho-${a.id}`} className="text-xs text-amber-700 dark:text-amber-400">
                              {textos.aviso}
                            </p>
                          )}
                        </div>
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-10 sm:h-8"
                          aria-describedby={textos.aviso ? `aviso-aparelho-${a.id}` : undefined}
                          onClick={() => setParaRemover({ id: a.id, nome, esteAparelho: a.esteAparelho })}
                        >
                          {textos.botao}
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Linha>
            <Separator />
          </>
        )}
        {!confirmaAparelho && (
          <>
            <Linha
              titulo="Aparelhos conectados"
              descricao="Onde a sua conta está aberta. Cada navegador conta como um aparelho. Não reconhece algum? Toque em “Sair”."
            >
              {carregandoSessoes ? (
                <p className="text-sm text-muted-foreground">Carregando...</p>
              ) : sessoes.length === 0 ? (
                <p className="text-sm italic text-muted-foreground">Nenhum aparelho encontrado.</p>
              ) : (
                <ul className="divide-y divide-border rounded-lg border border-border">
                  {sessoes.map((s) => {
                    const textos = saidaDaSessao({ nome: nomeDaSessao(s), estaSessao: s.estaSessao });
                    return (
                      <li key={s.id} className="flex flex-wrap items-center gap-3 p-3">
                        <LogoDoNavegador navegador={s.navegador} />
                        <div className="min-w-0 flex-1">
                          <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-foreground">
                            {nomeDaSessao(s)}
                            {s.estaSessao && <Badge variant="secondary">Este aparelho</Badge>}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            Último uso: {formatarDataHora(s.ultimoUso)}
                            {" · "}entrou em {formatarDataHora(s.criadaEm)}
                          </p>
                          {textos.aviso && (
                            <p id={`aviso-sessao-${s.id}`} className="text-xs text-amber-700 dark:text-amber-400">
                              {textos.aviso}
                            </p>
                          )}
                        </div>
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-10 sm:h-8"
                          aria-describedby={textos.aviso ? `aviso-sessao-${s.id}` : undefined}
                          onClick={() => setSessaoParaEncerrar({ id: s.id, nome: nomeDaSessao(s), estaSessao: s.estaSessao })}
                        >
                          {textos.botao}
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Linha>
            <Separator />
          </>
        )}
        <Linha
          titulo="Sair de todos os aparelhos"
          descricao="Encerra a sua conta em todos os aparelhos, inclusive neste. Use se perdeu o celular ou acha que alguém entrou na sua conta."
        >
          <Button variant="outline" size="sm" className="h-10 sm:h-8" onClick={() => setSairDeTodos(true)}>
            <LogOut className="mr-2 h-4 w-4" />
            Sair de todos os aparelhos
          </Button>
        </Linha>
      </CardContent>

      <AlertDialog open={!!paraRemover} onOpenChange={(o) => !o && setParaRemover(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{paraRemover && remocaoDoAparelho(paraRemover).titulo}</AlertDialogTitle>
            <AlertDialogDescription>{paraRemover && remocaoDoAparelho(paraRemover).descricao}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              disabled={remover.isPending}
              onClick={(e) => {
                e.preventDefault();
                if (paraRemover) remover.mutate({ id: paraRemover.id });
              }}
            >
              {remover.isPending ? "Removendo..." : paraRemover ? remocaoDoAparelho(paraRemover).confirmar : "Remover"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!sessaoParaEncerrar} onOpenChange={(o) => !o && setSessaoParaEncerrar(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{sessaoParaEncerrar && saidaDaSessao(sessaoParaEncerrar).titulo}</AlertDialogTitle>
            <AlertDialogDescription>{sessaoParaEncerrar && saidaDaSessao(sessaoParaEncerrar).descricao}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              disabled={encerrar.isPending}
              onClick={(e) => {
                e.preventDefault();
                if (sessaoParaEncerrar) encerrar.mutate({ id: sessaoParaEncerrar.id });
              }}
            >
              {encerrar.isPending ? "Saindo..." : sessaoParaEncerrar ? saidaDaSessao(sessaoParaEncerrar).confirmar : "Sair"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={sairDeTodos} onOpenChange={(o) => !saindo && setSairDeTodos(o)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Sair de todos os aparelhos?</AlertDialogTitle>
            <AlertDialogDescription>
              Você vai precisar entrar de novo, com a senha, em todos os aparelhos, inclusive neste
              {confirmaAparelho ? ", e confirmar o código enviado para o seu e-mail" : ""}. Se acha que alguém sabe a sua
              senha, troque-a depois de entrar.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={saindo}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              disabled={saindo}
              onClick={(e) => {
                e.preventDefault();
                void confirmarSairDeTodos();
              }}
            >
              {saindo ? "Saindo..." : "Sair de todos"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

/** Vigia: o que fica de fora do que a Luma manda para a IA (server/ai/vigia.ts). Só da psicóloga. */
export function VigiaDaLumaCard() {
  const { data: resumo, isLoading, isError } = trpc.ai.resumoDoVigia.useQuery();
  return (
    <Card data-tour="config-vigia">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ShieldCheck className="w-5 h-5 text-primary" />
          Vigia da Luma
        </CardTitle>
      </CardHeader>
      <CardContent className="pt-0">
        <Linha
          titulo="Seus pacientes, sem nome na IA"
          descricao="A Luma usa um provedor de IA nos EUA. Antes de cada pergunta sair, o Vigia troca por códigos o nome dos pacientes do seu cadastro e retira CPF, CNPJ, cartão, chave Pix, CEP, telefone e e-mail. Na resposta, o nome volta. Está sempre ligado, em todos os planos."
        >
          {isLoading ? (
            <p className="text-sm text-muted-foreground">Carregando...</p>
          ) : isError || !resumo ? (
            <p className="text-sm text-muted-foreground">Não foi possível carregar o resumo agora. A proteção continua ligada.</p>
          ) : resumo.porTipo.length === 0 ? (
            <p className="text-sm italic text-muted-foreground">Nenhum dado precisou de proteção nos últimos 30 dias.</p>
          ) : (
            <>
              <p className="text-sm text-foreground">Nos últimos 30 dias, em quantas perguntas à Luma o Vigia agiu:</p>
              <ul className="divide-y divide-border rounded-lg border border-border">
                {resumo.porTipo.map(({ tipo, perguntas }) => (
                  <li key={tipo} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                    <span className="text-foreground first-letter:uppercase">{ROTULO_DO_DADO[tipo]}</span>
                    <span className="tabular-nums text-muted-foreground">{perguntas === 1 ? "1 pergunta" : `${perguntas} perguntas`}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          <p className="text-xs leading-relaxed text-muted-foreground">
            O Vigia reconhece os pacientes do seu cadastro e os apelidos mais comuns. Outro apelido, ou alguém que não está cadastrado,
            pode passar: na conversa, prefira o nome como está na ficha.
          </p>
        </Linha>
      </CardContent>
    </Card>
  );
}

/**
 * "Instalar o app" (lib/instalarApp.ts). O botão só aparece quando o navegador
 * consegue instalar de verdade; no iPhone/iPad, o caminho é pelo Safari.
 */
export function AplicativoCard() {
  return (
    <Card data-tour="config-app">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Smartphone className="w-5 h-5 text-primary" />
          Aplicativo
        </CardTitle>
      </CardHeader>
      <CardContent className="pt-0">
        <Linha
          titulo="Instalar o VozInterior"
          descricao="Abre com um toque pela tela inicial do celular ou do computador, sem baixar nada de loja."
        >
          <ComoInstalar />
        </Linha>
      </CardContent>
    </Card>
  );
}

/**
 * O botão de instalar, ou o caminho no navegador quando ele não oferece o botão
 * (iPhone: pelo Safari). Usado no cartão daqui, no menu e no aviso do topo.
 */
export function ComoInstalar({ aoInstalar }: { aoInstalar?: () => void }) {
  const podeInstalar = usePodeInstalar();
  if (abertoComoApp()) return <p className="text-sm text-muted-foreground">O VozInterior já está instalado neste aparelho.</p>;
  if (podeInstalar) {
    return (
      <Button
        variant="outline"
        size="sm"
        className="h-10 sm:h-8"
        onClick={async () => {
          if (await instalarApp()) {
            toast.success("Pronto! O VozInterior foi instalado.");
            aoInstalar?.();
          }
        }}
      >
        <Download className="mr-2 h-4 w-4" />
        Instalar o app
      </Button>
    );
  }
  if (ehSafariNoMacQueInstala()) {
    return (
      <p className="text-sm text-muted-foreground">
        No <strong className="text-foreground">Safari</strong>, abra o menu <strong className="text-foreground">Arquivo</strong> e
        clique em <strong className="text-foreground">Adicionar ao Dock</strong>.
      </p>
    );
  }
  if (ehAparelhoApple()) {
    return (
      <p className="text-sm text-muted-foreground">
        No <strong className="text-foreground">Safari</strong>, toque em <strong className="text-foreground">Compartilhar</strong>{" "}
        (o quadrado com a seta) e depois em <strong className="text-foreground">Adicionar à Tela de Início</strong>.
      </p>
    );
  }
  return (
    <p className="text-sm text-muted-foreground">
      Abra o menu do navegador e procure <strong className="text-foreground">Instalar o app</strong> ou{" "}
      <strong className="text-foreground">Adicionar à tela inicial</strong>. No Chrome e no Edge, o botão aparece aqui.
    </p>
  );
}

/** Quais avisos de agenda a pessoa quer por e-mail. Salva a cada clique. */
export function AvisosPorEmailCard({ psicologa = false }: { psicologa?: boolean }) {
  const tipos = psicologa ? AVISOS_DA_PSICOLOGA : TIPOS_DE_AVISO;
  const utils = trpc.useUtils();
  const { data: avisos, isLoading } = trpc.me.avisosPorEmail.useQuery();
  const salvar = trpc.me.definirAvisosPorEmail.useMutation({
    onMutate: async (novo) => {
      await utils.me.avisosPorEmail.cancel();
      const antes = utils.me.avisosPorEmail.getData();
      utils.me.avisosPorEmail.setData(undefined, novo);
      return { antes };
    },
    onError: (_e, _novo, contexto) => {
      if (contexto?.antes) utils.me.avisosPorEmail.setData(undefined, contexto.antes);
      toast.error("Não foi possível salvar. Tente de novo.");
    },
    onSuccess: () => toast.success("Preferência salva."),
  });

  const alternar = (id: keyof AvisosPorEmail, ligado: boolean) => {
    if (!avisos) return;
    salvar.mutate({ ...avisos, [id]: ligado });
  };

  return (
    <Card data-tour="config-avisos">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Bell className="w-5 h-5 text-primary" />
          Avisos por e-mail
        </CardTitle>
      </CardHeader>
      <CardContent className="pt-0">
        <Linha
          titulo="Avisos de consulta"
          descricao="Escolha quais avisos da agenda chegam no seu e-mail. Código de acesso, troca de senha e avisos do plano sempre chegam."
        >
          {isLoading || !avisos ? (
            <p className="text-sm text-muted-foreground">Carregando...</p>
          ) : (
            <ul className="space-y-3">
              {tipos.map((t) => (
                <li key={t.id}>
                  <label className="flex cursor-pointer items-start gap-3">
                    <input
                      type="checkbox"
                      checked={avisos[t.id]}
                      onChange={(e) => alternar(t.id, e.target.checked)}
                      disabled={salvar.isPending}
                      className="mt-0.5 h-5 w-5 shrink-0 accent-primary"
                    />
                    <span>
                      <span className="block text-sm font-medium text-foreground">{t.rotulo}</span>
                      <span className="block text-xs text-muted-foreground">{t.descricao}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </Linha>
      </CardContent>
    </Card>
  );
}

/** "Meus dados" (LGPD, art. 18): baixar o que o sistema guarda e pedir a exclusão. */
/**
 * O paciente encerra o vínculo com a psicóloga (auditoria de 07/12/2026, item 5). A
 * conta solta a ficha; o prontuário fica com ela, que é avisada no sino.
 */
export function VinculoComAPsicologa() {
  const utils = trpc.useUtils();
  const { data: psicologa } = trpc.me.therapist.useQuery(undefined, { retry: false });
  const [confirmar, setConfirmar] = useState(false);
  const encerrar = trpc.me.encerrarVinculo.useMutation({
    onSuccess: () => {
      setConfirmar(false);
      void utils.invalidate();
      toast.success("Vínculo encerrado. A psicóloga foi avisada.");
    },
    onError: (e) => toast.error(e.message || "Não foi possível encerrar o vínculo."),
  });
  if (!psicologa) return null;
  const nome = psicologa.nome ?? "sua psicóloga";

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <UserMinus className="w-5 h-5 text-primary" />
          {palavrasDoGenero(psicologa.genero).quemMeAtende}
        </CardTitle>
      </CardHeader>
      <CardContent className="pt-0">
        <Linha
          titulo={`Encerrar o vínculo com ${nome}`}
          descricao="Você deixa de ver as consultas, as mensagens e os documentos dela por aqui. O seu prontuário continua guardado com ela, como exige o Conselho Federal de Psicologia."
        >
          <Button variant="outline" size="sm" className="h-10 sm:h-8" onClick={() => setConfirmar(true)}>
            <UserMinus className="mr-2 h-4 w-4" />
            Encerrar vínculo
          </Button>
        </Linha>
      </CardContent>
      <AlertDialog open={confirmar} onOpenChange={setConfirmar}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Encerrar o vínculo com {nome}?</AlertDialogTitle>
            <AlertDialogDescription>
              Ela será avisada. Consultas já marcadas não são desmarcadas sozinhas: combine com ela. Para voltar,
              ela precisa convidar você de novo.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              disabled={encerrar.isPending}
              onClick={(e) => {
                e.preventDefault();
                encerrar.mutate();
              }}
            >
              {encerrar.isPending ? "Encerrando..." : "Encerrar vínculo"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

export function MeusDados({ psicologa }: { psicologa: boolean }) {
  const exportar = trpc.me.exportarMeusDados.useMutation({
    onSuccess: (dados) => {
      const arquivo = new Blob([JSON.stringify(dados, null, 2)], { type: "application/json" });
      const link = document.createElement("a");
      link.href = URL.createObjectURL(arquivo);
      link.download = `vozinterior-meus-dados-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      URL.revokeObjectURL(link.href);
      toast.success("Arquivo baixado.");
    },
    onError: () => toast.error("Não foi possível gerar o arquivo. Tente de novo."),
  });
  const pedidoDeExclusao = `mailto:${SUPORTE_EMAIL}?subject=${encodeURIComponent("Pedido de exclusão de conta")}&body=${encodeURIComponent(
    "Olá! Quero excluir a minha conta do VozInterior.",
  )}`;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Download className="w-5 h-5 text-primary" />
          Meus dados
        </CardTitle>
      </CardHeader>
      <CardContent className="pt-0">
        <Linha
          titulo="Baixar meus dados"
          descricao={
            psicologa
              ? "Um arquivo com os dados da sua conta: cadastro, perfil profissional, plano e aparelhos. Os dados dos seus pacientes não entram aqui."
              : "Um arquivo com os dados da sua conta: cadastro, consultas e documentos que a sua psicóloga compartilhou."
          }
        >
          <Button variant="outline" size="sm" className="h-10 sm:h-8" disabled={exportar.isPending} onClick={() => exportar.mutate()}>
            <Download className="mr-2 h-4 w-4" />
            {exportar.isPending ? "Gerando..." : "Baixar meus dados"}
          </Button>
        </Linha>
        <Separator />
        <Linha
          titulo="Excluir minha conta"
          descricao={
            psicologa
              ? "O pedido vai para o suporte. Os prontuários dos seus pacientes precisam ficar guardados por 5 anos (Resolução CFP nº 001/2009); o resto é apagado."
              : "O pedido vai para o suporte. O seu prontuário fica guardado pela psicóloga por 5 anos, como exige o Conselho Federal de Psicologia; o resto é apagado."
          }
        >
          <Button variant="outline" size="sm" className="h-10 sm:h-8" asChild>
            <a href={pedidoDeExclusao}>
              <UserX className="mr-2 h-4 w-4" />
              Pedir a exclusão da conta
            </a>
          </Button>
        </Linha>
      </CardContent>
    </Card>
  );
}
