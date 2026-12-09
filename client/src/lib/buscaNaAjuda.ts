import { isValidElement, type ReactNode } from "react";
import { contemTodos, termosDaBusca } from "@shared/buscaTexto";

/** O texto de uma resposta da Ajuda (JSX com listas, negrito e links), para a busca. */
export function textoDoNo(no: ReactNode): string {
  if (no == null || typeof no === "boolean") return "";
  if (typeof no === "string" || typeof no === "number") return String(no);
  if (Array.isArray(no)) return no.map(textoDoNo).join(" ");
  if (isValidElement<{ children?: ReactNode }>(no)) return textoDoNo(no.props.children);
  return "";
}

/**
 * Perguntas da Ajuda que têm TODAS as palavras buscadas, na pergunta ou na resposta,
 * sem diferenciar acento nem maiúscula (QA de 09/12/2026: 27 perguntas sem busca).
 */
export function filtrarDuvidas<T extends { pergunta: string; resposta: ReactNode }>(duvidas: T[], busca: string): T[] {
  const termos = termosDaBusca(busca);
  if (!termos.length) return duvidas;
  return duvidas.filter((d) => contemTodos(`${d.pergunta} ${textoDoNo(d.resposta)}`, termos));
}
