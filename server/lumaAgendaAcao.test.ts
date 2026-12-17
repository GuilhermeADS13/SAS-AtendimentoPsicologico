import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { FakeToolCallingModel, createAgent, tool } from "langchain";
import { z } from "zod";
import {
  ANOTACOES_RETIRADAS,
  clinicalSystemPrompt,
  falaSoDeAgenda,
  forcarPropostaDeAgenda,
  pararNaProposta,
  pareceAcaoDeAgenda,
  pareceLeituraDeAgenda,
  pareceNavegacao,
  pareceRascunhoDeProntuario,
  pareceRespostaDeAgenda,
  prepareMessagesForAgent,
  textoDaProposta,
  trazAnotacoesClinicas,
  type LumaPendingAction,
} from "./ai/llm";

/**
 * Regressão: a Luma clínica curto-circuitava com "Não encontrei registros" quando
 * o paciente não tinha sessão/documento — bloqueando o PRIMEIRO agendamento de um
 * paciente recém-cadastrado. `pareceAcaoDeAgenda` é o que evita esse atalho para
 * pedidos de ação na agenda; aqui garantimos que ela distingue ação de leitura.
 */
describe("pareceAcaoDeAgenda", () => {
  it.each([
    "agende uma consulta para amanhã às 15h",
    "marque a Ana quinta às 14h",
    "remarcar a consulta de sexta",
    "reagendar para outro dia",
    "cancelar a consulta de hoje",
    "desmarcar o horário",
    "registrar o pagamento da última sessão",
    "marcar pagamento como pago",
    "criar uma nova consulta para este paciente",
    "abrir um novo agendamento",
  ])("reconhece ação de agenda: %s", (msg) => {
    expect(pareceAcaoDeAgenda(msg)).toBe(true);
  });

  it.each([
    "resumir os últimos registros autorizados",
    "como está a evolução do paciente?",
    "quanto é 1 + 1",
    "organizar os próximos pontos para a sessão",
    "qual a capital da França",
  ])("NÃO confunde leitura/fora de escopo com ação: %s", (msg) => {
    expect(pareceAcaoDeAgenda(msg)).toBe(false);
  });
});

/**
 * Perguntas de navegação ("onde vejo X", "como faço Y aqui") sao USO DO SISTEMA e
 * nao dependem de registros — nao podem cair no atalho de "sem registros". Aqui
 * garantimos que `pareceNavegacao` reconhece navegacao e nao confunde com leitura
 * clinica ("como está a evolução") nem com fora de escopo.
 */
describe("pareceNavegacao", () => {
  it.each([
    "onde vejo meus pacientes?",
    "onde fica o financeiro",
    "como faço para cadastrar um paciente",
    "como acesso os pagamentos",
    "como entro na videochamada",
    "como cadastro um paciente aqui",
    "como coloco meu prontuário aqui?",
    "como envio o meu modelo de prontuário",
    "como anexo um documento",
    // Funções de 2026-11: a pergunta tem que trazer o mapa, senão a Luma não sabe delas.
    "como gero o recibo do paciente?",
    "dá para fazer recibo para o imposto de renda?",
    "como importo meus pacientes da planilha do excel",
    "tem lista de espera?",
    "como instalo o app no celular",
    "tem aplicativo para baixar?",
  ])("reconhece navegação: %s", (msg) => {
    expect(pareceNavegacao(msg)).toBe(true);
  });

  it.each([
    "resumir os últimos registros autorizados",
    "como está a evolução do paciente?",
    "agende uma consulta para amanhã",
    "quanto é 1 + 1",
    "mande o lembrete pelo whatsapp",
  ])("NÃO confunde leitura/ação/fora de escopo com navegação: %s", (msg) => {
    expect(pareceNavegacao(msg)).toBe(false);
  });
});

