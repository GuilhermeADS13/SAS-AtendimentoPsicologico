import { useState, type ReactNode } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import { AlertTriangle, ArrowRight, FileDown, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LogoLockup } from "@/components/Logo";
import { Rodape } from "@/components/Rodape";
import { declaracaoEmPdf, declaracaoEmWord } from "@/lib/declaracao-export";
import { LINK_CADASTRO_PSICOLOGA } from "@shared/entradaNoSite";
import { maskCrp } from "@shared/crp";
import { partesEmBrasilia } from "@shared/datas";
import { mascaraCpf } from "@shared/recibo";
import {
  finalidadeGenerica,
  pareceEstadoPsicologico,
  problemasDaDeclaracao,
  textoDaDeclaracao,
  textoDoTermoDeEntrega,
  type DadosDaDeclaracao,
  type TipoDeDeclaracao,
} from "@shared/declaracaoPsicologica";

/**
 * Ferramenta grátis, sem conta (11/12/2026): declaração de comparecimento ou de
 * acompanhamento no formato da Resolução CFP nº 06/2019 (art. 9º), com o termo de
 * entrega. Porta de entrada pelo Google, como as outras. Nada sai do navegador.
 */

const CADASTRO = `${LINK_CADASTRO_PSICOLOGA}&origem=ferramenta-declaracao`;
/** Página da resolução no CRP-SP e o manual do CFP de nov/2025 (conferidos em 11/12/2026). */
const RESOLUCAO = "https://www.crpsp.org/legislacao/view/46/resolucao-cfp-n-0062019";
const MANUAL_DO_CFP = "https://site.cfp.org.br/wp-content/uploads/2025/11/Manual_Orientativo.pdf";

const SUGESTOES_DE_FINALIDADE = [
  "apresentação ao empregador",
  "comprovação junto à escola",
  "comprovação junto à faculdade",
  "apresentação à empresa",
];

type Campos = Omit<DadosDaDeclaracao, "tipo" | "acompanhante" | "emitidaEm"> & { acompanhante: string };

function Escolha<T extends string>(props: {
  nome: string;
  legenda: string;
  dica?: string;
  opcoes: { valor: T; rotulo: string }[];
  valor: T;
  mudar: (v: T) => void;
}) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium text-foreground">{props.legenda}</legend>
      <div className="flex flex-wrap gap-2">
        {props.opcoes.map((o) => {
          const marcada = props.valor === o.valor;
          return (
            <label key={o.valor} className="cursor-pointer">
              <input
                type="radio"
                name={props.nome}
                value={o.valor}
                checked={marcada}
                onChange={() => props.mudar(o.valor)}
                className="peer sr-only"
              />
              <span
                className={`inline-flex min-h-9 items-center rounded-md border px-3 py-1.5 text-sm transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 ${marcada ? "border-primary bg-primary text-primary-foreground" : "text-foreground hover:bg-muted"}`}
              >
                {o.rotulo}
              </span>
            </label>
          );
        })}
      </div>
      {props.dica && <p className="text-xs text-muted-foreground">{props.dica}</p>}
    </fieldset>
  );
}

function Campo(props: { id: string; rotulo: string; dica?: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={props.id}>{props.rotulo}</Label>
      {props.children}
      {props.dica && <p className="text-xs text-muted-foreground">{props.dica}</p>}
    </div>
  );
}

function Aviso({ children }: { children: ReactNode }) {
  return (
    <p className="flex gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-foreground">
      <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-amber-600" aria-hidden />
      <span>{children}</span>
    </p>
  );
}

