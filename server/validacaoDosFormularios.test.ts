import { describe, expect, it } from "vitest";
import { errosDaNovaConsulta, errosDoNovoPaciente, temErro } from "../shared/validacaoDosFormularios";

const pacienteVazio = { firstName: "", lastName: "", email: "", phone: "" };
const consultaVazia = { patientId: "", date: "", time: "", duration: "50" };

describe("validação do Novo paciente", () => {
  it("formulário vazio tem erro em nome, sobrenome e e-mail (telefone é opcional)", () => {
    const erros = errosDoNovoPaciente(pacienteVazio);
    expect(erros.firstName).toBe("Informe o nome.");
    expect(erros.lastName).toBe("Informe o sobrenome.");
    expect(erros.email).toBe("Informe o e-mail.");
    expect(erros.phone).toBe("");
    expect(temErro(erros)).toBe(true);
  });

  it("só espaços conta como vazio", () => {
    const erros = errosDoNovoPaciente({ ...pacienteVazio, firstName: "   ", lastName: " " });
    expect(erros.firstName).not.toBe("");
    expect(erros.lastName).not.toBe("");
  });

  it("e-mail sem @ ou sem final explica o que conferir", () => {
    for (const email of ["maria", "maria@", "maria@gmail", "maria@gmail.c", "ma ria@gmail.com"]) {
      expect(errosDoNovoPaciente({ ...pacienteVazio, email }).email).toMatch(/E-mail inválido/);
    }
  });

  it("telefone incompleto é erro; completo, com máscara, passa", () => {
    expect(errosDoNovoPaciente({ ...pacienteVazio, phone: "(11) 9999" }).phone).toMatch(/incompleto/);
    expect(errosDoNovoPaciente({ ...pacienteVazio, phone: "(11) 99999-0000" }).phone).toBe("");
  });

  it("preenchido certo não tem erro", () => {
    const erros = errosDoNovoPaciente({ firstName: "Ana", lastName: "Teste", email: "ana@exemplo.com", phone: "" });
    expect(temErro(erros)).toBe(false);
  });
});

describe("validação da Nova consulta", () => {
  it("sem paciente, data e hora: um erro em cada campo", () => {
    const erros = errosDaNovaConsulta(consultaVazia);
    expect(erros.patientId).toBe("Escolha o paciente.");
    expect(erros.date).toBe("Escolha a data.");
    expect(erros.time).toBe("Escolha a hora.");
    expect(erros.duration).toBe("");
    expect(temErro(erros)).toBe(true);
  });

  it("duração fora de 5 a 480 minutos, ou vazia, é erro", () => {
    for (const duration of ["", "0", "4", "481", "abc"]) {
      expect(errosDaNovaConsulta({ ...consultaVazia, duration }).duration).toMatch(/entre 5 e 480/);
    }
  });

  it("preenchida certo não tem erro", () => {
    const erros = errosDaNovaConsulta({ patientId: "7", date: "2026-12-20", time: "14:00", duration: "50" });
    expect(temErro(erros)).toBe(false);
  });
});
