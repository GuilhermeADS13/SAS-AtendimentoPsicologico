import { describe, expect, it } from "vitest";
import { palavrasDoGenero } from "../shared/genero";
import { metaDaPagina } from "../shared/paginasDoSite";

/** QA de 09/12/2026, item 17: o texto não presume o gênero de quem atende. */
describe("palavrasDoGenero", () => {
  it("psicóloga, psicólogo e neutro (sem escolha)", () => {
    expect(palavrasDoGenero("feminino")).toMatchObject({ indique: "Indique uma colega", souProfissional: "Sou psicóloga", quemMeAtende: "Minha psicóloga", naoSouPaciente: "Não sou paciente dela", conectandoCom: "Conectando com a psicóloga…", aguardandoEntrar: "Aguardando a psicóloga entrar…" });
    expect(palavrasDoGenero("masculino")).toMatchObject({ indique: "Indique um colega", souProfissional: "Sou psicólogo", quemMeAtende: "Meu psicólogo", naoSouPaciente: "Não sou paciente dele", conectandoCom: "Conectando com o psicólogo…", aguardandoEntrar: "Aguardando o psicólogo entrar…" });
    for (const g of [null, undefined, "", "outro"]) {
      expect(palavrasDoGenero(g)).toMatchObject({ indique: "Indique colegas", souProfissional: "Sou profissional", quemMeAtende: "Quem me atende", naoSouPaciente: "Não sou paciente", conectandoCom: "Conectando com quem te atende…", aguardandoEntrar: "Aguardando quem te atende entrar…" });
    }
  });

  it("o neutro não tem 'ela' nem 'ele'", () => {
    for (const texto of Object.values(palavrasDoGenero(null))) {
      expect(texto).not.toMatch(/\b(ela|ele|dela|dele|psicóloga|psicólogo)\b/i);
    }
  });

  it("o título da aba segue a conta", () => {
    expect(metaDaPagina("/psicologa").titulo).toBe("Quem me atende — VozInterior");
    expect(metaDaPagina("/psicologa", { "/psicologa": "Meu psicólogo" }).titulo).toBe("Meu psicólogo — VozInterior");
    expect(metaDaPagina("/indique", { "/indique": "Indique uma colega" }).titulo).toBe("Indique uma colega — VozInterior");
    // A troca vale só para a própria rota.
    expect(metaDaPagina("/dashboard", { "/psicologa": "Meu psicólogo" }).titulo).toBe("Início — VozInterior");
  });
});