/**
 * Regressão: perguntada "qual é o meu próximo paciente?", a Luma respondia que "o
 * sistema não dispõe de uma visualização direta dos próximos atendimentos" e mandava
 * abrir Agendamentos — falso, o dado existe. Faltavam duas coisas: uma ferramenta que
 * lesse a agenda da PRÓPRIA profissional (as outras leituras exigem patientId) e este
 * detector, para a pergunta não morrer no atalho de "sem registros clínicos" quando o
 * paciente selecionado ainda não tem sessão lançada.
 */
describe("pareceLeituraDeAgenda", () => {
  it.each([
    "qual é o meu próximo paciente?",
    "quem é o próximo atendimento?",
    "qual a próxima consulta?",
    "o que eu tenho hoje?",
    "o que tenho amanhã?",
    "como está a minha agenda?",
    "tenho consultas hoje?",
    "agenda de hoje",
  ])("reconhece leitura de agenda: %s", (msg) => {
    expect(pareceLeituraDeAgenda(msg)).toBe(true);
  });

  // Gestão da prática — também não depende de registro clínico.
  it.each([
    "quem ainda não confirmou?",
    "quem está sumido?",
    "quem não vem há mais de um mês?",
    "quem está devendo?",
    "quanto eu tenho a receber?",
    "pagamentos pendentes",
    "quais prontuários estão incompletos?",
    "tem prontuário incompleto?",
    "o que falta preencher?",
    "estou em dia com o CRP?",
  ])("reconhece gestão da prática: %s", (msg) => {
    expect(pareceLeituraDeAgenda(msg)).toBe(true);
  });

  it.each([
    "resumir os últimos registros autorizados",
    // "reSUMIr" contém "sumir": sem \b no padrão de "sumido", um pedido de LEITURA
    // clínica era tratado como gestão da prática e escapava do atalho.
    "resumir a última sessão",
    "como está a evolução do paciente?",
    "quanto é 1 + 1",
    "onde vejo meus pacientes?",
    "agende uma consulta para amanhã",
  ])("NÃO confunde leitura clínica/navegação/ação/fora de escopo: %s", (msg) => {
    expect(pareceLeituraDeAgenda(msg)).toBe(false);
  });
});

/**
 * Regressao: pedir "organize estas anotacoes em rascunho" caia no atalho de "nao
 * encontrei registros clinicos". Mas o rascunho NAO depende de registro -- o texto
 * vem na propria mensagem. E o pior caso possivel: quebrava justamente na PRIMEIRA
 * sessao, quando nao ha registro algum e ela precisa escrever o primeiro.
 */
