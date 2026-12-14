import { useState } from "react";
import { BadgeCheck } from "lucide-react";
import { toast } from "sonner";
import { trpc, type RouterOutputs } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { palavrasDoGenero } from "@shared/genero";

type Convite = RouterOutputs["me"]["convites"][number];

/**
 * Convites de quem cadastrou o e-mail deste paciente (auditoria de 07/12/2026,
 * item 5). A ficha só se liga à conta quando ele clica em "Aceitar"; "Não sou
 * paciente dela" tira o convite e avisa a psicóloga no sino. Aparece no topo de
 * todas as páginas do paciente até ele responder. Com mais de um convite, todos
 * aparecem e ele escolhe (auditoria de 14/12/2026): antes só o mais antigo vinha.
 */
export function ConviteDaPsicologa() {
  const { data: convites = [] } = trpc.me.convites.useQuery(undefined, { retry: false });
  if (!convites.length) return null;
  return (
    <div className="mb-4 space-y-3">
      {convites.length > 1 && (
        <p className="text-sm text-muted-foreground">
          Você tem {convites.length} convites. Aceite só o de quem atende você de verdade; os outros, recuse.
        </p>
      )}
      {convites.map((c) => (
        <CartaoDoConvite key={c.patientId} convite={c} />
      ))}
    </div>
  );
}

function CartaoDoConvite({ convite }: { convite: Convite }) {
  const utils = trpc.useUtils();
  const [confirmarRecusa, setConfirmarRecusa] = useState(false);

  const aceitar = trpc.me.aceitarConvite.useMutation({
    onSuccess: () => {
      // A área inteira muda (consultas, psicóloga, mensagens, Rede): recarrega tudo.
      void utils.invalidate();
      toast.success(`Pronto! Agora você é paciente de ${convite.therapistName ?? "quem te cadastrou"}.`);
    },
    onError: (e) => toast.error(e.message || "Não foi possível aceitar o convite."),
  });
  const recusar = trpc.me.recusarConvite.useMutation({
    onSuccess: () => {
      void utils.invalidate();
      toast.success("Convite recusado. O aviso foi enviado.");
    },
    onError: (e) => toast.error(e.message || "Não foi possível recusar o convite."),
  });

  const nome = convite.therapistName ?? "Quem te atende";
  // Ela/ele/neutro conforme o que quem cadastrou escolheu no Perfil (QA de 09/12/2026).
  const palavras = palavrasDoGenero(convite.therapistGenero);
  const ocupado = aceitar.isPending || recusar.isPending;
  const idDoTexto = `convite-da-psicologa-${convite.patientId}`;

  return (
    <section aria-labelledby={idDoTexto} className="rounded-lg border border-primary/40 bg-primary/5 p-4 text-sm">
      <div className="flex items-start gap-3">
        <BadgeCheck className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden />
        <div className="space-y-3">
          <p id={idDoTexto} className="text-foreground">
            <strong>{nome}</strong>
            {convite.therapistCrp ? ` (CRP ${convite.therapistCrp})` : ""} cadastrou você como paciente.
            Ao aceitar, você vê suas consultas, {palavras.conversaCom} e entra nas videochamadas por aqui.
          </p>
          {confirmarRecusa ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-muted-foreground">{palavras.avisoDaRecusa} Confirma?</span>
              <Button
                size="sm"
                variant="destructive"
                disabled={ocupado}
                onClick={() => recusar.mutate({ patientId: convite.patientId })}
              >
                Sim, {palavras.naoSouPaciente.toLowerCase()}
              </Button>
              <Button size="sm" variant="ghost" disabled={ocupado} onClick={() => setConfirmarRecusa(false)}>
                Voltar
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" disabled={ocupado} onClick={() => aceitar.mutate({ patientId: convite.patientId })}>
                {aceitar.isPending ? "Aceitando..." : "Aceitar"}
              </Button>
              <Button size="sm" variant="outline" disabled={ocupado} onClick={() => setConfirmarRecusa(true)}>
                {palavras.naoSouPaciente}
              </Button>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
