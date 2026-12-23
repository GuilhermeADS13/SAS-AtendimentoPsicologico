/**
 * A Luma precisa saber das funções novas (2026-11): sem isto no mapa, ela responde
 * "não existe" ou inventa o caminho. Vale para a Luma da psicóloga (instruções do
 * modelo) e para a do paciente (respostas prontas, por palavra-chave).
 */
import { describe, expect, it } from "vitest";
import { clinicalSystemPrompt, pareceNavegacao } from "./ai/llm";
import { answerSiteHelp } from "./ai/site-help";

const psicologa = { userId: 7, role: "therapist" as const, therapistId: 11 };

describe("Luma da psicóloga conhece as funções de novembro", () => {
  const mapa = clinicalSystemPrompt(psicologa, undefined, true, undefined, { navegacao: true });

  it.each([
    ["recibo", /Gerar recibo/],
    ["recibo em PDF não é o do Imposto de Renda", /NÃO é o recibo do Imposto de Renda/],
    ["editar o recibo", /Ver e editar/],
    ["importar planilha", /Importar planilha/],
    ["lista de espera", /Lista de espera/],
    ["horário livre", /Horário livre/],
    ["instalar o app", /Instalar o app/],
    ["aparecer na busca", /Aparecer na busca de pacientes/],
    ["rede e mural", /Pacientes procurando/],
    ["pedido no sino", /pedidos chegam no sino/],
    ["recibos do Receita Saúde", /Recibos do Receita Saúde/],
    ["importar no Carnê-Leão", /Importar Escrituração/],
    ["lembretes de amanhã", /Lembretes de amanhã/],
    ["férias", /'Férias' marca folgas e férias/],
    ["indique colegas", /Indique colegas \(no menu aparece .*; o link da profissional/],
    ["o Vigia", /'Vigia da Luma' mostra o que foi protegido/],
    ["gênero no perfil", /Como o sistema se refere a você/],
  ])("%s", (_nome, texto) => {
    expect(mapa).toMatch(texto);
  });

  it("sabe que o paciente precisa criar a conta, mesmo fora de pergunta de navegação", () => {
    const semMapa = clinicalSystemPrompt(psicologa, undefined, true, undefined, { navegacao: false });
    expect(semMapa).toMatch(/O paciente PRECISA criar a própria conta/);
    expect(semMapa).toMatch(/NUNCA diga que o paciente não precisa se cadastrar/);
    // Só para a psicóloga: o paciente logado já tem conta.
    const doPaciente = clinicalSystemPrompt({ userId: 8, role: "patient" as const }, undefined, true, undefined, { navegacao: false });
    expect(doPaciente).not.toMatch(/CONTA DO PACIENTE/);
  });

  it("o menu curto tem Início, Rede e Indique colegas, como o menu de verdade", () => {
    const semMapa = clinicalSystemPrompt(psicologa, undefined, true, undefined, { navegacao: false });
    expect(semMapa).toMatch(/Menu da profissional: Início;[^.]*Rede;[^.]*Indique colegas/);
  });

  it("valor não definido: para a psicóloga, diz onde definir (ela é a responsável)", () => {
    for (const comFerramentas of [true, false]) {
      const p = clinicalSystemPrompt(psicologa, undefined, comFerramentas, undefined, { navegacao: false });
      expect(p).toMatch(/Preço padrão da consulta/);
      expect(p).not.toMatch(/confirmar o valor com o\(a\) psicólogo\(a\) responsável|confirmar com o\(a\) psicólogo\(a\) responsável/);
    }
  });

  it("as perguntas sobre elas trazem o mapa", () => {
    for (const pergunta of [
      "como gero o recibo?",
      "o que é o Vigia?",
      "tem lista de espera?",
      "como importo a planilha?",
      "como instalo o app?",
      "quero aparecer na busca",
      "dá para conseguir novos pacientes por aqui?",
      "como convido alguém do mural?",
      "dá para mandar tudo pro receita saúde?",
      "tem integração com o carnê-leão?",
      "dá para mandar os lembretes de amanhã?",
      "como mando lembrete pelo whatsapp?",
      "quero marcar minhas férias",
      "dá para bloquear a agenda em dezembro?",
      "como indico uma colega?",
      "onde pego meu link de indicação?",
      "quero mandar um feedback",
      "tenho uma sugestão para o sistema",
      "como reporto um problema?",
    ]) {
      expect(pareceNavegacao(pergunta), pergunta).toBe(true);
    }
    // Palavras do dia a dia clínico não puxam o mapa do menu.
    for (const pergunta of [
      "o paciente tem pouca rede de apoio, o que registrei?",
      "ele foi convidado para uma festa e evitou ir",
      "a paciente voltou das férias mais tranquila",
      "qual a indicação de psiquiatra para ela?",
    ]) {
      expect(pareceNavegacao(pergunta), pergunta).toBe(false);
    }
  });
});

describe("feedback das assinantes (17/12/2026)", () => {
  it("a Luma da psicóloga sabe que existe a tela Feedback", () => {
    const semMapa = clinicalSystemPrompt(psicologa, undefined, true, undefined, { navegacao: false });
    expect(semMapa).toMatch(/Ajuda; Feedback;/);
    const comMapa = clinicalSystemPrompt(psicologa, undefined, true, undefined, { navegacao: true });
    expect(comMapa).toMatch(/Feedback \(mandar para a equipe/);
  });
});

describe("aceite do vínculo (auditoria de 07/12/2026, item 5)", () => {
  it("a Luma da psicóloga sabe que o paciente aceita o convite e pode recusar", () => {
    const semMapa = clinicalSystemPrompt(psicologa, undefined, true, undefined, { navegacao: false });
    expect(semMapa).toMatch(/clica em 'Aceitar'/);
    expect(semMapa).toMatch(/Recusou o vínculo/);
  });

  it.each(["a psicóloga me cadastrou, e agora?", "não sou paciente dessa psicóloga", "como encerro o vínculo com a psicóloga?"])(
    "a Luma do paciente explica o convite: %s",
    (pergunta) => {
      const r = answerSiteHelp(pergunta);
      expect(r.topic).toBe("vinculo");
      // Sem saber quem atende, os rótulos são os neutros, iguais aos do convite e do menu.
      expect(r.content).toMatch(/“Não sou paciente”/);
      expect(r.content).toMatch(/“Quem me atende” > “Encerrar vínculo”/);
    },
  );

  it("a Luma do paciente cita os rótulos que ele vê, conforme quem o atende (QA de 09/12/2026)", () => {
    const dela = answerSiteHelp("não sou paciente dessa psicóloga", "feminino").content;
    expect(dela).toMatch(/“Não sou paciente dela”/);
    expect(dela).toMatch(/“Minha psicóloga” > “Encerrar vínculo”/);
    const dele = answerSiteHelp("não sou paciente dessa psicóloga", "masculino").content;
    expect(dele).toMatch(/“Não sou paciente dele”/);
    expect(dele).toMatch(/“Meu psicólogo”/);
    expect(answerSiteHelp("onde vejo minha psicóloga?", "masculino").content).toMatch(/abra “Meu psicólogo” no menu/);
  });
});

describe("Luma do paciente", () => {
  it("entrar na sala: não promete trava de 15 minutos (o botão não tem)", () => {
    const r = answerSiteHelp("como eu entro na videochamada da consulta?");
    expect(r.content).toContain("Entrar na sala");
    expect(r.content).not.toMatch(/15 minutos/);
  });

  it("recibo: quem emite é a psicóloga", () => {
    for (const pergunta of ["como peço recibo para o imposto de renda?", "quero o recibo do que paguei"]) {
      const r = answerSiteHelp(pergunta);
      expect(r.topic, pergunta).toBe("receipt");
      expect(r.content).toContain("Mensagens");
      // Desde 2025 o recibo do IR de quem atende sem CNPJ é o do Receita Saúde: o
      // comprovante em PDF não pode ser vendido como "pronto para o Imposto de Renda".
      expect(r.content).toContain("Receita Saúde");
      expect(r.content).not.toMatch(/pronto para o Imposto de Renda/i);
    }
  });

  it("instalar o app", () => {
    for (const pergunta of ["como instalo o app?", "tem aplicativo para baixar?", "dá para colocar na tela inicial do celular?"]) {
      const r = answerSiteHelp(pergunta);
      expect(r.topic, pergunta).toBe("app");
      expect(r.content).toContain("Instalar o app");
    }
  });

  it("encontrar uma psicóloga", () => {
    for (const pergunta of [
      "não tenho psicóloga, como encontro uma?",
      "quero achar um psicólogo",
      "a primeira conversa é paga?",
      "como cancelo meu pedido?",
      "recebi um convite de uma psicóloga",
      "como apareço no mural?",
    ]) {
      const r = answerSiteHelp(pergunta);
      expect(r.topic, pergunta).toBe("encontrar");
      expect(r.content).toContain("Encontrar uma psicóloga");
      expect(r.content).toContain("no sino");
    }
    // Convite para a sessão em grupo continua sendo da chamada, e "rede de apoio" não é a Rede.
    expect(answerSiteHelp("recebi um convite da minha psicóloga para a sessão de casal, como entro?").topic).not.toBe("encontrar");
    expect(answerSiteHelp("minha rede de apoio é pequena").topic).not.toBe("encontrar");
    // Quem já tem psicóloga continua indo para a tela de quem o atende e para a agenda.
    expect(answerSiteHelp("onde vejo minha psicóloga?").topic).toBe("therapist");
    expect(answerSiteHelp("quero cancelar a consulta de amanhã").topic).toBe("reschedule");
  });

  it("não confunde com outros assuntos", () => {
    expect(answerSiteHelp("como faço para ir para a sala?").topic).toBe("video");
    expect(answerSiteHelp("o app não abre a câmera").topic).toBe("video");
    expect(answerSiteHelp("como pago a consulta?").topic).toBe("payments");
  });
});
