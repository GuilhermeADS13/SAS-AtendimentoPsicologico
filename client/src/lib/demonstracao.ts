/**
 * Demonstração sem cadastro (2026-11-10): o sistema de verdade, com dados
 * fictícios, sem servidor e sem banco. Quem chega pela Home toca em "Ver
 * demonstração" e navega como psicóloga.
 *
 * Como funciona: o front decide quem está logado só pelo `auth.me`, então na
 * demonstração o cliente tRPC troca o link HTTP por `linkDaDemonstracao`, que
 * responde as consultas aqui mesmo (dadosDaDemonstracao.ts) e recusa toda
 * gravação com um aviso. Nenhuma chamada chega à API; nada é salvo.
 *
 * A marca fica no sessionStorage: some ao fechar a aba, e "Sair" limpa.
 */
import { TRPCClientError, type TRPCLink } from "@trpc/client";
import { observable } from "@trpc/server/observable";
import type { AppRouter } from "../../../server/routers";
import { respostaDaDemonstracao } from "./dadosDaDemonstracao";

const CHAVE = "vozinterior-demonstracao";
/** O tour abre na primeira tela da demonstração e não volta depois de visto (ou pulado). */
const CHAVE_DO_TOUR = "vozinterior-demonstracao-tour";

export function emDemonstracao(): boolean {
  try {
    return sessionStorage.getItem(CHAVE) === "1";
  } catch {
    return false;
  }
}

export const DEMONSTRACAO_BLOQUEADA =
  "Este navegador não deixou abrir a demonstração (armazenamento do site bloqueado). Tente em outra aba ou outro navegador.";

/**
 * Entra e recarrega: o cliente tRPC é montado uma vez, no carregamento.
 * Devolve false, sem sair da página, se a marca não ficou gravada (aba privada
 * ou armazenamento bloqueado): sem ela o painel abriria a conta DE VERDADE de
 * quem já está logada, achando que é a demonstração.
 */
export function entrarNaDemonstracao(destino = "/dashboard"): boolean {
  try {
    sessionStorage.setItem(CHAVE, "1");
  } catch {}
  if (!emDemonstracao()) return false;
  window.location.href = destino;
  return true;
}

export function sairDaDemonstracao(destino = "/"): void {
  try {
    sessionStorage.removeItem(CHAVE);
    sessionStorage.removeItem(CHAVE_DO_TOUR);
    // O passo do tour fica guardado por conta; o da conta fictícia não deve sobrar.
    for (const k of Object.keys(sessionStorage)) if (k.startsWith("luma-onboarding-step:")) sessionStorage.removeItem(k);
  } catch {}
  window.location.href = destino;
}

function lerTourVisto(): boolean {
  try {
    return sessionStorage.getItem(CHAVE_DO_TOUR) === "visto";
  } catch {
    return true;
  }
}

export const AVISO_DA_DEMONSTRACAO = "Isto é uma demonstração: nada é salvo. Crie sua conta grátis para usar de verdade.";

/**
 * Na demonstração nenhum código Pix sai da tela (QR, "Copiar Pix", texto do
 * WhatsApp). O da aba Assinatura é o Pix DE VERDADE do VozInterior, e o da
 * psicóloga fictícia usa uma chave de e-mail que pode existir: qualquer um dos
 * dois seria pagável por um visitante (QA de 09/12/2026). Todos os pontos que
 * mostram Pix passam por aqui.
 */
export const AVISO_DE_PIX_NA_DEMONSTRACAO = "Na demonstração não há Pix de verdade: nada pode ser pago aqui.";
export function pixPagavel(codigo: string | null | undefined): string | null {
  if (!codigo || emDemonstracao()) return null;
  return codigo;
}

/**
 * Gravações que acontecem sozinhas na tela (marcar como lida, "digitando", fim do
 * tour): respondem "ok" em silêncio, para não pipocar aviso sem a pessoa ter feito nada.
 */
const SILENCIOSAS = new Set(["chat.markRead", "chat.setTyping", "me.completeOnboarding", "notifications.dismiss", "notifications.dismissAll"]);

/** Consultas que só servem para abrir um arquivo: na demonstração não há arquivo nenhum. */
const ABREM_ARQUIVO = new Set(["documents.urlDoArquivo", "documents.textoDoArquivo", "chat.attachmentUrl", "me.urlDoDocumento"]);
export const AVISO_DE_ARQUIVO_NA_DEMONSTRACAO = "Na demonstração os arquivos não abrem. Crie sua conta grátis para usar de verdade.";

export const linkDaDemonstracao: TRPCLink<AppRouter> = () => ({ op }) =>
  observable((observer) => {
    if (op.path === "auth.logout") {
      sairDaDemonstracao();
      observer.next({ result: { type: "data", data: { success: true } } });
      observer.complete();
      return;
    }
    if (op.path === "me.completeOnboarding") {
      try {
        sessionStorage.setItem(CHAVE_DO_TOUR, "visto");
      } catch {}
    }
    if (op.type === "mutation" && !SILENCIOSAS.has(op.path)) {
      observer.error(TRPCClientError.from(new Error(AVISO_DA_DEMONSTRACAO)));
      return;
    }
    if (ABREM_ARQUIVO.has(op.path)) {
      observer.error(TRPCClientError.from(new Error(AVISO_DE_ARQUIVO_NA_DEMONSTRACAO)));
      return;
    }
    const data =
      op.type === "mutation"
        ? { success: true }
        : op.path === "me.onboarding"
          ? { visto: lerTourVisto() }
          : respostaDaDemonstracao(op.path, op.input);
    // Um respiro, como a rede: a tela mostra o "carregando" que mostraria de verdade.
    const t = setTimeout(() => {
      observer.next({ result: { type: "data", data } });
      observer.complete();
    }, 120);
    return () => clearTimeout(t);
  });
