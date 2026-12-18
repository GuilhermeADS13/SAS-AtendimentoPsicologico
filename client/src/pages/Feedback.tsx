import { useState } from "react";
import { toast } from "sonner";
import { CheckCircle2 } from "lucide-react";
import DashboardLayout from "@/components/DashboardLayout";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  ROTULO_DO_TIPO,
  TEXTO_DO_FEEDBACK_MAX,
  TEXTO_DO_FEEDBACK_MIN,
  TIPOS_DE_FEEDBACK,
  type TipoDeFeedback,
} from "@shared/feedback";

const DICA: Record<TipoDeFeedback, string> = {
  sugestao: "O que faria o VozInterior ajudar mais no seu dia a dia?",
  problema: "O que aconteceu, em qual tela e o que você esperava que acontecesse?",
  elogio: "O que está funcionando bem para você?",
};

/**
 * Feedback para a equipe (shared/feedback.ts, pedido de 17/12/2026): sugestão, problema
 * ou elogio. O admin lê em /feedbacks.
 */
export default function Feedback() {
  const [tipo, setTipo] = useState<TipoDeFeedback>("sugestao");
  const [texto, setTexto] = useState("");
  const [enviado, setEnviado] = useState(false);
  const enviar = trpc.feedbacks.enviar.useMutation({
    onSuccess: () => {
      setTexto("");
      setEnviado(true);
      toast.success("Feedback enviado. Obrigado!");
    },
    onError: (e) => toast.error(e.message),
  });
  const tamanho = texto.trim().length;
  const podeEnviar = tamanho >= TEXTO_DO_FEEDBACK_MIN && tamanho <= TEXTO_DO_FEEDBACK_MAX && !enviar.isPending;

  return (
    <DashboardLayout>
      <div className="max-w-3xl space-y-6">
        <div className="space-y-2">
          <h1 className="text-3xl font-bold text-foreground">Feedback</h1>
          <p className="text-muted-foreground">
            Conte para a equipe do VozInterior o que pode melhorar, o que deu problema ou o que você gostou. Lemos
            cada mensagem.
          </p>
        </div>

        {enviado && (
          <div className="flex items-start gap-2 rounded-xl border border-green-600/30 bg-green-50 p-4 text-sm text-green-900 dark:bg-green-500/10 dark:text-green-300">
            <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
            <p>Recebemos o seu feedback. Se quiser contar mais alguma coisa, é só escrever de novo.</p>
          </div>
        )}

        <Card>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label id="tipo-do-feedback">Sobre o quê?</Label>
              <div
                className="inline-flex flex-wrap rounded-xl border border-border bg-card p-1"
                role="group"
                aria-labelledby="tipo-do-feedback"
              >
                {TIPOS_DE_FEEDBACK.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTipo(t)}
                    aria-pressed={tipo === t}
                    className={`rounded-lg px-4 py-1.5 text-sm font-medium transition-colors ${
                      tipo === t ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {ROTULO_DO_TIPO[t]}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="texto-do-feedback">Sua mensagem</Label>
              <Textarea
                id="texto-do-feedback"
                value={texto}
                onChange={(e) => {
                  setTexto(e.target.value);
                  setEnviado(false);
                }}
                placeholder={DICA[tipo]}
                rows={6}
                maxLength={TEXTO_DO_FEEDBACK_MAX}
              />
              <p className="text-xs text-muted-foreground">
                {tamanho}/{TEXTO_DO_FEEDBACK_MAX} caracteres. Não escreva dados de pacientes aqui.
              </p>
            </div>

            <Button disabled={!podeEnviar} onClick={() => enviar.mutate({ tipo, texto })}>
              {enviar.isPending ? "Enviando…" : "Enviar feedback"}
            </Button>
          </CardContent>
        </Card>
      </div>
    </DashboardLayout>
  );
}
