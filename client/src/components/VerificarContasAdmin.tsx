import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { RefreshCw } from "lucide-react";
import { formatarHora } from "@shared/datas";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

const GRUPOS = [
  { id: "conta", titulo: "Conta e vínculo" },
  { id: "agenda", titulo: "Agenda" },
  { id: "emails", titulo: "E-mails e uso" },
  { id: "assinatura", titulo: "Assinatura" },
] as const;

type Item = {
  marca: string;
  nivel: "atencao" | "aviso";
  quem: string;
  email: string | null;
  problema: string;
  oQueFazer: string;
};

function Linha({ a, acao }: { a: Item; acao: ReactNode }) {
  return (
    <li className="space-y-1 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span
          className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
            a.nivel === "atencao"
              ? "bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-300"
              : "bg-muted text-muted-foreground"
          }`}
        >
          {a.nivel === "atencao" ? "Resolver" : "Olhar"}
        </span>
        <span className="font-medium text-foreground">{a.quem}</span>
        {a.email && <span className="break-all text-muted-foreground">· {a.email}</span>}
      </div>
      <p className="text-foreground">{a.problema}</p>
      <p className="text-muted-foreground">{a.oQueFazer}</p>
      {acao}
    </li>
  );
}

/**
 * Suporte: confere todas as contas e mostra o que está fora do lugar, com o que fazer
 * (server/verificador.ts, pedido de 17/12/2026). Só mostra: quem resolve é a
 * psicóloga, o paciente ou o admin, cada um pela própria tela. "Já vi, ignorar" tira o
 * item da lista e do Telegram até o problema mudar.
 */
export function VerificarContasAdmin() {
  const utils = trpc.useUtils();
  const { data, isLoading, isFetching, refetch } = trpc.admin.verificarContas.useQuery(undefined, {
    refetchOnWindowFocus: false,
  });
  const [verIgnorados, setVerIgnorados] = useState(false);
  const aoMudar = {
    onSuccess: () => utils.admin.verificarContas.invalidate(),
    onError: (e: { message: string }) => toast.error(e.message),
  };
  const ignorar = trpc.admin.ignorarAchado.useMutation(aoMudar);
  const voltar = trpc.admin.voltarAMostrarAchado.useMutation(aoMudar);
  const mexendo = ignorar.isPending || voltar.isPending;

  const todos = data?.achados ?? [];
  const achados = todos.filter((a) => !a.ignorado);
  const ignorados = todos.filter((a) => a.ignorado);
  const paraResolver = achados.filter((a) => a.nivel === "atencao").length;
  const paraOlhar = achados.length - paraResolver;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold text-foreground">Verificar contas</h2>
        <Button size="sm" variant="outline" className="h-9" disabled={isFetching} onClick={() => refetch()}>
          <RefreshCw className={`mr-2 size-4 ${isFetching ? "animate-spin" : ""}`} />
          {isFetching ? "Verificando..." : "Verificar de novo"}
        </Button>
      </div>
      <Card>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Confere conta e vínculo, agenda, e-mails e assinatura de todas as contas. Só mostra: nada é corrigido daqui.
            Toda segunda às 9h o resumo chega no Telegram.
          </p>
          {isLoading ? (
            <p className="text-sm text-muted-foreground">Verificando…</p>
          ) : !data ? (
            <p className="text-sm text-amber-700 dark:text-amber-400">Não deu para verificar agora. Tente de novo mais tarde.</p>
          ) : !achados.length ? (
            <p className="text-sm font-medium text-green-700 dark:text-green-400">
              Tudo certo: nenhuma conta com problema (verificado às {formatarHora(data.geradoEm)}).
            </p>
          ) : (
            <>
              <p className="text-sm text-foreground">
                {paraResolver ? `${paraResolver} para resolver` : "Nada para resolver"}
                {paraOlhar ? ` · ${paraOlhar} para olhar` : ""} · verificado às {formatarHora(data.geradoEm)}
              </p>
              {GRUPOS.map((g) => {
                const doGrupo = achados.filter((a) => a.grupo === g.id);
                if (!doGrupo.length) return null;
                return (
                  <section key={g.id} className="space-y-1">
                    <h3 className="text-sm font-semibold text-foreground">
                      {g.titulo} ({doGrupo.length})
                    </h3>
                    <ul className="divide-y">
                      {doGrupo.map((a) => (
                        <Linha
                          key={a.marca}
                          a={a}
                          acao={
                            <Button
                              size="sm"
                              variant="ghost"
                              className="-ml-3 h-8 text-muted-foreground"
                              disabled={mexendo}
                              onClick={() => ignorar.mutate({ marca: a.marca })}
                            >
                              Já vi, ignorar
                            </Button>
                          }
                        />
                      ))}
                    </ul>
                  </section>
                );
              })}
            </>
          )}
          {ignorados.length > 0 && (
            <section className="space-y-1 border-t pt-3">
              <Button
                size="sm"
                variant="ghost"
                className="-ml-3 h-8"
                aria-expanded={verIgnorados}
                onClick={() => setVerIgnorados((v) => !v)}
              >
                {verIgnorados ? "Esconder ignorados" : `Mostrar ignorados (${ignorados.length})`}
              </Button>
              {verIgnorados && (
                <>
                  <p className="text-xs text-muted-foreground">
                    Ficam fora da lista e do Telegram até o problema mudar (outra data, outro número).
                  </p>
                  <ul className="divide-y opacity-80">
                    {ignorados.map((a) => (
                      <Linha
                        key={a.marca}
                        a={a}
                        acao={
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-8"
                            disabled={mexendo}
                            onClick={() => voltar.mutate({ marca: a.marca })}
                          >
                            Voltar a mostrar
                          </Button>
                        }
                      />
                    ))}
                  </ul>
                </>
              )}
            </section>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
