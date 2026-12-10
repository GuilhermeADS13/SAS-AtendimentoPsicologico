import { useState } from "react";
import { toast } from "sonner";
import { Copy, Gift, RotateCcw } from "lucide-react";
import DashboardLayout from "@/components/DashboardLayout";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { usePalavrasDaConta } from "@/hooks/usePalavrasDaConta";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { WhatsAppIcon } from "@/components/WhatsAppIcon";
import { mensagemDeIndicacao, telaDeIndicacao } from "@shared/indicacao";

/** Copiar só aparece onde o navegador deixa (sem isso o botão não faria nada). */
const podeCopiar = () => typeof navigator !== "undefined" && typeof navigator.clipboard?.writeText === "function";

/**
 * Indique uma colega (shared/indicacao.ts): o link dela, para copiar ou mandar pelo
 * WhatsApp, e quantas colegas já criaram conta por ele. O mês grátis das duas é lançado
 * pelo suporte quando a colega assina.
 */
export default function Indique() {
  const { user } = useAuth();
  const minha = trpc.indicacao.minha.useQuery();
  const { indique } = usePalavrasDaConta();
  const [copiar] = useState(podeCopiar);

  const tela = telaDeIndicacao(window.location.origin, { userId: user?.id, resposta: minha.data, erro: minha.isError });
  const link = tela.link ?? "";
  const whatsapp = link ? `https://wa.me/?text=${encodeURIComponent(mensagemDeIndicacao(link))}` : "";
  const contagem = tela.contagem;
  const tentarDeNovo = (
    <Button variant="outline" size="sm" onClick={() => minha.refetch()} disabled={minha.isFetching}>
      <RotateCcw className="mr-2 size-4" />
      {minha.isFetching ? "Tentando…" : "Tentar de novo"}
    </Button>
  );

  const copiarLink = async () => {
    try {
      await navigator.clipboard.writeText(link);
      toast.success("Link copiado.");
    } catch {
      toast.error("Não deu para copiar. Toque no link e copie por ali.");
    }
  };

  return (
    <DashboardLayout>
      <div className="max-w-3xl space-y-6">
        <div className="space-y-2">
          <h1 className="text-3xl font-bold text-foreground">{indique}</h1>
          <p className="text-muted-foreground">
            Quando alguém cria a conta pelo seu link e assina um plano, as duas contas ganham 1 mês grátis.
          </p>
        </div>

        <Card data-tour="indique">
          <CardContent className="space-y-4">
            <div className="flex items-start gap-3">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                <Gift className="size-5" aria-hidden />
              </span>
              <p className="text-sm text-muted-foreground">
                Mande o link para quem atende e ainda não usa o VozInterior. Depois do primeiro pagamento da conta nova, a gente lança o
                mês grátis nas duas assinaturas.
              </p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="link-de-indicacao">Seu link</Label>
              <Input
                id="link-de-indicacao"
                readOnly
                value={link}
                placeholder={tela.linkEstado === "erro" ? "Não deu para carregar o link" : "Carregando seu link…"}
                onFocus={(e) => e.currentTarget.select()}
                className="font-mono text-sm"
              />
              {tela.linkEstado === "erro" && (
                <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
                  Não deu para carregar o seu link. Confira a internet e tente de novo.
                  {tentarDeNovo}
                </div>
              )}
            </div>

            <div className="flex flex-col gap-2 sm:flex-row">
              {copiar && (
                <Button variant="outline" onClick={copiarLink} disabled={!link}>
                  <Copy className="mr-2 size-4" />
                  Copiar link
                </Button>
              )}
              <Button
                variant="outline"
                disabled={!whatsapp}
                onClick={() => window.open(whatsapp, "_blank", "noopener")}
                className="border-green-300 text-green-700 hover:bg-green-50 hover:text-green-800 dark:border-green-800 dark:text-green-400"
              >
                <WhatsAppIcon className="mr-2 size-4" />
                Enviar pelo WhatsApp
              </Button>
            </div>

            {tela.contagemEstado === "erro" && tela.linkEstado === "pronto" && (
              <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/40 p-3 text-sm text-muted-foreground">
                Não deu para contar agora quantas colegas usaram seu link. O link funciona normalmente.
                {tentarDeNovo}
              </div>
            )}

            {contagem && (
              <p className="rounded-lg bg-muted/40 p-3 text-sm text-foreground">
                {contagem.criaram === 0 ? (
                  "Ninguém criou conta pelo seu link ainda."
                ) : (
                  <>
                    <strong>{contagem.criaram}</strong> {contagem.criaram === 1 ? "colega criou" : "colegas criaram"} conta pelo seu
                    link · <strong>{contagem.assinaram}</strong> {contagem.assinaram === 1 ? "já assinou" : "já assinaram"}
                  </>
                )}
              </p>
            )}
          </CardContent>
        </Card>
      </div>
    </DashboardLayout>
  );
}
