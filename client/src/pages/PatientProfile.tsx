import { useEffect, useState } from "react";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { supabase } from "@/lib/supabase";
import { mascaraTelefone } from "@shared/telefone";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AvatarUpload } from "@/components/AvatarUpload";
import { iniciais } from "@/lib/iniciais";
import { UserRound, BadgeCheck, Clock } from "lucide-react";

function toDateInput(value: unknown): string {
  if (!value) return "";
  const d = new Date(value as string);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10);
}

/**
 * Cadastro do paciente. `embedded` = renderizado DENTRO de outra página (a de
 * Configurações da conta): aí some o título/wrapper próprios, para virar só mais
 * uma seção. Solto (sem embedded) mantém o cabeçalho "Meu Cadastro".
 */
export default function PatientProfile({ embedded = false }: { embedded?: boolean }) {
  const { user } = useAuth();
  const utils = trpc.useUtils();
  const { data: profile, isLoading } = trpc.me.profile.useQuery();

  const [form, setForm] = useState({
    firstName: "",
    lastName: "",
    phone: "",
    dateOfBirth: "",
    address: "",
    photoKey: "",
  });

  // Quem inicia o vínculo é a psicóloga: ela cadastra o paciente pelo e-mail, e
  // este `convite` é aquele registro esperando o paciente aceitar.
  // Com mais de um convite, os dados vêm do primeiro; o paciente escolhe qual aceitar no topo.
  const { data: convites = [], isLoading: carregandoConvite } = trpc.me.convites.useQuery(
    undefined,
    { enabled: !isLoading && !profile },
  );
  const convite = convites[0];

  // Sem cadastro e sem convite: não há o que salvar — o servidor recusaria.
  const semConvite = !isLoading && !profile && !carregandoConvite && !convite;
  // Com convite, o cadastro só abre depois do "Aceitar" (auditoria de 07/12/2026, item 5).
  const aguardandoAceite = !isLoading && !profile && Boolean(convite);

  // Celular informado ao criar a conta (fica nos dados da conta, como no cadastro
  // por e-mail ou no "Falta pouco" do Google): entra quando a psicóloga não pôs um.
  const [celularDaConta, setCelularDaConta] = useState("");
  useEffect(() => {
    void supabase?.auth.getSession().then(({ data }) => {
      const telefone = data.session?.user.user_metadata?.telefone;
      if (typeof telefone === "string" && telefone) setCelularDaConta(mascaraTelefone(telefone));
    });
  }, []);

  useEffect(() => {
    if (profile) {
      setForm({
        firstName: profile.firstName ?? "",
        lastName: profile.lastName ?? "",
        // A ficha é ligada à conta no 1º acesso, antes de o servidor copiar o
        // celular do cadastro para ela: enquanto isso, vale o da conta.
        phone: profile.phone || celularDaConta,
        dateOfBirth: toDateInput(profile.dateOfBirth),
        address: profile.address ?? "",
        photoKey: profile.photoKey ?? "",
      });
      return;
    }
    // Cadastrado pela psicóloga: reaproveita o que ela já digitou, em vez de
    // fazer o paciente redigitar o próprio nome e telefone.
    if (convite) {
      setForm((f) => ({
        ...f,
        firstName: f.firstName || convite.firstName || "",
        lastName: f.lastName || convite.lastName || "",
        phone: f.phone || convite.phone || celularDaConta,
      }));
      return;
    }
    // Ainda sem cadastro: aproveita o nome informado na criação da conta,
    // para o paciente não precisar digitar de novo. Só depois de saber que não há
    // convite: antes, o nome da conta (o do Google, por exemplo) entrava enquanto o
    // convite carregava e tomava o lugar do que a psicóloga digitou.
    if (semConvite && user?.name) {
      const [first, ...rest] = user.name.trim().split(/\s+/);
      setForm((f) => ({
        ...f,
        firstName: f.firstName || first || "",
        lastName: f.lastName || rest.join(" "),
      }));
    }
  }, [profile, user, convite, celularDaConta, semConvite]);

  const save = trpc.me.saveProfile.useMutation({
    onSuccess: () => {
      utils.me.profile.invalidate();
      utils.me.therapist.invalidate();
      // O nome da conta muda junto (topo/menu leem auth.me) — recarrega para
      // refletir na hora.
      utils.auth.me.invalidate();
      toast.success("Cadastro salvo!");
    },
    onError: (e) => toast.error(e.message || "Erro ao salvar"),
  });

  // Quem pediu acesso profissional fez isso na criação da conta ("Você é
  // psicólogo(a)?"). Aqui só acompanha o andamento — não há formulário: para
  // quem se cadastrou como paciente, pedir CRP nesta tela não faz sentido.
  const { data: request } = trpc.me.therapistRequest.useQuery();

  const handleSave = () => {
    if (!form.firstName.trim() || !form.lastName.trim()) {
      toast.error("Informe nome e sobrenome.");
      return;
    }
    // Telefone é obrigatório: é por ele que a psicóloga te avisa/lembra pelo
    // WhatsApp. Sem DDD + número o link não abre uma conversa real.
    if (form.phone.replace(/\D/g, "").length < 10) {
      toast.error("Informe um telefone com DDD — é por ele que sua psicóloga te contata no WhatsApp.");
      return;
    }
    save.mutate({
      firstName: form.firstName,
      lastName: form.lastName,
      phone: form.phone,
      dateOfBirth: form.dateOfBirth || undefined,
      address: form.address || undefined,
      photoKey: form.photoKey,
    });
  };

  return (
    <div className={embedded ? "space-y-6" : "space-y-6 max-w-2xl"}>
      {!embedded && (
        <div className="space-y-2">
          <h1 className="text-3xl font-bold text-foreground">Meu Cadastro</h1>
          <p className="text-muted-foreground">
            Seus dados de contato para o atendimento.
          </p>
        </div>
      )}

      {/* Sem convite não há o que salvar: quem cria o cadastro é a psicóloga.
          Melhor dizer isso aqui do que deixar a pessoa preencher tudo e tomar
          um erro no botão. */}
      {semConvite && (
        <Card className="border-primary/40 bg-primary/5">
          <CardContent className="flex items-start gap-3">
            <Clock className="w-5 h-5 text-primary shrink-0 mt-0.5" />
            <p className="text-sm text-foreground">
              <strong>Seu cadastro é feito pela sua psicóloga.</strong> Peça a ela
              para cadastrar o e-mail <strong>{user?.email}</strong> — o mesmo
              desta conta. Assim que ela fizer, seus dados aparecem aqui.
            </p>
          </CardContent>
        </Card>
      )}

      <Card data-tour="config-dados">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <UserRound className="w-5 h-5 text-primary" />
            {/* Embutido em Configurações, o e-mail já está no topo da página —
                aqui vira só o rótulo da seção. */}
            {embedded ? "Meus dados" : user?.email}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {isLoading || carregandoConvite ? (
            <p className="text-muted-foreground">Carregando...</p>
          ) : aguardandoAceite ? (
            // O convite com "Aceitar" fica no topo da página (ConviteDaPsicologa, no layout).
            <p className="flex items-start gap-2 text-sm text-muted-foreground">
              <BadgeCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
              {convites.length > 1
                ? "Aceite um dos convites, no topo da página, para preencher seu cadastro."
                : `Aceite o convite de ${convite?.therapistName ?? "sua psicóloga"}, no topo da página, para preencher seu cadastro.`}
            </p>
          ) : semConvite ? (
            <p className="text-sm text-muted-foreground">
              O formulário aparece assim que sua psicóloga cadastrar este e-mail.
            </p>
          ) : (
            <>
              <div className="space-y-2">
                <Label>Foto (opcional)</Label>
                <AvatarUpload
                  value={form.photoKey}
                  onChange={(photoKey) => setForm({ ...form, photoKey })}
                  fallback={iniciais(`${form.firstName} ${form.lastName}`.trim() || user?.name)}
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="firstName">Nome *</Label>
                  <Input
                    id="firstName"
                    value={form.firstName}
                    onChange={(e) => setForm({ ...form, firstName: e.target.value })}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="lastName">Sobrenome *</Label>
                  <Input
                    id="lastName"
                    value={form.lastName}
                    onChange={(e) => setForm({ ...form, lastName: e.target.value })}
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="phone">Telefone *</Label>
                  <Input
                    id="phone"
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    placeholder="(81) 99999-9999"
                  />
                  <p className="text-xs text-muted-foreground">
                    Sua psicóloga usa para te avisar e lembrar das consultas pelo WhatsApp.
                  </p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="dateOfBirth">Data de Nascimento</Label>
                  <Input
                    id="dateOfBirth"
                    type="date"
                    // Calendário só entre 1900 e hoje (o servidor confere de novo).
                    min="1900-01-01"
                    max={new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" })}
                    value={form.dateOfBirth}
                    onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })}
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="address">Endereço</Label>
                <Input
                  id="address"
                  value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                />
              </div>
              <Button
                onClick={handleSave}
                disabled={save.isPending}
                className="bg-primary hover:bg-primary/90"
              >
                {save.isPending ? "Salvando..." : "Salvar cadastro"}
              </Button>
            </>
          )}
        </CardContent>
      </Card>

      {/* Só aparece para quem pediu acesso profissional no cadastro. */}
      {request && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <BadgeCheck className="w-5 h-5 text-primary" />
              Acesso profissional
            </CardTitle>
          </CardHeader>
          <CardContent>
            {request.status === "pending" ? (
              <p className="text-sm text-muted-foreground">
                ⏳ Sua solicitação (CRP <strong>{request.crp}</strong>) está{" "}
                <strong>em análise</strong>. Você será liberado(a) assim que o CRP for
                verificado no Cadastro Nacional de Psicólogos.
              </p>
            ) : request.status === "rejected" ? (
              <p className="text-sm text-destructive">
                Sua solicitação (CRP <strong>{request.crp}</strong>) não foi aprovada.
                Se acredita que houve um engano, entre em contato com a clínica.
              </p>
            ) : (
              <p className="text-sm text-muted-foreground">
                ✅ Acesso profissional aprovado (CRP <strong>{request.crp}</strong>).
              </p>
            )}
          </CardContent>
        </Card>
      )}

    </div>
  );
}