describe("pareceRascunhoDeProntuario", () => {
  it.each([
    "organize estas minhas anotações da sessão em rascunho: paciente chegou atrasada",
    "faz um rascunho pra mim",
    "me ajuda a montar o prontuário dessa sessão",
    "transforma minhas notas em SOAP",
    "pode estruturar essas anotações?",
    "preciso escrever a evolução da sessão de hoje",
  ])("reconhece pedido de rascunho: %s", (msg) => {
    expect(pareceRascunhoDeProntuario(msg)).toBe(true);
  });

  it.each([
    "resumir os últimos registros autorizados",
    "como está a evolução do paciente?",
    "me dê o resumo da última sessão",
    "quanto é 1 + 1",
    "agende uma consulta para amanhã",
  ])("NÃO confunde leitura clínica/ação/fora de escopo: %s", (msg) => {
    expect(pareceRascunhoDeProntuario(msg)).toBe(false);
  });

  describe("anotações de sessão coladas não vão para a IA (só estrutura)", () => {
    it.each([
      "organize estas minhas anotações da sessão em rascunho: paciente chegou atrasada",
      "transforma minhas notas em SOAP\npaciente relatou insônia, chorou ao falar do irmão",
      "Paciente compareceu pontualmente, relatou piora da ansiedade no trabalho e dificuldade para dormir. Verbalizou conflito com o chefe e disse que pensa em pedir demissão. Combinamos registrar os episódios ao longo da semana.",
    ])("barra: %s", (msg) => {
      expect(trazAnotacoesClinicas(msg)).toBe(true);
    });

    it.each([
      "faz um rascunho pra mim",
      "como preencher a evolução?",
      "me ajuda a montar o prontuário dessa sessão",
      "quais campos a resolução do CFP exige no prontuário?",
      "qual é o meu próximo paciente?",
    ])("passa (pergunta de estrutura ou agenda): %s", (msg) => {
      expect(trazAnotacoesClinicas(msg)).toBe(false);
    });

    it("tira as anotações do histórico: nem na pergunta seguinte elas vão", () => {
      const preparadas = prepareMessagesForAgent([
        { role: "user", content: "organize minhas anotações: paciente relatou insônia e chorou" },
        { role: "assistant", content: "Para proteger os seus pacientes..." },
        { role: "user", content: "então monta um modelo em branco" },
      ]);
      expect(preparadas[0].content).toBe(ANOTACOES_RETIRADAS);
      expect(JSON.stringify(preparadas)).not.toContain("insônia");
      expect(preparadas.at(-1)?.content).toBe("então monta um modelo em branco");
    });
  });

  /**
   * Trava contra um erro que ja aconteceu: ao editar por script, um `\b` virou o
   * caractere BACKSPACE (codepoint 8) dentro da regex. Compilou, passou no
   * typecheck e simplesmente nunca casava -- e o caractere e INVISIVEL no editor.
   */
  it("o fonte não contém caracteres de controle invisíveis", () => {
    const fonte = readFileSync(new URL("./ai/llm.ts", import.meta.url), "utf8");
    const controle = [...fonte].filter((c) => {
      const cp = c.charCodeAt(0);
      return cp < 32 && cp !== 9 && cp !== 10 && cp !== 13;
    });
    expect(controle).toHaveLength(0);
  });
});

/**
 * Fallback DETERMINÍSTICO: gpt-oss às vezes NARRA a ação ("responda sim") em vez de
 * CHAMAR a ferramenta — e sem a chamada nenhuma proposta é emitida, então o botão de
 * confirmação nunca aparece. `forcarPropostaDeAgenda` reinvoca o modelo forçando a
 * chamada de ferramenta e, quando uma ferramenta de escrita propõe (seta o pending),
 * devolve um texto de confirmação sintetizado do resumo. Aqui exercitamos a
 * orquestração (dispatch por nome, laço read→write, condição de parada) com um modelo
 * e ferramentas fakes — sem depender do provedor real.
 */
describe("forcarPropostaDeAgenda", () => {
  // Modelo fake: devolve, a cada invoke, o próximo conjunto de tool_calls da fila.
  function modeloFake(fila: Array<Array<{ name: string; args: Record<string, unknown>; id?: string }>>) {
    let i = 0;
    const bound = {
      invoke: async () => ({ content: "", tool_calls: fila[i++] ?? [] }),
    };
    return { bindTools: () => bound } as unknown as Parameters<typeof forcarPropostaDeAgenda>[0];
  }

  const mensagens = [{ role: "user" as const, content: "cancele a consulta #12" }];

  it("propõe a ação quando o modelo chama a ferramenta de escrita (1 passo)", async () => {
    let pending: LumaPendingAction | undefined;
    const resumo = "Agendar consulta com Fulano em 22/09/2026 10:00, 60 minutos.";
    const tools = [
      { name: "agendar_consulta", invoke: async () => { pending = { code: "cod123456", toolName: "agendar_consulta", resumo }; return "AINDA NÃO EXECUTADO."; } },
    ] as unknown as Parameters<typeof forcarPropostaDeAgenda>[1];

    const texto = await forcarPropostaDeAgenda(
      modeloFake([[{ name: "agendar_consulta", args: { scheduledAt: "2026-09-22T10:00:00" }, id: "1" }]]),
      tools, "sys", mensagens, () => pending,
    );
    expect(pending).toBeDefined();
    expect(texto).toContain(resumo);
    expect(texto).toContain("Confirmar");
  });

  it("consulta a agenda e só então propõe (read → write)", async () => {
    let pending: LumaPendingAction | undefined;
    const resumo = "Cancelar a consulta #12 de 22/09/2026, 10:00.";
    const tools = [
      { name: "get_patient_appointments", invoke: async () => "consultas: #12 em 22/09 10:00" },
      { name: "cancelar_consulta", invoke: async () => { pending = { code: "cod123456", toolName: "cancelar_consulta", resumo }; return "AINDA NÃO EXECUTADO."; } },
    ] as unknown as Parameters<typeof forcarPropostaDeAgenda>[1];

    const texto = await forcarPropostaDeAgenda(
      modeloFake([
        [{ name: "get_patient_appointments", args: {}, id: "1" }],
        [{ name: "cancelar_consulta", args: { appointmentId: 12 }, id: "2" }],
      ]),
      tools, "sys", mensagens, () => pending,
    );
    expect(pending?.toolName).toBe("cancelar_consulta");
    expect(texto).toContain(resumo);
  });

  it("desiste (retorna undefined) se o modelo não chama ferramenta nenhuma", async () => {
    let pending: LumaPendingAction | undefined;
    const tools = [] as unknown as Parameters<typeof forcarPropostaDeAgenda>[1];
    const texto = await forcarPropostaDeAgenda(modeloFake([[]]), tools, "sys", mensagens, () => pending);
    expect(texto).toBeUndefined();
  });
});