export default function DeclaracaoDeComparecimento() {
  const [tipo, setTipo] = useState<TipoDeDeclaracao>("comparecimento");
  const [emNomeDe, setEmNomeDe] = useState<"atendido" | "acompanhante">("atendido");
  const [comTermo, setComTermo] = useState(true);
  const [gerando, setGerando] = useState(false);
  const [c, setC] = useState<Campos>(() => ({
    nomeAtendido: "",
    acompanhante: "",
    cpf: "",
    finalidade: "",
    modalidade: "presencial",
    endereco: "",
    data: partesEmBrasilia(new Date()).data,
    horaInicio: "",
    horaFim: "",
    inicio: "",
    fim: "",
    previsaoDeEncerramento: "",
    frequencia: "",
    nomeProfissional: "",
    crp: "",
    cidade: "",
  }));
  const mudar = <K extends keyof Campos>(campo: K, valor: Campos[K]) => setC((atual) => ({ ...atual, [campo]: valor }));

  const dados: DadosDaDeclaracao = {
    ...c,
    tipo,
    acompanhante: emNomeDe === "acompanhante" ? c.acompanhante : undefined,
    emitidaEm: new Date(),
  };
  const problemas = problemasDaDeclaracao(dados);
  const texto = textoDaDeclaracao(dados);
  const comparecimento = tipo === "comparecimento";
  const textoLivre = `${c.finalidade} ${comparecimento ? "" : c.frequencia}`;

  const baixar = async (formato: "pdf" | "word") => {
    if (problemas.length) return;
    setGerando(true);
    try {
      const termo = comTermo ? textoDoTermoDeEntrega(dados) : undefined;
      const blob = formato === "pdf" ? await declaracaoEmPdf(texto, termo) : await declaracaoEmWord(texto, termo);
      const nome = `declaracao-${c.nomeAtendido}`
        .normalize("NFD")
        .replace(/[̀-ͯ]/g, "")
        .replace(/[^\w-]+/g, "-")
        .toLowerCase();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${nome}.${formato === "pdf" ? "pdf" : "docx"}`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success("Declaração baixada. Agora é assinar e entregar.");
    } catch {
      toast.error("Não deu para gerar o arquivo. Tente de novo.");
    } finally {
      setGerando(false);
    }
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

      <main className="max-w-5xl mx-auto px-4 py-10 md:py-14 space-y-10">
        <section className="space-y-3 max-w-3xl">
          <h1 className="text-3xl md:text-4xl font-bold tracking-tight text-foreground text-balance">
            Declaração de comparecimento no formato do CFP
          </h1>
          <p className="text-lg text-muted-foreground text-pretty">
            Preencha, confira a prévia e baixe em PDF ou Word, pronta para assinar. Segue a Resolução CFP nº 06/2019 e os
            modelos do manual do CFP, e já vem com o termo de entrega. Grátis e sem cadastro.
          </p>
          <p className="flex gap-2 text-sm text-muted-foreground">
            <ShieldCheck className="w-4 h-4 mt-0.5 shrink-0 text-primary" aria-hidden />
            <span>Os dados ficam só nesta página: o arquivo é montado no seu navegador, nada é enviado nem guardado.</span>
          </p>
        </section>

        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_24rem] lg:items-start">
          <form className="space-y-6" onSubmit={(e) => e.preventDefault()} aria-label="Dados da declaração">
            <section className="rounded-lg border bg-card p-4 sm:p-5 space-y-5">
              <h2 className="font-semibold text-foreground">O que a declaração informa</h2>
              <Escolha
                nome="tipo"
                legenda="Tipo"
                valor={tipo}
                mudar={setTipo}
                opcoes={[
                  { valor: "comparecimento", rotulo: "Comparecimento a uma sessão" },
                  { valor: "em-andamento", rotulo: "Acompanhamento em andamento" },
                  { valor: "encerrado", rotulo: "Acompanhamento encerrado" },
                ]}
              />
              <Escolha
                nome="em-nome-de"
                legenda="Em nome de quem"
                dica="Quem acompanha: a mãe, o pai ou o responsável que precisa apresentar a declaração no trabalho, por exemplo."
                valor={emNomeDe}
                mudar={setEmNomeDe}
                opcoes={[
                  { valor: "atendido", rotulo: "Da pessoa atendida" },
                  { valor: "acompanhante", rotulo: "De quem acompanha" },
                ]}
              />
            </section>

            <section className="rounded-lg border bg-card p-4 sm:p-5 space-y-4">
              <h2 className="font-semibold text-foreground">Pessoas e finalidade</h2>
              <Campo id="nome-atendido" rotulo="Nome completo da pessoa atendida" dica="Ou o nome social completo.">
                <Input id="nome-atendido" autoComplete="off" value={c.nomeAtendido} onChange={(e) => mudar("nomeAtendido", e.target.value)} />
              </Campo>
              {emNomeDe === "acompanhante" && (
                <Campo id="acompanhante" rotulo="Nome completo de quem acompanha">
                  <Input id="acompanhante" autoComplete="off" value={c.acompanhante} onChange={(e) => mudar("acompanhante", e.target.value)} />
                </Campo>
              )}
              <Campo
                id="cpf"
                rotulo={emNomeDe === "acompanhante" ? "CPF de quem acompanha (opcional)" : "CPF da pessoa atendida (opcional)"}
              >
                <Input
                  id="cpf"
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="000.000.000-00"
                  className="max-w-xs"
                  value={c.cpf}
                  onChange={(e) => mudar("cpf", mascaraCpf(e.target.value))}
                />
              </Campo>
              <Campo
                id="finalidade"
                rotulo="Finalidade"
                dica="Para quem ou para que a declaração serve. Entra depois de “Declara-se, para fins de”."
              >
                <Input
                  id="finalidade"
                  list="sugestoes-de-finalidade"
                  autoComplete="off"
                  placeholder="apresentação ao empregador"
                  value={c.finalidade}
                  onChange={(e) => mudar("finalidade", e.target.value)}
                />
                <datalist id="sugestoes-de-finalidade">
                  {SUGESTOES_DE_FINALIDADE.map((s) => (
                    <option key={s} value={s} />
                  ))}
                </datalist>
              </Campo>
              {finalidadeGenerica(c.finalidade) && (
                <Aviso>
                  Escreva o motivo específico, como “apresentação à Empresa X”. O manual do CFP orienta evitar “para os
                  devidos fins”: é a finalidade que protege você quanto ao uso do documento.
                </Aviso>
              )}
            </section>

            <section className="rounded-lg border bg-card p-4 sm:p-5 space-y-4">
              <h2 className="font-semibold text-foreground">O atendimento</h2>
              <Escolha
                nome="modalidade"
                legenda="Onde"
                valor={c.modalidade}
                mudar={(v) => mudar("modalidade", v)}
                opcoes={[
                  { valor: "presencial", rotulo: "Presencial" },
                  { valor: "online", rotulo: "On-line" },
                ]}
              />
              {c.modalidade === "presencial" && (
                <Campo id="endereco" rotulo="Endereço do consultório">
                  <Input
                    id="endereco"
                    placeholder="Rua das Flores, 100, Centro, Natal (RN)"
                    value={c.endereco}
                    onChange={(e) => mudar("endereco", e.target.value)}
                  />
                </Campo>
              )}
              {comparecimento ? (
                <div className="grid gap-4 sm:grid-cols-3">
                  <Campo id="data" rotulo="Dia">
                    <Input id="data" type="date" value={c.data} onChange={(e) => mudar("data", e.target.value)} />
                  </Campo>
                  <Campo id="hora-inicio" rotulo="Das">
                    <Input id="hora-inicio" type="time" value={c.horaInicio} onChange={(e) => mudar("horaInicio", e.target.value)} />
                  </Campo>
                  <Campo id="hora-fim" rotulo="Às">
                    <Input id="hora-fim" type="time" value={c.horaFim} onChange={(e) => mudar("horaFim", e.target.value)} />
                  </Campo>
                </div>
              ) : (
                <>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Campo id="inicio" rotulo="Início do acompanhamento">
                      <Input id="inicio" type="date" value={c.inicio} onChange={(e) => mudar("inicio", e.target.value)} />
                    </Campo>
                    {tipo === "encerrado" ? (
                      <Campo id="fim" rotulo="Encerramento">
                        <Input id="fim" type="date" value={c.fim} onChange={(e) => mudar("fim", e.target.value)} />
                      </Campo>
                    ) : (
                      <Campo id="previsao" rotulo="Previsão de encerramento (opcional)">
                        <Input
                          id="previsao"
                          type="date"
                          value={c.previsaoDeEncerramento}
                          onChange={(e) => mudar("previsaoDeEncerramento", e.target.value)}
                        />
                      </Campo>
                    )}
                  </div>
                  <Campo id="frequencia" rotulo="Frequência, dias e horários" dica="Entra depois de “com sessões”.">
                    <Input
                      id="frequencia"
                      placeholder="semanais, às quartas-feiras, das 16h às 17h"
                      value={c.frequencia}
                      onChange={(e) => mudar("frequencia", e.target.value)}
                    />
                  </Campo>
                </>
              )}
              {pareceEstadoPsicologico(textoLivre) && (
                <Aviso>
                  A declaração não pode trazer sintomas, situações ou estados psicológicos (art. 9º, § 1º). Se for preciso
                  afirmar uma condição psicológica, o documento é o atestado, que vem de uma avaliação psicológica.
                </Aviso>
              )}
            </section>

            <section className="rounded-lg border bg-card p-4 sm:p-5 space-y-4">
              <h2 className="font-semibold text-foreground">Quem assina</h2>
              <Campo id="nome-profissional" rotulo="Seu nome completo" dica="Ou o seu nome social completo.">
                <Input
                  id="nome-profissional"
                  autoComplete="name"
                  value={c.nomeProfissional}
                  onChange={(e) => mudar("nomeProfissional", e.target.value)}
                />
              </Campo>
              <div className="grid gap-4 sm:grid-cols-2">
                <Campo id="crp" rotulo="CRP">
                  <Input
                    id="crp"
                    inputMode="numeric"
                    placeholder="06/123456"
                    value={c.crp}
                    onChange={(e) => mudar("crp", maskCrp(e.target.value))}
                  />
                </Campo>
                <Campo id="cidade" rotulo="Cidade da emissão">
                  <Input id="cidade" autoComplete="address-level2" value={c.cidade} onChange={(e) => mudar("cidade", e.target.value)} />
                </Campo>
              </div>
              <label className="flex items-start gap-2 text-sm text-foreground cursor-pointer">
                <input
                  type="checkbox"
                  className="mt-0.5 size-4 accent-primary"
                  checked={comTermo}
                  onChange={(e) => setComTermo(e.target.checked)}
                />
                <span>
                  Incluir o termo de entrega, numa página à parte, para quem receber assinar
                  <span className="text-muted-foreground"> (art. 16, § 1º)</span>
                </span>
              </label>
            </section>
          </form>

          <aside className="lg:sticky lg:top-6 space-y-4" aria-labelledby="t-previa">
            <h2 id="t-previa" className="text-sm font-medium text-muted-foreground">
              Prévia
            </h2>
            <div className="rounded-md border bg-white p-6 text-zinc-900 shadow-sm space-y-5 text-sm leading-relaxed">
              <p className="text-center font-bold tracking-wide">{texto.titulo}</p>
              {texto.corpo.map((p) => (
                <p key={p} className="text-justify text-pretty">
                  {p}
                </p>
              ))}
              <p>{texto.local}</p>
              <div className="pt-6 text-center">
                <div className="mx-auto mb-1 w-48 border-t border-zinc-500" aria-hidden />
                {texto.assinatura.map((linha, i) => (
                  <p key={linha + i} className={i === 0 ? "font-semibold" : "text-xs"}>
                    {linha}
                  </p>
                ))}
              </div>
            </div>
            {problemas.length > 0 ? (
              <div className="space-y-1.5 text-sm" aria-live="polite">
                <p className="font-medium text-foreground">Para baixar, falta:</p>
                <ul className="list-disc pl-5 text-muted-foreground space-y-0.5">
                  {problemas.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground" aria-live="polite">
                Pronta. Confira o texto antes de baixar.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button type="button" disabled={problemas.length > 0 || gerando} onClick={() => void baixar("pdf")}>
                <FileDown className="w-4 h-4" aria-hidden /> Baixar PDF
              </Button>
              <Button type="button" variant="outline" disabled={problemas.length > 0 || gerando} onClick={() => void baixar("word")}>
                <FileDown className="w-4 h-4" aria-hidden /> Baixar Word
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">O Word serve para imprimir no seu papel timbrado ou ajustar o texto.</p>
          </aside>
        </div>

        <section className="space-y-2 text-sm max-w-3xl">
          <h2 className="text-lg font-semibold text-foreground">Antes de entregar</h2>
          <ul className="list-disc pl-5 space-y-1.5 text-muted-foreground text-pretty">
            <li>
              Assine (e carimbe, se usar carimbo). Se o documento passar de uma página, rubrique as anteriores; a numeração
              já sai pronta (art. 5º, § 8º).
            </li>
            <li>
              Entregue à pessoa atendida, a quem a acompanha ou a quem pediu, e peça a assinatura no termo de entrega (art.
              16).
            </li>
            <li>Guarde uma cópia e o termo assinado com o prontuário por pelo menos 5 anos (art. 15).</li>
          </ul>
        </section>

        <section className="space-y-2 text-sm max-w-3xl">
          <h2 className="text-lg font-semibold text-foreground">Declaração ou atestado?</h2>
          <p className="text-muted-foreground text-pretty">
            A declaração só informa comparecimento, acompanhamento, dias e horários, sem sintomas, situações ou estados
            psicológicos (art. 9º). Para afirmar uma condição psicológica, justificar faltas por ela ou pedir afastamento, o
            documento é o atestado psicológico, que resulta de uma avaliação psicológica (art. 10). Esta ferramenta não faz
            atestado.
          </p>
          <p className="text-muted-foreground text-pretty">
            O texto segue a{" "}
            <a href={RESOLUCAO} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">
              Resolução CFP nº 06/2019
            </a>{" "}
            e os modelos do{" "}
            <a href={MANUAL_DO_CFP} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">
              Manual Orientativo de Registro e Elaboração de Documentos Psicológicos
            </a>{" "}
            (CFP, 2025). Cada documento é seu: confira o texto e, se precisar, ajuste no Word. Dúvida sobre um caso? A
            orientação do seu CRP é o caminho.
          </p>
        </section>

        <section className="rounded-xl border bg-card p-6 space-y-3 max-w-3xl">
          <h2 className="text-xl font-semibold text-foreground">No VozInterior, cada sessão já fica registrada</h2>
          <p className="text-muted-foreground text-pretty">
            O dia e o horário de cada sessão ficam na agenda, e a evolução, no prontuário no formato do CFP. Recibos, Pix e
            videochamada ficam no mesmo lugar.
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
