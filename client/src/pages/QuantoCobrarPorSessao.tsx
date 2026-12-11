import { useState } from "react";
import { Link } from "wouter";
import { ArrowRight, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LogoLockup } from "@/components/Logo";
import { Rodape } from "@/components/Rodape";
import { reaisParaCentavos } from "@shared/dinheiro";
import { LINK_CADASTRO_PSICOLOGA } from "@shared/entradaNoSite";
import { formatarReais } from "@shared/precos";
import { liquidoComPreco, precoMinimoDaSessao, problemasDoPreco, type DadosDoPreco } from "@shared/precoDaSessao";

/**
 * Calculadora grátis, sem conta (11/12/2026): a psicóloga diz quanto quer ganhar, os
 * custos, a rotina e o imposto, e vê o menor valor de sessão que fecha o mês. Porta de
 * entrada pelo Google, como /recibos-receita-saude. Nada sai do navegador.
 */

const CADASTRO = `${LINK_CADASTRO_PSICOLOGA}&origem=ferramenta-preco`;

const CUSTOS: { id: string; rotulo: string; dica?: string }[] = [
  { id: "sala", rotulo: "Sala ou aluguel do consultório" },
  { id: "supervisao", rotulo: "Supervisão e terapia pessoal" },
  { id: "formacao", rotulo: "Cursos e formação" },
  { id: "contador", rotulo: "Contador" },
  { id: "sistemas", rotulo: "Internet, telefone e sistemas" },
  { id: "outros", rotulo: "Outros gastos", dica: "Previdência, plano de saúde, materiais." },
];

const centavos = (valor: string) => reaisParaCentavos(valor) ?? 0;
/** "12,5" → 12.5; vazio → NaN (o campo obrigatório acusa o que falta). */
const numero = (valor: string) => (valor.trim() ? Number(valor.replace(",", ".")) : Number.NaN);

function Campo(props: {
  id: string;
  rotulo: string;
  valor: string;
  mudar: (v: string) => void;
  dica?: string;
  placeholder?: string;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={props.id}>{props.rotulo}</Label>
      <Input
        id={props.id}
        inputMode="decimal"
        autoComplete="off"
        placeholder={props.placeholder ?? "0,00"}
        value={props.valor}
        onChange={(e) => props.mudar(e.target.value)}
        aria-describedby={props.dica ? `${props.id}-dica` : undefined}
      />
      {props.dica && (
        <p id={`${props.id}-dica`} className="text-xs text-muted-foreground">
          {props.dica}
        </p>
      )}
    </div>
  );
}

