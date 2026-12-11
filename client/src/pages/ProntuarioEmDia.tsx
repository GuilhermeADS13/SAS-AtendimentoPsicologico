import { useState } from "react";
import { Link } from "wouter";
import { ArrowRight, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LogoLockup } from "@/components/Logo";
import { Rodape } from "@/components/Rodape";
import { LINK_CADASTRO_PSICOLOGA } from "@shared/entradaNoSite";
import {
  ITENS_DO_CHECKLIST,
  resultadoDoChecklist,
  type ItemDoChecklist,
  type RespostaDoChecklist,
} from "@shared/checklistDoProntuario";

/**
 * Checklist grátis, sem conta (11/12/2026): 12 perguntas sobre a Resolução CFP nº
 * 001/2009 mostram o que falta no prontuário e onde a regra está escrita. Porta de
 * entrada pelo Google, como as outras ferramentas. As respostas ficam só na página.
 */

const CADASTRO = `${LINK_CADASTRO_PSICOLOGA}&origem=ferramenta-prontuario`;
/** Cópia da resolução publicada pelo CRP-SP (conferida em 11/12/2026). */
const TEXTO_DA_RESOLUCAO = "https://www.crpsp.org/uploads/legislacao/1514/x2FGTbFDQCxbeCfLswwYF9gL224qLaq_.pdf";

function Opcao(props: {
  item: ItemDoChecklist;
  valor: RespostaDoChecklist;
  rotulo: string;
  marcada: boolean;
  marcar: () => void;
  cor: string;
}) {
  return (
    <label className="cursor-pointer">
      <input
        type="radio"
        name={props.item.id}
        value={props.valor}
        checked={props.marcada}
        onChange={props.marcar}
        className="peer sr-only"
      />
      <span
        // A cor vem do estado (e não de peer-checked): o hover:bg-muted apagava a opção marcada.
        className={`inline-flex h-9 items-center rounded-md border px-3 text-sm transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 ${props.marcada ? props.cor : "text-foreground hover:bg-muted"}`}
      >
        {props.rotulo}
      </span>
    </label>
  );
}

