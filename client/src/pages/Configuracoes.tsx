import { ReactNode, useEffect, useState } from "react";
import { formatarMesAno } from "@shared/datas";
import { mascaraTelefone, telefoneParaExibir } from "@shared/telefone";
import { authDaConta, supabase } from "@/lib/supabase";
import { AVISO_DA_DEMONSTRACAO, emDemonstracao } from "@/lib/demonstracao";
import { trpc } from "@/lib/trpc";
import { useRole } from "@/hooks/useRole";
import { iniciais } from "@/lib/iniciais";
import { toast } from "sonner";
import DashboardLayout from "@/components/DashboardLayout";
import PatientProfile from "./PatientProfile";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { getPasswordChecks, validatePassword, PASSWORD_RULE_LABELS } from "@shared/passwordPolicy";
import { MENSAGEM_SENHA_VAZADA } from "@shared/senhaVazada";
import { mensagemDeErroDeAcesso } from "@shared/erroDeAcesso";
import { senhaVazadaNoNavegador } from "@/lib/senhaVazada";
import { Check, X, Mail, KeyRound, Phone, ShieldCheck, Info } from "lucide-react";
import { SugestaoDeEmail } from "@/components/SugestaoDeEmail";
import { linkWhatsAppDoSuporte } from "@/lib/suporte";

/** Sem acesso ao e-mail atual não dá para receber o código: a troca passa pelo suporte. */
const SUPORTE_PARA_TROCAR_EMAIL =
  linkWhatsAppDoSuporte("Olá! Perdi o acesso ao e-mail da minha conta no VozInterior e preciso trocar.") ??
  "mailto:suportevozinterior@gmail.com?subject=" + encodeURIComponent("Perdi o acesso ao e-mail da minha conta");
import { AplicativoCard, AvisosPorEmailCard, MeusDados, SegurancaDaConta, VigiaDaLumaCard, VinculoComAPsicologa } from "@/components/ConfiguracoesDaConta";

/**
 * Configurações da conta: e-mail, senha e telefone.
 *
 * Uma página só para os dois papéis, porque e-mail e senha são da CONTA
 * (Supabase Auth), não do papel. O telefone mora em tabelas diferentes
 * (`therapists` ou `patients`), mas o servidor resolve isso — aqui é um campo só.
 *
 * Layout em linhas (rótulo à esquerda, valor e ação à direita): os rótulos viram
 * um índice que se lê de cima a baixo, sem precisar ler campo por campo. Cada
 * linha mostra o VALOR ATUAL antes de qualquer campo de edição — numa tela de
 * configurações a primeira pergunta é "o que está valendo hoje?", não "o que eu
 * quero escrever?".
 *
 * As trocas sensíveis (e-mail e senha) acontecem em diálogo, não em campo solto
 * na página. Dois motivos: a senha atual só aparece quando ela é realmente
 * necessária (um campo de senha permanente na tela convida o navegador a
 * preencher sozinho e confunde quem só passou para conferir o telefone), e a
 * ação fica explícita — ninguém troca o e-mail sem ter aberto "Alterar e-mail".
 *
 * Por que pedir a senha atual: o Supabase permite `updateUser` com a sessão
 * aberta, sem reconfirmar nada. Num sistema com dado clínico isso é perigoso —
 * quem alcançar um computador destravado trocaria e-mail e senha e tomaria a
 * conta. Reautenticar fecha essa porta.
 */

