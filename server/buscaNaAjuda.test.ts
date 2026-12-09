import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { filtrarDuvidas, textoDoNo } from "../client/src/lib/buscaNaAjuda";

const duvidas = [
  {
    pergunta: "Como gero o recibo do paciente",
    resposta: createElement("ul", null, createElement("li", null, "Na aba ", createElement("strong", null, "Pagamentos"), ", toque em Gerar recibo.")),
  },
  { pergunta: "Esqueci minha senha", resposta: "Toque em “Esqueci a senha” na tela de entrar." },
  { pergunta: "Como recebo por Pix", resposta: createElement("p", null, "Em Perfil, cole a chave ", 42, " vezes não precisa.") },
];

// QA de 09/12/2026: a Ajuda tinha 27 perguntas e nenhuma busca.
describe("busca na Ajuda", () => {
  it("lê o texto das respostas em JSX, inclusive negrito e números", () => {
    expect(textoDoNo(duvidas[0].resposta)).toContain("Pagamentos");
    expect(textoDoNo(duvidas[2].resposta)).toContain("42");
  });

  it("acha pela resposta, sem acento e sem maiúscula", () => {
    expect(filtrarDuvidas(duvidas, "pagamentos").map((d) => d.pergunta)).toEqual(["Como gero o recibo do paciente"]);
    expect(filtrarDuvidas(duvidas, "RECIBO")).toHaveLength(1);
    expect(filtrarDuvidas(duvidas, "senha")).toHaveLength(1);
  });

  it("exige todas as palavras; busca vazia mostra tudo", () => {
    expect(filtrarDuvidas(duvidas, "pix perfil")).toHaveLength(1);
    expect(filtrarDuvidas(duvidas, "pix senha")).toHaveLength(0);
    expect(filtrarDuvidas(duvidas, "   ")).toHaveLength(3);
  });
});
