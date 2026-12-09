import { useEffect, useState } from "react";
import { Eye, X } from "lucide-react";
import { LINK_CADASTRO_PSICOLOGA } from "@shared/entradaNoSite";
import { DEMONSTRACAO_BLOQUEADA, emDemonstracao, entrarNaDemonstracao, sairDaDemonstracao } from "@/lib/demonstracao";

/**
 * Aviso enquanto a pessoa navega pela demonstração: dados fictícios, nada é
 * salvo, e os dois caminhos de saída (criar a conta ou voltar ao site).
 *
 * Nas telas do painel, no computador, ele mora DENTRO da barra do topo
 * (FaixaDaDemonstracaoNoTopo): antes ficava solto por cima dela e cobria o
 * título da tela e o dos diálogos (QA de 09/12/2026). No celular e nas páginas
 * sem o painel, fica embaixo; o painel reserva espaço para ele não cobrir o fim.
 */
export function FaixaDaDemonstracao() {
  if (!emDemonstracao()) return null;
  return (
    <div
      role="status"
      className="fixed inset-x-3 bottom-3 z-[60] flex items-center gap-2 rounded-full border border-primary/30 bg-card/95 py-1.5 pl-4 pr-1.5 text-sm shadow-lg backdrop-blur md:inset-x-auto md:left-1/2 md:-translate-x-1/2 md:[body:has([data-barra-topo])_&]:hidden"
    >
      <ConteudoDaFaixa />
    </div>
  );
}

/** A mesma faixa, no meio da barra do topo do painel (só no computador). */
export function FaixaDaDemonstracaoNoTopo() {
  if (!emDemonstracao()) return null;
  return (
    <div
      role="status"
      className="mx-3 hidden min-w-0 items-center gap-2 rounded-full border border-primary/30 bg-card py-1 pl-3 pr-1 text-sm md:flex"
    >
      <ConteudoDaFaixa />
    </div>
  );
}

function ConteudoDaFaixa() {
  return (
    <>
      <Eye className="size-4 shrink-0 text-primary" aria-hidden />
      <span className="min-w-0 flex-1 truncate text-foreground">
        <strong className="font-semibold">Demonstração</strong>
        <span className="text-muted-foreground"> · dados fictícios, nada é salvo</span>
      </span>
      <button
        type="button"
        onClick={() => sairDaDemonstracao(LINK_CADASTRO_PSICOLOGA)}
        className="shrink-0 rounded-full bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90"
      >
        Criar minha conta
      </button>
      <button
        type="button"
        onClick={() => sairDaDemonstracao()}
        aria-label="Sair da demonstração"
        title="Sair da demonstração"
        className="grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        <X className="size-4" />
      </button>
    </>
  );
}

/** /demonstracao: marca a aba e abre o painel com os dados fictícios. */
export function EntrarNaDemonstracao() {
  const [bloqueada, setBloqueada] = useState(false);
  useEffect(() => {
    if (!entrarNaDemonstracao("/dashboard")) setBloqueada(true);
  }, []);
  if (!bloqueada) return null;
  return (
    <div role="alert" className="mx-auto max-w-md p-6 text-center text-sm text-muted-foreground">
      <p>{DEMONSTRACAO_BLOQUEADA}</p>
      <a href="/" className="mt-3 inline-block font-medium text-primary underline-offset-4 hover:underline">
        Voltar ao site
      </a>
    </div>
  );
}