/** Linha de configuração: rótulo e explicação à esquerda, conteúdo à direita. */
function Linha({
  titulo,
  descricao,
  children,
}: {
  titulo: string;
  descricao: string;
  children: ReactNode;
}) {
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

/** Valor atual de um campo. Sem valor, diz isso em vez de ficar em branco. */
function ValorAtual({ valor, vazio }: { valor?: string | null; vazio: string }) {
  if (!valor) {
    return <p className="text-sm italic text-muted-foreground">{vazio}</p>;
  }
  return <p className="text-sm font-medium break-all text-foreground">{valor}</p>;
}

export default function Configuracoes() {
  const utils = trpc.useUtils();
  const { data: contato, isLoading } = trpc.me.contato.useQuery();
  const { user, isTherapist, isAdmin } = useRole();

  const [dialogoEmail, setDialogoEmail] = useState(false);
  const [novoEmail, setNovoEmail] = useState("");
  const [senhaParaEmail, setSenhaParaEmail] = useState("");
  const [salvandoEmail, setSalvandoEmail] = useState(false);
  // Troca de e-mail em 2 passos: "dados" (novo e-mail + senha) e "codigo".
  const [etapaEmail, setEtapaEmail] = useState<"dados" | "codigo">("dados");
  // Dois códigos: um chega no e-mail atual (prova que é a dona da conta), outro no novo.
  const [codigoAtual, setCodigoAtual] = useState("");
  const [codigoNovo, setCodigoNovo] = useState("");
  const [precisaDoAtual, setPrecisaDoAtual] = useState(true);
  const pedirCodigoEmail = trpc.me.requestEmailChange.useMutation();
  const confirmarTrocaEmail = trpc.me.confirmEmailChange.useMutation();

  const [dialogoSenha, setDialogoSenha] = useState(false);
  const [senhaAtual, setSenhaAtual] = useState("");
  const [novaSenha, setNovaSenha] = useState("");
  const [salvandoSenha, setSalvandoSenha] = useState(false);
  const checks = getPasswordChecks(novaSenha);

  const [editandoTelefone, setEditandoTelefone] = useState(false);
  const [telefone, setTelefone] = useState("");
  // Paciente que a psicóloga ainda não cadastrou: o celular fica na conta e é
  // editado aqui (com ficha, ele é editado em "Meus dados").
  const celularNaConta = !isTherapist && contato?.temFicha === false;

  // Conta que só entra pelo Google: não tem senha, então trocar senha ou e-mail
  // (os dois pedem a senha atual) não se aplica.
  const [soGoogle, setSoGoogle] = useState(false);
  useEffect(() => {
    void supabase?.auth.getSession().then(({ data }) => {
      const provedores = (data.session?.user.app_metadata?.providers as string[] | undefined) ?? [];
      setSoGoogle(provedores.length > 0 && !provedores.includes("email"));
    });
  }, []);

  // Só preenche quando os dados chegam: iniciar o input com "" e sobrescrever
  // depois apagaria o que a pessoa já tivesse digitado.
  useEffect(() => {
    if (contato) setTelefone(contato.phone ?? "");
  }, [contato]);

  const salvarTelefone = trpc.me.updatePhone.useMutation({
    onSuccess: async () => {
      toast.success("Telefone atualizado.");
      setEditandoTelefone(false);
      // Sem ficha, o celular foi para a conta: renova a sessão para a tela já ler o novo.
      if (celularNaConta) await authDaConta()?.refreshSession();
      utils.me.contato.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });

  /**
   * Confirma que quem está na frente do computador sabe a senha.
   * Reautenticar renova a sessão do próprio usuário — não desloga nem troca de
   * conta. Devolve `true` se a senha confere.
   */
  const conferirSenhaAtual = async (senha: string) => {
    const auth = authDaConta();
    if (!auth || !contato?.email) return false;
    const { error } = await auth.signInWithPassword({
      email: contato.email,
      password: senha,
    });
    if (error) {
      toast.error("Senha atual incorreta.");
      return false;
    }
    return true;
  };

  // Na demonstração a sessão aberta neste navegador pode ser de uma conta real:
  // a troca de e-mail ou senha nem abre (auditoria de 14/12/2026).
  const abrirTroca = (abrir: () => void) => () => {
    if (emDemonstracao()) toast.info(AVISO_DA_DEMONSTRACAO);
    else abrir();
  };

  const fecharDialogoEmail = () => {
    setDialogoEmail(false);
    setEtapaEmail("dados");
    setNovoEmail("");
    setSenhaParaEmail("");
    setCodigoAtual("");
    setCodigoNovo("");
  };

  // Passo 1: confere a senha atual e pede os códigos (um em cada e-mail).
  const solicitarCodigoEmail = async () => {
    const alvo = novoEmail.trim();
    if (!alvo) {
      toast.error("Digite o novo e-mail.");
      return;
    }
    if (alvo.toLowerCase() === (contato?.email ?? "").toLowerCase()) {
      toast.error("Este já é o seu e-mail atual.");
      return;
    }
    setSalvandoEmail(true);
    try {
      if (!(await conferirSenhaAtual(senhaParaEmail))) return;
      const enviado = await pedirCodigoEmail.mutateAsync({ novoEmail: alvo });
      setPrecisaDoAtual(enviado.precisaDoAtual);
      // Maior e por mais tempo: era um aviso pequeno no canto, que sumia antes de a
      // pessoa ler para onde o código foi.
      toast.success(enviado.precisaDoAtual ? "Códigos enviados!" : "Código enviado!", {
        description: enviado.precisaDoAtual
          ? "Um no e-mail atual e outro no novo. Confira a caixa de entrada (e o spam) dos dois."
          : "Confira a caixa de entrada (e o spam) do e-mail novo.",
        duration: 12_000,
        classNames: { title: "text-base font-semibold", description: "text-sm" },
      });
      setEtapaEmail("codigo");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível enviar o código.");
    } finally {
      setSalvandoEmail(false);
    }
  };

  // Passo 2: confirma os códigos; o servidor troca o e-mail (admin) e devolve o novo.
  const codigosCompletos = codigoNovo.trim().length >= 4 && (!precisaDoAtual || codigoAtual.trim().length >= 4);
  const confirmarCodigoEmail = async () => {
    if (!codigosCompletos) {
      toast.error(precisaDoAtual ? "Digite os dois códigos: o do e-mail atual e o do novo." : "Digite o código que chegou no e-mail novo.");
      return;
    }
    setSalvandoEmail(true);
    try {
      await confirmarTrocaEmail.mutateAsync({ codigoAtual: precisaDoAtual ? codigoAtual.trim() : "", codigoNovo: codigoNovo.trim() });
      // O token da sessão ainda tem o e-mail antigo; atualiza para o novo.
      try {
        await authDaConta()?.refreshSession();
      } catch {
        /* segue: na próxima entrada já usa o e-mail novo */
      }
      utils.me.contato.invalidate();
      utils.auth.me.invalidate();
      toast.success("E-mail alterado! Use o novo e-mail no próximo login.");
      fecharDialogoEmail();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível confirmar o código.");
    } finally {
      setSalvandoEmail(false);
    }
  };

  const trocarSenha = async () => {
    if (!supabase) return;
    const erro = validatePassword(novaSenha);
    if (erro) {
      toast.error(erro);
      return;
    }
    if (novaSenha === senhaAtual) {
      toast.error("A nova senha precisa ser diferente da atual.");
      return;
    }
    setSalvandoSenha(true);
    try {
      // Senha que já vazou na internet (HIBP; a senha não sai do navegador).
      if (await senhaVazadaNoNavegador(novaSenha, (prefixo) => utils.auth.faixaDeSenhasVazadas.fetch({ prefixo }))) {
        toast.error(MENSAGEM_SENHA_VAZADA, { duration: 8000 });
        return;
      }
      if (!(await conferirSenhaAtual(senhaAtual))) return;
      const auth = authDaConta();
      if (!auth) return;
      const { error } = await auth.updateUser({ password: novaSenha });
      if (error) throw error;
      // Quem estivesse com a conta aberta em outro aparelho continuaria dentro com a
      // senha nova: encerra as outras sessões (esta segue). Se falhar, a senha já
      // mudou; só não dá o aviso dos aparelhos.
      const { error: erroSessoes } = await auth.signOut({ scope: "others" });
      toast.success(erroSessoes ? "Senha alterada." : "Senha alterada. Os outros aparelhos foram desconectados.");
      setSenhaAtual("");
      setNovaSenha("");
      setDialogoSenha(false);
    } catch (e) {
      toast.error(mensagemDeErroDeAcesso(e, "Não foi possível trocar a senha."));
    } finally {
      setSalvandoSenha(false);
    }
  };

  // "Admin", e não "Administradora": o papel não presume gênero (relatório de 07/12/2026).
  const papel = isAdmin ? "Admin" : isTherapist ? "Psicóloga" : "Paciente";
  const desde = user?.createdAt
    ? formatarMesAno(user.createdAt)
    : null;

  return (
    <DashboardLayout>
      <div className="space-y-6 max-w-3xl">
        <div className="space-y-2">
          <h1 className="text-3xl font-bold text-foreground">Configurações da conta</h1>
          <p className="text-muted-foreground">
            Seus dados de acesso e contato. Alterações aqui valem para todos os seus
            dispositivos.
          </p>
        </div>

        {/* Identificação: quem está logado, antes de qualquer campo editável.
            Evita a pessoa trocar a senha achando que está em outra conta. */}
        <Card>
          <CardContent className="flex flex-wrap items-center gap-4 py-5">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-primary/10 text-base font-semibold text-primary">
              {iniciais(user?.name || contato?.email || "?")}
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <p className="truncate font-semibold text-foreground">
                {user?.name || "Sua conta"}
              </p>
              <p className="truncate text-sm text-muted-foreground">{contato?.email}</p>
            </div>
            <div className="flex flex-col items-end gap-1">
              <Badge variant="secondary">{papel}</Badge>
              {desde && (
                <span className="text-xs text-muted-foreground">Desde {desde}</span>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Paciente: o cadastro (nome, telefone, nascimento, endereço, foto) vive
            AQUI, não numa aba separada — por isso a aba "Meu Cadastro" saiu do
            menu. O telefone dele vem deste formulário, então a seção "Contato"
            abaixo não aparece para o paciente (evita dois campos de telefone). */}
        {!isTherapist && <PatientProfile embedded />}

        {/* O tour destaca Acesso E Contato juntos: o texto do passo fala dos dois. */}
        <div className="space-y-6" data-tour="config-acesso">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-primary" />
              Acesso
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            <Linha
              titulo="E-mail de acesso"
              descricao="É com ele que você entra no sistema e recebe os avisos das consultas."
            >
              <div className="flex flex-wrap items-center gap-3">
                <Mail className="w-4 h-4 shrink-0 text-muted-foreground" />
                {isLoading ? (
                  <p className="text-sm text-muted-foreground">Carregando...</p>
                ) : (
                  <ValorAtual valor={contato?.email} vazio="Nenhum e-mail definido" />
                )}
              </div>
              {soGoogle ? (
                <p className="text-xs text-muted-foreground">É o e-mail da sua conta Google.</p>
              ) : (
                <Button variant="outline" size="sm" className="h-10 sm:h-8" onClick={abrirTroca(() => setDialogoEmail(true))}>
                  Alterar e-mail
                </Button>
              )}
            </Linha>

            <Separator />

            <Linha
              titulo="Senha"
              descricao={
                soGoogle
                  ? "Como você entra no sistema."
                  : "Usada para entrar. Pedimos a senha atual antes de trocar, para ninguém alterar seus dados de acesso por você."
              }
            >
              {soGoogle ? (
                <div className="flex items-start gap-3">
                  <KeyRound className="mt-0.5 w-4 h-4 shrink-0 text-muted-foreground" />
                  <p className="text-sm text-foreground">
                    Você entra com o Google, então esta conta não tem senha aqui. Para mudar a senha, use a sua conta Google.
                  </p>
                </div>
              ) : (
                <>
                  <div className="flex items-center gap-3">
                    <KeyRound className="w-4 h-4 shrink-0 text-muted-foreground" />
                    <p className="text-sm font-medium tracking-widest text-foreground">••••••••</p>
                  </div>
                  <Button variant="outline" size="sm" className="h-10 sm:h-8" onClick={abrirTroca(() => setDialogoSenha(true))}>
                    Alterar senha
                  </Button>
                </>
              )}
            </Linha>
          </CardContent>
        </Card>

        {(isTherapist || celularNaConta) && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Phone className="w-5 h-5 text-primary" />
              Contato
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            <Linha
              titulo="Telefone"
              descricao={
                isTherapist
                  ? "Contato que aparece para os seus pacientes."
                  : "É por ele que a sua psicóloga fala com você fora do sistema."
              }
            >
              {editandoTelefone ? (
                <>
                  <div className="space-y-2">
                    <Label htmlFor="telefone" className="sr-only">
                      Telefone de contato
                    </Label>
                    <Input
                      id="telefone"
                      type="tel"
                      autoComplete="tel"
                      autoFocus
                      placeholder="(00) 00000-0000"
                      maxLength={20}
                      value={telefone}
                      onChange={(e) => setTelefone(celularNaConta ? mascaraTelefone(e.target.value) : e.target.value)}
                      className="max-w-xs"
                    />
                  </div>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      onClick={() => salvarTelefone.mutate({ phone: telefone.trim() })}
                      disabled={salvarTelefone.isPending}
                      className="h-10 sm:h-8 bg-primary hover:bg-primary/90"
                    >
                      {salvarTelefone.isPending ? "Salvando..." : "Salvar"}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-10 sm:h-8"
                      disabled={salvarTelefone.isPending}
                      onClick={() => {
                        // Volta ao valor do servidor: sair da edição não pode
                        // deixar o rascunho na tela como se fosse o salvo.
                        setTelefone(contato?.phone ?? "");
                        setEditandoTelefone(false);
                      }}
                    >
                      Cancelar
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex items-center gap-3">
                    <Phone className="w-4 h-4 shrink-0 text-muted-foreground" />
                    {isLoading ? (
                      <p className="text-sm text-muted-foreground">Carregando...</p>
                    ) : (
                      <ValorAtual valor={contato?.phone ? telefoneParaExibir(contato.phone) : null} vazio="Nenhum telefone cadastrado" />
                    )}
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-10 sm:h-8"
                    disabled={isLoading}
                    onClick={() => setEditandoTelefone(true)}
                  >
                    {contato?.phone ? "Alterar telefone" : "Adicionar telefone"}
                  </Button>
                </>
              )}
            </Linha>
          </CardContent>
        </Card>
        )}
        </div>

        <SegurancaDaConta confirmaAparelho={isTherapist || isAdmin} />
        {(isTherapist || isAdmin) && <VigiaDaLumaCard />}
        <AplicativoCard />
        <AvisosPorEmailCard psicologa={isTherapist} />
        {!isTherapist && !isAdmin && <VinculoComAPsicologa />}
        <MeusDados psicologa={isTherapist || isAdmin} />
      </div>

      <Dialog open={dialogoEmail} onOpenChange={(o) => (o ? setDialogoEmail(true) : fecharDialogoEmail())}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Alterar e-mail de acesso</DialogTitle>
            <DialogDescription>
              Hoje sua conta usa <strong className="break-all">{contato?.email}</strong>.
            </DialogDescription>
          </DialogHeader>
          {etapaEmail === "dados" ? (
            <>
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="novo-email">Novo e-mail</Label>
                  <Input
                    id="novo-email"
                    type="email"
                    /* "off": com autoComplete="email" o navegador preenchia o campo
                       com o e-mail ATUAL, e a tela nascia parecendo já preenchida. */
                    autoComplete="off"
                    value={novoEmail}
                    onChange={(e) => setNovoEmail(e.target.value)}
                  />
                  <SugestaoDeEmail email={novoEmail} aoAceitar={setNovoEmail} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="senha-email">Senha atual</Label>
                  <Input
                    id="senha-email"
                    type="password"
                    autoComplete="current-password"
                    value={senhaParaEmail}
                    onChange={(e) => setSenhaParaEmail(e.target.value)}
                  />
                </div>
                <p className="flex gap-2 rounded-md bg-muted p-3 text-xs leading-relaxed text-muted-foreground">
                  <Info className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Enviaremos um código para o e-mail <strong>atual</strong> e outro para o{" "}
                    <strong>novo</strong>. A troca só vale depois que você digitar os dois —
                    até lá, continue entrando com o e-mail atual.
                  </span>
                </p>
                <p className="text-xs text-muted-foreground">
                  Não tem mais acesso ao e-mail atual?{" "}
                  <a
                    href={SUPORTE_PARA_TROCAR_EMAIL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium text-primary underline underline-offset-4"
                  >
                    Fale com o suporte
                  </a>
                  : conferimos que é você e fazemos a troca.
                </p>
              </div>
              <DialogFooter>
                <Button variant="ghost" onClick={fecharDialogoEmail}>
                  Cancelar
                </Button>
                <Button
                  onClick={solicitarCodigoEmail}
                  disabled={salvandoEmail || !novoEmail || !senhaParaEmail}
                  className="bg-primary hover:bg-primary/90"
                >
                  {salvandoEmail ? "Enviando..." : "Enviar código"}
                </Button>
              </DialogFooter>
            </>
          ) : (
            <>
              <div className="space-y-4">
                {precisaDoAtual && (
                  <div className="space-y-2">
                    <Label htmlFor="codigo-email-atual">
                      Código do e-mail atual <span className="break-all font-normal text-muted-foreground">({contato?.email})</span>
                    </Label>
                    <Input
                      id="codigo-email-atual"
                      inputMode="numeric"
                      autoComplete="off"
                      placeholder="000000"
                      maxLength={6}
                      value={codigoAtual}
                      onChange={(e) => setCodigoAtual(e.target.value.replace(/\D/g, ""))}
                      className="text-center text-lg tracking-[0.4em]"
                    />
                  </div>
                )}
                <div className="space-y-2">
                  <Label htmlFor="codigo-email-novo">
                    Código do e-mail novo <span className="break-all font-normal text-muted-foreground">({novoEmail})</span>
                  </Label>
                  <Input
                    id="codigo-email-novo"
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder="000000"
                    maxLength={6}
                    value={codigoNovo}
                    onChange={(e) => setCodigoNovo(e.target.value.replace(/\D/g, ""))}
                    className="text-center text-lg tracking-[0.4em]"
                  />
                </div>
                <p className="flex gap-2 rounded-md bg-muted p-3 text-xs leading-relaxed text-muted-foreground">
                  <Info className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    {precisaDoAtual
                      ? "Cada e-mail recebeu um código diferente. Eles valem por 15 minutos."
                      : "O código vale por 15 minutos."}
                  </span>
                </p>
              </div>
              <DialogFooter>
                <Button variant="ghost" onClick={() => setEtapaEmail("dados")} disabled={salvandoEmail}>
                  Voltar
                </Button>
                <Button
                  onClick={confirmarCodigoEmail}
                  disabled={salvandoEmail || !codigosCompletos}
                  className="bg-primary hover:bg-primary/90"
                >
                  {salvandoEmail ? "Confirmando..." : "Confirmar troca"}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={dialogoSenha} onOpenChange={setDialogoSenha}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Alterar senha</DialogTitle>
            <DialogDescription>
              Você continua conectada neste dispositivo depois de trocar.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="senha-atual">Senha atual</Label>
              <Input
                id="senha-atual"
                type="password"
                autoComplete="current-password"
                value={senhaAtual}
                onChange={(e) => setSenhaAtual(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="nova-senha">Nova senha</Label>
              <Input
                id="nova-senha"
                type="password"
                autoComplete="new-password"
                value={novaSenha}
                onChange={(e) => setNovaSenha(e.target.value)}
              />
              {novaSenha.length > 0 && (
                <ul className="space-y-1 pt-1">
                  {PASSWORD_RULE_LABELS.map(({ key, label }) => {
                    const ok = checks[key];
                    return (
                      <li
                        key={key}
                        className={`flex items-center gap-2 text-xs ${
                          ok ? "text-green-700 dark:text-green-400" : "text-muted-foreground"
                        }`}
                      >
                        {ok ? (
                          <Check className="w-3 h-3 shrink-0" />
                        ) : (
                          <X className="w-3 h-3 shrink-0" />
                        )}
                        {label}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDialogoSenha(false)}>
              Cancelar
            </Button>
            <Button
              onClick={trocarSenha}
              disabled={salvandoSenha || !senhaAtual || !novaSenha}
              className="bg-primary hover:bg-primary/90"
            >
              {salvandoSenha ? "Salvando..." : "Salvar nova senha"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </DashboardLayout>
  );
}