/**
 * REGRESSAO: `\bmar(?:c|qu)` e `\bpag` casavam com o PREFIXO, nao com o verbo.
 * Todo paciente chamado Marcos, Marcela, Marcia ou Marcio virava "acao na agenda"
 * — inclusive em pedido de leitura pura — e a Luma respondia propondo mexer na
 * agenda. O mesmo valia para "pagina" escrito sem acento.
 */
describe("nome proprio e substantivo nao sao acao de agenda", () => {
  it.each([
    "Como esta o Marcos?",
    "Resuma a ultima sessao da Marcela",
    "O Marcos faltou ontem",
    "Quais as queixas da Marcia?",
    "Marcio relatou ansiedade",
    "Marcelo melhorou desde o inicio",
    "em qual pagina vejo isso",
    "essa pagina nao abre",
  ])("NAO e acao de agenda: %s", (fala) => {
    expect(pareceAcaoDeAgenda(fala)).toBe(false);
  });

  /** E o verbo de verdade continua sendo reconhecido, em varias conjugacoes. */
  it.each([
    "marcar consulta para quinta",
    "quero marcar com o Marcos",
    "marque uma consulta",
    "marquei errado, pode corrigir?",
    "ja marcou a proxima?",
    "remarcar a consulta de sexta",
    "desmarque a de amanha",
    "registrar pagamento da consulta",
    "o paciente pagou ontem",
    "quero pagar agora",
    "marcado para as 10h",
  ])("E acao de agenda: %s", (fala) => {
    expect(pareceAcaoDeAgenda(fala)).toBe(true);
  });
});

/**
 * Remarcar dava 429 nos 3 provedores (16/12/2026): cada volta ao modelo levava o
 * prompt inteiro (~4.800 tokens) e eram três (achar a consulta, propor, escrever a
 * frase final), acima de 8000 por minuto. Agora o pedido só de agenda vai enxuto e
 * o agente para quando a ação é proposta.
 */