export default function QuantoCobrarPorSessao() {
  const [renda, setRenda] = useState("");
  const [custos, setCustos] = useState<Record<string, string>>({});
  const [anuidade, setAnuidade] = useState("");
  const [sessoes, setSessoes] = useState("");
  const [semanas, setSemanas] = useState("46");
  const [faltas, setFaltas] = useState("10");
  const [imposto, setImposto] = useState("");
  const [cobraHoje, setCobraHoje] = useState("");

  const custosMensaisCentavos =
    CUSTOS.reduce((s, c) => s + centavos(custos[c.id] ?? ""), 0) + Math.round(centavos(anuidade) / 12);
  const dados: DadosDoPreco = {
    rendaDesejadaCentavos: centavos(renda),
    custosMensaisCentavos,
    // Em branco = sem imposto na conta (o resultado mostra a linha com 0%).
    impostoPct: imposto.trim() ? numero(imposto) : 0,
    sessoesPorSemana: sessoes.trim() ? numero(sessoes) : 0,
    semanasPorAno: numero(semanas),
    faltasPct: faltas.trim() ? numero(faltas) : 0,
  };
  const problemas = problemasDoPreco(dados);
  const preco = precoMinimoDaSessao(dados);
  const hojeCentavos = centavos(cobraHoje);
  const liquidoHoje = preco && hojeCentavos > 0 ? liquidoComPreco(hojeCentavos, dados) : null;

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

      <main className="max-w-5xl mx-auto px-4 py-10 md:py-14 space-y-10">
        <section className="space-y-3 max-w-3xl">
          <h1 className="text-3xl md:text-4xl font-bold tracking-tight text-foreground text-balance">
            Quanto cobrar por sessão para fechar o mês
          </h1>
          <p className="text-lg text-muted-foreground text-pretty">
            Diga quanto você quer ganhar e quanto gasta para atender. A conta desconta imposto, férias e faltas e mostra o
            menor valor de sessão que cobre tudo. Grátis e sem cadastro.
          </p>
          <p className="flex gap-2 text-sm text-muted-foreground">
            <ShieldCheck className="w-4 h-4 mt-0.5 shrink-0 text-primary" aria-hidden />
            <span>Nada do que você digita sai do seu computador: a conta é feita aqui mesmo, no navegador.</span>
          </p>
        </section>

        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
          <div className="space-y-8">
            <section className="rounded-lg border bg-card p-4 sm:p-5 space-y-4" aria-labelledby="t-renda">
              <h2 id="t-renda" className="font-semibold text-foreground">
                Quanto você quer ganhar
              </h2>
              <div className="max-w-xs">
                <Campo
                  id="renda"
                  rotulo="Por mês, livre para você (R$)"
                  placeholder="5.000,00"
                  valor={renda}
                  mudar={setRenda}
                  dica="O que sobra depois de pagar o imposto e os custos do consultório."
                />
              </div>
            </section>

            <section className="rounded-lg border bg-card p-4 sm:p-5 space-y-4" aria-labelledby="t-custos">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <h2 id="t-custos" className="font-semibold text-foreground">
                  Custos para atender, por mês
                </h2>
                <p className="text-sm text-muted-foreground tabular-nums">
                  Total: <strong className="text-foreground">{formatarReais(custosMensaisCentavos)}</strong>
                </p>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                {CUSTOS.map((c) => (
                  <Campo
                    key={c.id}
                    id={`custo-${c.id}`}
                    rotulo={`${c.rotulo} (R$)`}
                    dica={c.dica}
                    valor={custos[c.id] ?? ""}
                    mudar={(v) => setCustos((atual) => ({ ...atual, [c.id]: v }))}
                  />
                ))}
                <Campo
                  id="anuidade"
                  rotulo="Anuidade do CRP, por ano (R$)"
                  valor={anuidade}
                  mudar={setAnuidade}
                  dica="Entra dividida por 12 no total do mês."
                />
              </div>
            </section>

            <section className="rounded-lg border bg-card p-4 sm:p-5 space-y-4" aria-labelledby="t-rotina">
              <h2 id="t-rotina" className="font-semibold text-foreground">
                Sua rotina
              </h2>
              <div className="grid gap-4 sm:grid-cols-3">
                <Campo id="sessoes" rotulo="Sessões por semana" placeholder="20" valor={sessoes} mudar={setSessoes} />
                <Campo
                  id="semanas"
                  rotulo="Semanas no ano"
                  placeholder="46"
                  valor={semanas}
                  mudar={setSemanas}
                  dica="De trabalho: 52 menos férias, feriados e recesso."
                />
                <Campo
                  id="faltas"
                  rotulo="Faltas sem cobrança (%)"
                  placeholder="10"
                  valor={faltas}
                  mudar={setFaltas}
                  dica="Um ponto de partida: troque pelo seu."
                />
              </div>
            </section>

            <section className="rounded-lg border bg-card p-4 sm:p-5 space-y-4" aria-labelledby="t-imposto">
              <h2 id="t-imposto" className="font-semibold text-foreground">
                Imposto
              </h2>
              <div className="max-w-xs">
                <Campo
                  id="imposto"
                  rotulo="Porcentagem do que você recebe (%)"
                  placeholder="0"
                  valor={imposto}
                  mudar={setImposto}
                />
              </div>
              <p className="text-sm text-muted-foreground text-pretty">
                Depende de como você trabalha (autônoma no Carnê-Leão ou com CNPJ) e de quanto fatura no ano. Confirme o
                número com o seu contador. Em branco, a conta fica sem imposto.
              </p>
            </section>
          </div>

          <aside className="lg:sticky lg:top-6 space-y-4">
            <section
              className="rounded-xl border border-primary/40 bg-primary/5 p-5 space-y-4"
              aria-labelledby="t-resultado"
              aria-live="polite"
            >
              <h2 id="t-resultado" className="text-sm font-medium text-muted-foreground">
                Cobre pelo menos
              </h2>
              {preco ? (
                <>
                  <p className="text-4xl font-bold tracking-tight text-foreground tabular-nums">
                    {formatarReais(preco.precoMinimoCentavos)}
                    <span className="text-base font-normal text-muted-foreground"> por sessão</span>
                  </p>
                  <dl className="space-y-1.5 text-sm tabular-nums">
                    {[
                      ["Sessões pagas por mês", preco.sessoesPagasPorMes.toLocaleString("pt-BR", { maximumFractionDigits: 1 })],
                      ["Precisa entrar por mês", formatarReais(preco.faturamentoNecessarioCentavos)],
                      [`Imposto (${dados.impostoPct.toLocaleString("pt-BR")}%)`, formatarReais(preco.impostoCentavos)],
                      ["Custos", formatarReais(dados.custosMensaisCentavos)],
                      ["Para você", formatarReais(dados.rendaDesejadaCentavos)],
                    ].map(([rotulo, valor]) => (
                      <div key={rotulo} className="flex justify-between gap-4">
                        <dt className="text-muted-foreground">{rotulo}</dt>
                        <dd className="text-foreground font-medium">{valor}</dd>
                      </div>
                    ))}
                  </dl>
                </>
              ) : (
                <ul className="list-disc pl-5 text-sm text-muted-foreground space-y-0.5">
                  {problemas.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              )}
            </section>

            {preco && (
              <section className="rounded-xl border bg-card p-5 space-y-3" aria-labelledby="t-hoje">
                <h2 id="t-hoje" className="sr-only">
                  Compare com o que você cobra hoje
                </h2>
                <Campo id="cobra-hoje" rotulo="Quanto você cobra hoje? (R$)" placeholder="150,00" valor={cobraHoje} mudar={setCobraHoje} />
                {liquidoHoje !== null && (
                  <p className="text-sm text-foreground text-pretty">
                    {liquidoHoje < 0
                      ? `Cobrando ${formatarReais(hojeCentavos)}, o que entra não cobre o imposto e os custos: faltam ${formatarReais(-liquidoHoje)} por mês, antes de sobrar algo para você.`
                      : `Cobrando ${formatarReais(hojeCentavos)}, sobram ${formatarReais(liquidoHoje)} por mês para você: ${formatarReais(Math.abs(liquidoHoje - dados.rendaDesejadaCentavos))} ${liquidoHoje >= dados.rendaDesejadaCentavos ? "a mais" : "a menos"} do que você quer.`}
                  </p>
                )}
              </section>
            )}
          </aside>
        </div>

        <section className="space-y-2 text-sm max-w-3xl">
          <h2 className="text-lg font-semibold text-foreground">Como a conta é feita</h2>
          <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
            <li>Sessões pagas por mês: sessões por semana × semanas de trabalho ÷ 12, menos as faltas sem cobrança.</li>
            <li>O que precisa entrar: o que você quer ganhar mais os custos, com o imposto somado por cima.</li>
            <li>Preço da sessão: o que precisa entrar ÷ as sessões pagas, arredondado para cima em reais inteiros.</li>
          </ol>
          <p className="text-muted-foreground text-pretty">
            É uma conta de referência, não orientação contábil. O valor final é seu: pese também a sua abordagem, a cidade e
            quem você atende.
          </p>
        </section>

        <section className="rounded-xl border bg-card p-6 space-y-3 max-w-3xl">
          <h2 className="text-xl font-semibold text-foreground">Com o valor decidido, o VozInterior cuida da cobrança</h2>
          <p className="text-muted-foreground text-pretty">
            Cada consulta já leva o valor da sessão: o Pix sai com o valor certo, e o Financeiro mostra o que entrou no mês e
            quem ainda não pagou, com o botão para cobrar no WhatsApp. E ainda tem agenda, prontuário e videochamada num
            lugar só.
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
