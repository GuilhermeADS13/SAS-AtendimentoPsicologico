import { useState } from "react";
import { UserMinus } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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

const PALAVRA = "REMOVER";
const conta = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/**
 * Todas as psicólogas com acesso, cada uma com "Remover". Antes de confirmar, mostra o que
 * será apagado e o que fica guardado (server/removerPsicologa.ts).
 */
export function RemoverPsicologaAdmin() {
  const { data: linhas = [] } = trpc.admin.assinaturas.useQuery();
  const [alvo, setAlvo] = useState<{ therapistId: number; nome: string } | null>(null);
  const psicologas = linhas.filter((l) => !l.ehAdmin);
  if (!psicologas.length) return null;

  return (
    <div className="space-y-3">
      <h2 className="text-lg font-semibold text-foreground">Psicólogas com acesso ({psicologas.length})</h2>
      {psicologas.map((l) => {
        const nome = l.nome || l.email || "Psicóloga sem nome";
        return (
          <Card key={l.therapistId}>
            <CardContent className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="font-medium text-foreground">
                  {nome} · CRP {l.crp}
                </p>
                <p className="text-sm text-muted-foreground break-all">{l.email}</p>
              </div>
              <Button
                size="sm"
                variant="outline"
                className="text-destructive hover:bg-destructive/10"
                aria-label={`Remover ${nome}`}
                onClick={() => setAlvo({ therapistId: l.therapistId, nome })}
              >
                <UserMinus className="mr-2 size-4" />
                Remover
              </Button>
            </CardContent>
          </Card>
        );
      })}
      {alvo && <ConfirmarRemocao key={alvo.therapistId} {...alvo} aoFechar={() => setAlvo(null)} />}
    </div>
  );
}

function ConfirmarRemocao({ therapistId, nome, aoFechar }: { therapistId: number; nome: string; aoFechar: () => void }) {
  const utils = trpc.useUtils();
  const [digitado, setDigitado] = useState("");
  // Sempre a contagem de agora, nunca a do cache: é o que o admin confirma.
  const previa = trpc.admin.previaDaRemocao.useQuery({ therapistId }, { gcTime: 0, staleTime: 0, retry: false });
  const remover = trpc.admin.removerPsicologa.useMutation({
    onSuccess: (r) => {
      utils.admin.assinaturas.invalidate();
      utils.admin.therapistRequests.invalidate();
      utils.admin.verificarContas.invalidate();
      if (r.loginEncerrado) toast.success(`${nome} foi removida.`);
      else {
        toast.warning(
          `${nome} perdeu o acesso clínico, mas o login não foi encerrado. Bloqueie a conta em Authentication, no painel do Supabase.`,
          { duration: 15_000 },
        );
      }
      aoFechar();
    },
    onError: (e) => toast.error(e.message || "Não foi possível remover."),
  });
  const p = previa.data;
  const pode = Boolean(p) && digitado.trim().toUpperCase() === PALAVRA && !remover.isPending;

  return (
    <AlertDialog open onOpenChange={(o) => !o && !remover.isPending && aoFechar()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Remover {nome}?</AlertDialogTitle>
          <AlertDialogDescription>
            Ela perde o acesso na hora e sai das solicitações, das assinaturas e da busca. Não dá para desfazer.
          </AlertDialogDescription>
        </AlertDialogHeader>

        {previa.isLoading && <p className="text-sm text-muted-foreground">Conferindo os pacientes dela...</p>}
        {previa.isError && <p className="text-sm text-destructive">{previa.error.message}</p>}
        {p && (
          <ul className="list-disc space-y-1 pl-5 text-sm text-foreground">
            <li>{conta(p.pacientesApagados, "paciente sem histórico será apagado", "pacientes sem histórico serão apagados")}.</li>
            <li>
              {conta(p.pacientesArquivados, "paciente com prontuário será arquivado", "pacientes com prontuário serão arquivados")}
              {p.pacientesArquivados > 0 && ": a guarda é de 5 anos (Resolução CFP nº 001/2009)"}.
            </li>
            {p.consultasCanceladas > 0 && (
              <li>
                {conta(p.consultasCanceladas, "consulta futura será cancelada", "consultas futuras serão canceladas")}. Os pacientes
                com prontuário recebem o aviso de cancelamento.
              </li>
            )}
            <li>Ela não recebe aviso do sistema: avise você.</li>
            {p.pacientesArquivados > 0 && (
              <li>Antes de remover, peça para ela baixar os prontuários. Depois ela não entra mais.</li>
            )}
          </ul>
        )}

        <div className="space-y-1.5">
          <Label htmlFor="confirmar-remocao">Digite {PALAVRA} para confirmar</Label>
          <Input
            id="confirmar-remocao"
            autoComplete="off"
            autoCapitalize="characters"
            value={digitado}
            onChange={(e) => setDigitado(e.target.value)}
          />
        </div>

        <AlertDialogFooter>
          <AlertDialogCancel disabled={remover.isPending}>Cancelar</AlertDialogCancel>
          <AlertDialogAction
            disabled={!pode}
            className="bg-destructive hover:bg-destructive/90"
            onClick={(e) => {
              e.preventDefault();
              if (pode) remover.mutate({ therapistId, confirmacao: PALAVRA });
            }}
          >
            {remover.isPending ? "Removendo..." : "Remover psicóloga"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