describe("pedido só de agenda cabe no limite por minuto", () => {
  const psicologa = { userId: 7, role: "therapist" as const, therapistId: 1 };

  it("o prompt enxuto tira o que não serve para agendar e mantém o protocolo", () => {
    const cheio = clinicalSystemPrompt(psicologa, undefined, true, undefined, { acaoDeAgenda: true });
    const enxuto = clinicalSystemPrompt(psicologa, undefined, true, undefined, { acaoDeAgenda: true, soAgenda: true });
    for (const bloco of ["Assinatura do VozInterior", "CONTA DO PACIENTE", "PRONTUÁRIO: SÓ A ESTRUTURA", "Suas capacidades", "Menu da profissional"]) {
      expect(cheio).toContain(bloco);
      expect(enxuto).not.toContain(bloco);
    }
    for (const bloco of ["SEGURANÇA (crise)", "ESCOPO TRANCADO", "VALOR de consulta", "clicar em 'Confirmar'", "horário de Brasília", "Paciente da conversa"]) {
      expect(enxuto).toContain(bloco);
    }
    expect(enxuto.length).toBeLessThan(cheio.length * 0.6);
  });

  it.each(["sim", "ok, pode", "amanhã às 15h", "quinta 14:30", "50 minutos", "não, na sexta"])(
    "resposta curta continua sendo agenda: %s",
    (fala) => expect(pareceRespostaDeAgenda(fala)).toBe(true),
  );

  it.each(["e quanto custa o Voz?", "obrigada", "como cadastro um paciente novo aqui no sistema", "a".repeat(61) + " 15h"])(
    "não é resposta de agenda: %s",
    (fala) => expect(pareceRespostaDeAgenda(fala)).toBe(false),
  );

  // Code review de 17/12: frases curtas sem "?" que caíam no enxuto e perdiam a
  // ferramenta de "quem sumiu" ou a tabela de preços.
  it.each([
    "sim",
    "amanhã às 15h",
    "remarque a Ana para sexta às 10h",
    // ação de agenda que também cita pendência continua no enxuto
    "marque como pago o pagamento pendente da Ana",
    "cancele a consulta de amanhã",
  ])("fica no enxuto: %s", (fala) => expect(falaSoDeAgenda(fala)).toBe(true));

  it.each([
    "quem sumiu nos últimos 2 meses",
    "quanto custa o Voz pra 30 pacientes",
    "o plano Canto tem relatório",
    "o que falta preencher no prontuário",
  ])("sai do enxuto: %s", (fala) => expect(falaSoDeAgenda(fala)).toBe(false));

  /** Agente de verdade (createAgent) com modelo falso; cada resposta dele é uma volta. */
  async function rodarAgente(ferramentaPropoe: boolean) {
    let pending: LumaPendingAction | undefined;
    const remarcar = tool(async () => {
      if (!ferramentaPropoe) return "CONFLITO DE HORÁRIO: já existe uma consulta às 15:00. Não remarquei.";
      pending = { code: "cod123456", toolName: "remarcar_consulta", resumo: "Mover a consulta de Ana (#12) para 18/12/2026 15:00, 50 min." };
      return "AINDA NÃO EXECUTADO.";
    }, { name: "remarcar_consulta", description: "remarca", schema: z.object({ appointmentId: z.number() }) });
    const agente = createAgent({
      model: new FakeToolCallingModel({
        toolCalls: [[{ name: "remarcar_consulta", args: { appointmentId: 12 }, id: "1" }], []],
      }),
      tools: [remarcar],
      middleware: [pararNaProposta(() => pending)],
    });
    const result = await agente.invoke({ messages: [["user", "remarque a consulta da Ana para amanhã às 15h"]] });
    const chamadas = result.messages.filter(m => m.getType() === "ai").length;
    return { pending, chamadas, ultima: result.messages.at(-1) };
  }

  it("para logo depois da proposta: uma volta só ao modelo", async () => {
    const { pending, chamadas, ultima } = await rodarAgente(true);
    expect(pending).toBeDefined();
    expect(chamadas).toBe(1);
    expect(ultima?.getType()).toBe("tool");
    expect(textoDaProposta(pending!)).toContain("Confirmar");
  });

  it("se a ferramenta não propôs (conflito), o modelo responde", async () => {
    const { pending, chamadas, ultima } = await rodarAgente(false);
    expect(pending).toBeUndefined();
    expect(chamadas).toBe(2);
    expect(ultima?.getType()).toBe("ai");
  });
});
