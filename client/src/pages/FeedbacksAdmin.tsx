import { useState } from "react";
import { toast } from "sonner";
import DashboardLayout from "@/components/DashboardLayout";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { formatarData, formatarHora } from "@shared/datas";
import { ROTULO_DO_TIPO, type TipoDeFeedback } from "@shared/feedback";

const COR_DO_TIPO: Record<TipoDeFeedback, string> = {
  problema: "bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-300",
  sugestao: "bg-sky-100 text-sky-900 dark:bg-sky-500/20 dark:text-sky-300",
  elogio: "bg-green-100 text-green-900 dark:bg-green-500/20 dark:text-green-300",
};

/**
 * Feedbacks das assinantes (server/feedbacks.ts, pedido de 17/12/2026). No dia 5 o
 * Telegram lembra de ler os do mês (server/avisosDoAdmin.ts).
 */
export default function FeedbacksAdmin() {
  const [filtro, setFiltro] = useState<"semLer" | "todos">("semLer");
  const utils = trpc.useUtils();
  const lista = trpc.feedbacks.listar.useQuery(undefined, { refetchOnWindowFocus: false });
  const marcar = trpc.feedbacks.marcarLido.useMutation({
    onSuccess: () => utils.feedbacks.listar.invalidate(),
    onError: (e) => toast.error(e.message),
  });
  const todos = lista.data ?? [];
  const semLer = todos.filter((f) => !f.lidoEm);
  const visiveis = filtro === "semLer" ? semLer : todos;

  return (
    <DashboardLayout>
      <div className="max-w-3xl space-y-6">
        <div className="space-y-2">
          <h1 className="text-3xl font-bold text-foreground">Feedbacks das assinantes</h1>
          <p className="text-muted-foreground">
            O que as psicólogas mandam pelo item “Feedback” do menu. No dia 5 de cada mês o Telegram lembra de ler os do
            mês.
          </p>
        </div>

        <div className="inline-flex rounded-xl border border-border bg-card p-1" role="group" aria-label="Filtro">
          {(
            [
              ["semLer", `Sem ler (${semLer.length})`],
              ["todos", `Todos (${todos.length})`],
            ] as const
          ).map(([valor, rotulo]) => (
            <button
              key={valor}
              type="button"
              onClick={() => setFiltro(valor)}
              aria-pressed={filtro === valor}
              className={`rounded-lg px-4 py-1.5 text-sm font-medium transition-colors ${
                filtro === valor ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {rotulo}
            </button>
          ))}
        </div>

        <Card>
          <CardContent>
            {lista.isLoading ? (
              <p className="text-sm text-muted-foreground">Carregando…</p>
            ) : lista.isError ? (
              <p className="text-sm text-amber-700 dark:text-amber-400">Não deu para carregar agora. Tente de novo mais tarde.</p>
            ) : !visiveis.length ? (
              <p className="text-sm text-muted-foreground">
                {filtro === "semLer" ? "Nenhum feedback sem ler." : "Nenhum feedback ainda."}
              </p>
            ) : (
              <ul className="divide-y">
                {visiveis.map((f) => (
                  <li key={f.id} className="space-y-2 py-3 text-sm">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${COR_DO_TIPO[f.tipo]}`}>
                        {ROTULO_DO_TIPO[f.tipo]}
                      </span>
                      <span className="font-medium text-foreground">{f.nome || "Sem nome"}</span>
                      {f.email && <span className="break-all text-muted-foreground">· {f.email}</span>}
                      <span className="text-muted-foreground">
                        · {formatarData(f.createdAt)} às {formatarHora(f.createdAt)}
                      </span>
                    </div>
                    <p className="whitespace-pre-wrap break-words text-foreground">{f.texto}</p>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={marcar.isPending}
                      onClick={() => marcar.mutate({ id: f.id, lido: !f.lidoEm })}
                    >
                      {f.lidoEm ? "Marcar como não lido" : "Marcar como lido"}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </DashboardLayout>
  );
}
