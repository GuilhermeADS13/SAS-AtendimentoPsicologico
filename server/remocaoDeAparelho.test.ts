import { describe, expect, it } from "vitest";
import { remocaoDoAparelho, saidaDaSessao } from "../client/src/lib/remocaoDeAparelho";

// QA de 09/12/2026: o "Remover" do aparelho em uso parecia igual aos outros.
describe("remover o aparelho em uso", () => {
  it("avisa antes do clique e diz a consequência no botão da confirmação", () => {
    const este = remocaoDoAparelho({ nome: "Chrome no Windows", esteAparelho: true });
    expect(este.aviso).toMatch(/código novo agora/);
    expect(este.botao).toBe("Remover este");
    expect(este.descricao).toMatch(/usando agora/);
    expect(este.confirmar).toBe("Remover e pedir o código");
  });

  it("outro aparelho: sem aviso na linha, confirmação simples com o nome", () => {
    const outro = remocaoDoAparelho({ nome: "Safari no iPhone", esteAparelho: false });
    expect(outro.aviso).toBeNull();
    expect(outro.titulo).toBe("Remover Safari no iPhone?");
    expect(outro.confirmar).toBe("Remover");
  });

  it("login do paciente em uso: avisa que sai da conta agora", () => {
    const esta = saidaDaSessao({ nome: "Chrome no Android", estaSessao: true });
    expect(esta.aviso).toMatch(/sai da conta agora/);
    expect(esta.confirmar).toBe("Sair da conta agora");
    expect(saidaDaSessao({ nome: "Firefox", estaSessao: false }).aviso).toBeNull();
  });
});