export default function ProntuarioEmDia() {
  const [respostas, setRespostas] = useState<Record<string, RespostaDoChecklist>>({});
  const r = resultadoDoChecklist(respostas);
  const respondeuAlguma = r.semResposta < r.aplicaveis;
  const tudoEmDia = respondeuAlguma && r.semResposta === 0 && r.faltam.length === 0;

  const responder = (id: string, resposta: RespostaDoChecklist) => setRespostas((atual) => ({ ...atual, [id]: resposta }));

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
            Seu prontuário está em dia com o CFP?
          </h1>
          <p className="text-lg text-muted-foreground text-pretty">
            {ITENS_DO_CHECKLIST.length} perguntas rápidas sobre a Resolução CFP nº 001/2009, que diz o que o registro do
            atendimento precisa ter. No fim, você vê o que falta e onde a regra está escrita. Grátis e sem cadastro.
          </p>
          <p className="flex gap-2 text-sm text-muted-foreground">
            <ShieldCheck className="w-4 h-4 mt-0.5 shrink-0 text-primary" aria-hidden />
            <span>As respostas ficam só nesta página: nada é enviado nem guardado.</span>
          </p>
        </section>

        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
          <ol className="space-y-4">
            {ITENS_DO_CHECKLIST.map((item, i) => {
              const atual = respostas[item.id];
              return (
                <li key={item.id}>
                  <fieldset className="rounded-lg border bg-card p-4 sm:p-5 space-y-3">
                    <legend className="sr-only">{item.pergunta}</legend>
                    <div className="space-y-1">
                      <p className="font-medium text-foreground text-pretty" aria-hidden>
                        <span className="text-muted-foreground tabular-nums">{i + 1}.</span> {item.pergunta}
                      </p>
                      <p className="text-xs text-muted-foreground">Resolução CFP nº 001/2009, {item.onde}</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Opcao
                        item={item}
                        valor="sim"
                        rotulo="Sim"
                        marcada={atual === "sim"}
                        marcar={() => responder(item.id, "sim")}
                        cor="border-primary bg-primary text-primary-foreground"
                      />
                      <Opcao
                        item={item}
                        valor="nao"
                        rotulo="Ainda não"
                        marcada={atual === "nao"}
                        marcar={() => responder(item.id, "nao")}
                        cor="border-foreground/50 bg-muted font-medium text-foreground"
                      />
                      {item.naoSeAplica && (
                        <Opcao
                          item={item}
                          valor="nao-se-aplica"
                          rotulo={item.naoSeAplica}
                          marcada={atual === "nao-se-aplica"}
                          marcar={() => responder(item.id, "nao-se-aplica")}
                          cor="border-foreground/30 bg-muted text-muted-foreground"
                        />
                      )}
                    </div>
                  </fieldset>
                </li>
              );
            })}
          </ol>

          <aside className="lg:sticky lg:top-6">
            <section
              className="rounded-xl border border-primary/40 bg-primary/5 p-5 space-y-4"
              aria-labelledby="t-resultado"
              aria-live="polite"
            >
              <h2 id="t-resultado" className="text-sm font-medium text-muted-foreground">
                Seu resultado
              </h2>
              {!respondeuAlguma ? (
                <p className="text-sm text-muted-foreground">Responda as perguntas: o resultado aparece aqui.</p>
              ) : (
                <>
                  <div className="space-y-2">
                    <p className="text-4xl font-bold tracking-tight text-foreground tabular-nums">
                      {r.emDia} de {r.aplicaveis}
                      <span className="text-base font-normal text-muted-foreground"> em dia</span>
                    </p>
                    <div className="h-2 rounded-full bg-muted overflow-hidden" aria-hidden>
                      <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${(r.emDia / r.aplicaveis) * 100}%` }} />
                    </div>
                    {r.semResposta > 0 && (
                      <p className="text-sm text-muted-foreground">
                        Falta{r.semResposta === 1 ? "" : "m"} {r.semResposta} pergunta{r.semResposta === 1 ? "" : "s"}.
                      </p>
                    )}
                  </div>
                  {tudoEmDia && <p className="text-sm text-foreground">Tudo em dia com a resolução.</p>}
                  {r.faltam.length > 0 && (
                    <div className="space-y-2">
                      <h3 className="text-sm font-semibold text-foreground">O que ajustar</h3>
                      <ul className="space-y-2 text-sm">
                        {r.faltam.map((item) => (
                          <li key={item.id} className="text-pretty">
                            <span className="text-foreground">{item.regra}</span>{" "}
                            <span className="text-muted-foreground whitespace-nowrap">({item.onde})</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </>
              )}
            </section>
          </aside>
        </div>

        <section className="space-y-2 text-sm max-w-3xl">
          <h2 className="text-lg font-semibold text-foreground">Sobre a resolução</h2>
          <p className="text-muted-foreground text-pretty">
            A Resolução CFP nº 001/2009 trata do registro documental dos serviços psicológicos, que pode ser feito em papel
            ou no computador. A Resolução CFP nº 005/2025, sobre estágios, ainda remete a ela para o registro e a guarda do
            prontuário. Este checklist resume os pontos que valem para quem atende em consultório; o texto completo traz
            também as regras para serviço-escola e estágio.
          </p>
          <p className="text-muted-foreground text-pretty">
            <a href={TEXTO_DA_RESOLUCAO} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">
              Ler a resolução completa
            </a>{" "}
            (cópia publicada pelo CRP-SP). Dúvida sobre um caso seu? A orientação do seu CRP é o caminho.
          </p>
        </section>

        <section className="rounded-xl border bg-card p-6 space-y-3 max-w-3xl">
          <h2 className="text-xl font-semibold text-foreground">No VozInterior, o prontuário já vem nesse formato</h2>
          <p className="text-muted-foreground text-pretty">
            Demanda, objetivos, a evolução de cada sessão (com 14 modelos, como SOAP) e o encerramento, além de anamnese e
            TCLE. O sistema avisa o que ainda falta em cada paciente, e você baixa o prontuário em PDF ou Word quando
            precisar. E ainda tem agenda, videochamada e Pix num lugar só.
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
