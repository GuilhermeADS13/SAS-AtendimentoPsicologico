import { useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import { ArrowRight, CopyPlus, Download, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LogoLockup } from "@/components/Logo";
import { Rodape } from "@/components/Rodape";
import { LINK_CADASTRO_PSICOLOGA } from "@shared/entradaNoSite";
import { formatarReais } from "@shared/precos";
import { mascaraCpf } from "@shared/recibo";
import {
  arquivoDoCarneLeao,
  mesEmBrasilia,
  nomeDoArquivo,
  recibosDigitados,
  type LinhaDigitada,
} from "@shared/receitaSaude";

/**
 * Ferramenta grátis, sem conta (11/12/2026): a psicóloga digita as sessões do mês e
 * baixa o arquivo que o Carnê-Leão importa. É porta de entrada: no sistema, o mesmo
 * arquivo sai das consultas pagas, sem digitar nada (Financeiro → Receita Saúde).
 *
 * Nada sai do navegador: os CPFs ficam só na memória da página (nem localStorage).
 */

type Linha = LinhaDigitada & { id: number };

let proximoId = 1;
const novaLinha = (base?: Partial<LinhaDigitada>): Linha => ({
  id: proximoId++,
  pagoEm: "",
  consultaEm: "",
  valor: "",
  cpfPagador: "",
  cpfPaciente: "",
  ...base,
});

/** "2026-11-05" + 7 dias, para repetir o paciente da semana seguinte. */
function maisUmaSemana(data: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) return data;
  const d = new Date(`${data}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 7);
  return d.toISOString().slice(0, 10);
}

const CADASTRO = `${LINK_CADASTRO_PSICOLOGA}&origem=ferramenta-receita`;

export default function RecibosReceitaSaudeGratis() {
  const [cpfDela, setCpfDela] = useState("");
  const [linhas, setLinhas] = useState<Linha[]>(() => [novaLinha()]);
  const [baixou, setBaixou] = useState(false);
  const { recibos, problemas } = recibosDigitados(linhas, cpfDela);
  const total = recibos.reduce((s, r) => s + r.valorCentavos, 0);

  const mudar = (id: number, campo: keyof LinhaDigitada, valor: string) =>
    setLinhas((ls) =>
      ls.map((l) => {
        if (l.id !== id) return l;
        const nova = { ...l, [campo]: valor };
        // A sessão costuma ser no dia do pagamento: preenche, e ela troca se não for.
        if (campo === "pagoEm" && !l.consultaEm) nova.consultaEm = valor;
        return nova;
      }),
    );

  const baixar = () => {
    if (problemas.length) return;
    const { ano, mes } = mesEmBrasilia(recibos[0].pagoEm);
    const blob = new Blob([arquivoDoCarneLeao(recibos, cpfDela)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = nomeDoArquivo(ano, mes);
    a.click();
    URL.revokeObjectURL(url);
    setBaixou(true);
    toast.success(`Arquivo com ${recibos.length} recibo${recibos.length === 1 ? "" : "s"} baixado. Agora é importar no Carnê-Leão.`);
  };

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b bg-card/60">
        <div className="max-w-5xl mx-auto px-4 h-16 flex items-center justify-between gap-4">
          <Link href="/" aria-label="Página inicial">
            <LogoLockup />
          </Link>
          <div className="flex items-center gap-1 sm:gap-2">
            <Button size="sm" variant="ghost" asChild>
              <Link href="/login">Entrar</Link>
            </Button>
            <Button size="sm" asChild>
              <Link href={CADASTRO}>Testar grátis</Link>
            </Button>
          </div>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 py-10 md:py-14 space-y-10">
        <section className="space-y-3">
          <h1 className="text-3xl md:text-4xl font-bold tracking-tight text-foreground text-balance">
            Recibos do Receita Saúde do mês, todos de uma vez
          </h1>
          <p className="text-lg text-muted-foreground text-pretty">
            Preencha as sessões pagas, baixe o arquivo e importe no Carnê-Leão: os recibos saem juntos, em vez de um por um
            no app. Grátis e sem cadastro.
          </p>
          <p className="flex gap-2 text-sm text-muted-foreground">
            <ShieldCheck className="w-4 h-4 mt-0.5 shrink-0 text-primary" aria-hidden />
            <span>
              Nada do que você digita sai do seu computador: o arquivo é montado aqui mesmo, no navegador. Ao fechar a página,
              os dados somem.
            </span>
          </p>
        </section>

        <section className="space-y-6" aria-label="Sessões do mês">
          <div className="space-y-1.5 max-w-xs">
            <Label htmlFor="cpf-dela">Seu CPF (o mesmo que você usa no Carnê-Leão)</Label>
            <Input
              id="cpf-dela"
              inputMode="numeric"
              autoComplete="off"
              placeholder="000.000.000-00"
              value={cpfDela}
              onChange={(e) => setCpfDela(mascaraCpf(e.target.value))}
            />
          </div>

          <ol className="space-y-4">
            {linhas.map((l, i) => (
              <li key={l.id} className="rounded-lg border bg-card p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-medium text-foreground whitespace-nowrap">Sessão {i + 1}</p>
                  <div className="flex gap-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        setLinhas((ls) => [
                          ...ls,
                          novaLinha({ ...l, pagoEm: maisUmaSemana(l.pagoEm), consultaEm: maisUmaSemana(l.consultaEm) }),
                        ])
                      }
                    >
                      <CopyPlus className="w-4 h-4" aria-hidden />
                      {/* No celular o rótulo longo quebrava o "Sessão 1" em duas linhas. */}
                      <span className="sm:hidden">Repetir +7 dias</span>
                      <span className="hidden sm:inline">Repetir na semana seguinte</span>
                    </Button>
                    {linhas.length > 1 && (
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        aria-label={`Remover a sessão ${i + 1}`}
                        onClick={() => setLinhas((ls) => ls.filter((x) => x.id !== l.id))}
                      >
                        <Trash2 className="w-4 h-4" aria-hidden />
                      </Button>
                    )}
                  </div>
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="space-y-1.5">
                    <Label htmlFor={`pago-${l.id}`}>Data do pagamento</Label>
                    <Input id={`pago-${l.id}`} type="date" value={l.pagoEm} onChange={(e) => mudar(l.id, "pagoEm", e.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor={`sessao-${l.id}`}>Data da sessão</Label>
                    <Input id={`sessao-${l.id}`} type="date" value={l.consultaEm} onChange={(e) => mudar(l.id, "consultaEm", e.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor={`valor-${l.id}`}>Valor (R$)</Label>
                    <Input id={`valor-${l.id}`} inputMode="decimal" placeholder="150,00" value={l.valor} onChange={(e) => mudar(l.id, "valor", e.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor={`pagador-${l.id}`}>CPF de quem pagou</Label>
                    <Input
                      id={`pagador-${l.id}`}
                      inputMode="numeric"
                      autoComplete="off"
                      placeholder="000.000.000-00"
                      value={l.cpfPagador}
                      onChange={(e) => mudar(l.id, "cpfPagador", mascaraCpf(e.target.value))}
                    />
                  </div>
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label htmlFor={`paciente-${l.id}`}>CPF do paciente, se não foi ele quem pagou</Label>
                    <Input
                      id={`paciente-${l.id}`}
                      inputMode="numeric"
                      autoComplete="off"
                      placeholder="Em branco = o mesmo de quem pagou"
                      value={l.cpfPaciente}
                      onChange={(e) => mudar(l.id, "cpfPaciente", mascaraCpf(e.target.value))}
                    />
                  </div>
                </div>
              </li>
            ))}
          </ol>

          <Button type="button" variant="outline" onClick={() => setLinhas((ls) => [...ls, novaLinha()])}>
            <Plus className="w-4 h-4" aria-hidden /> Adicionar sessão
          </Button>

          <div className="rounded-lg border p-4 space-y-3">
            <p className="text-foreground">
              <strong>{recibos.length}</strong> recibo{recibos.length === 1 ? "" : "s"} · total <strong>{formatarReais(total)}</strong>
            </p>
            {problemas.length > 0 && (
              <ul aria-live="polite" className="list-disc pl-5 text-sm text-muted-foreground space-y-0.5">
                {problemas.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            )}
            <Button type="button" onClick={baixar} disabled={problemas.length > 0}>
              <Download className="w-4 h-4" aria-hidden /> Baixar o arquivo para o Carnê-Leão
            </Button>
          </div>
        </section>

        <section className="space-y-2 text-sm">
          <h2 className="text-lg font-semibold text-foreground">Como importar no Carnê-Leão</h2>
          <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
            <li>
              Entre no{" "}
              <a href="https://cav.receita.fazenda.gov.br" target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">
                e-CAC
              </a>{" "}
              com a conta gov.br (prata ou ouro) e abra “Declarações e Demonstrativos” → “Acessar Carnê-Leão”.
            </li>
            <li>Na primeira vez do ano, o Carnê-Leão pede o cadastro: marque que é autônoma e informe a ocupação (psicóloga) e o CRP.</li>
            <li>
              Em “Escrituração”, toque em “Importar Escrituração”, escolha o arquivo e depois “Analisar Arquivo”: ele confere tudo
              antes de importar. Sem erro, toque em “Importar”.
            </li>
            <li>Os recibos aparecem no app Receita Saúde e na declaração do paciente.</li>
          </ol>
          <p className="text-muted-foreground">
            Recibo que você já emitiu no app não entra aqui, senão sai em dobro. Errou? No Carnê-Leão, “Histórico da
            Escrituração” → “Desfazer escrituração”. O arquivo aceita até 1.000 recibos, todos do mesmo ano.
          </p>
        </section>

        <section className={`rounded-xl border p-6 space-y-3 ${baixou ? "border-primary bg-primary/5" : "bg-card"}`}>
          <h2 className="text-xl font-semibold text-foreground">No VozInterior, esse arquivo sai sem digitar nada</h2>
          <p className="text-muted-foreground">
            As consultas pagas já estão lá, com o CPF de cada paciente: no fim do mês é um toque em Financeiro → Receita Saúde.
            E ainda tem agenda, prontuário, videochamada e Pix num lugar só.
          </p>
          <Button asChild>
            <Link href={CADASTRO}>
              Testar 14 dias grátis <ArrowRight className="w-4 h-4" aria-hidden />
            </Link>
          </Button>
        </section>
      </main>

      <Rodape />
    </div>
  );
}
