/**
 * Vigia: o nome do paciente e os documentos não saem para o provedor de IA.
 *
 * O último bloco passa pelo agente de verdade (LangChain + cliente da OpenAI), com a
 * rede trocada: é ele que avisa se uma atualização da biblioteca mudar o caminho do
 * pedido e o Vigia deixar de ver o que sai.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { mascararParaIA, tiposDeDadoPessoal } from "./ai/data-loss-prevention";
import { runOpenSourceAgent } from "./ai/llm";
import { Vigia } from "./ai/vigia";
import { fraseDoVigia, resumirProtecoes } from "../shared/vigia";

const PACIENTES = [
  { firstName: "Ana", lastName: "Souza" },
  { firstName: "Caroline", lastName: "da Silva" },
  { firstName: "Rosa", lastName: "Dias" },
  { firstName: "Marco", lastName: "Antônio Lima" },
];

describe("documentos que a máscara antiga deixava passar", () => {
  it.each([
    ["CNPJ com pontuação", "nota no CNPJ 11.222.333/0001-81", "nota no CNPJ [CNPJ retirado]", "cnpj"],
    ["CNPJ só com números", "nota no 11222333000181", "nota no [CNPJ retirado]", "cnpj"],
    ["CNPJ alfanumérico", "é o 12.ABC.345/01DE-35", "é o [CNPJ retirado]", "cnpj"],
    ["cartão", "cartão 4111 1111 1111 1111", "cartão [cartão retirado]", "card"],
    ["chave Pix aleatória", "pix 123e4567-e89b-42d3-a456-426614174000", "pix [chave Pix retirada]", "pix"],
    ["CEP", "mora no CEP 50030-230", "mora no CEP [CEP retirado]", "cep"],
    ["chave da OpenAI", "a chave é sk-proj-abcdefghijklmnop1234", "a chave é [chave retirada]", "secret"],
  ])("%s", (_nome, texto, esperado, tipo) => {
    expect(mascararParaIA(texto)).toBe(esperado);
    expect(tiposDeDadoPessoal(texto)).toEqual([tipo]);
  });

  it("data, hora, valor e número da consulta continuam no texto", () => {
    const texto = "Remarque a consulta #1234 de 05/11/2026 às 14:30 para 2026-11-12, R$ 1.150,00, 50 min";
    expect(mascararParaIA(texto)).toBe(texto);
    expect(tiposDeDadoPessoal(texto)).toEqual([]);
  });
});

describe("nomes na conversa", () => {
  const conversa = (texto: string) => {
    const vigia = new Vigia(PACIENTES);
    return { vigia, saida: vigia.trocarNaConversa(texto) };
  };

  it("troca o nome por código e devolve na volta, como está no cadastro", () => {
    const { vigia, saida } = conversa("cancele a consulta da ana souza de sexta");
    expect(saida).toBe("cancele a consulta da [NOME_1] [NOME_2] de sexta");
    expect(vigia.devolver("Preparei o cancelamento de [NOME_1] [NOME_2].")).toBe("Preparei o cancelamento de Ana Souza.");
  });

  it("a mesma palavra tem sempre o mesmo código: só o primeiro nome casa com o nome inteiro da agenda", () => {
    const vigia = new Vigia(PACIENTES);
    expect(vigia.trocarNaConversa("quando é a Ana?")).toBe("quando é a [NOME_1]?");
    expect(vigia.trocarNomeCompleto('{"paciente":"Ana Souza","patientId":7}')).toBe('{"paciente":"[NOME_1] [NOME_2]","patientId":7}');
  });

  it("sem acento e em maiúsculas também sai", () => {
    expect(conversa("MARCO ANTONIO pagou").saida).toBe("[NOME_1] [NOME_2] pagou");
  });

  it("apelido que é o começo do nome vira o código do nome", () => {
    const vigia = new Vigia(PACIENTES);
    expect(vigia.trocarNaConversa("a Carol confirmou?")).toBe("a [NOME_1] confirmou?");
    expect(vigia.trocarNomeCompleto("Caroline da Silva")).toBe("[NOME_1] da [NOME_2]");
  });

  describe("apelidos comuns", () => {
    const vigia = (...nomes: string[]) => new Vigia(nomes.map((firstName) => ({ firstName, lastName: "" })));

    it.each([
      ["a gabi faltou", "Gabriela", "a [NOME_1] faltou"],
      ["a Bia confirmou?", "Beatriz", "a [NOME_1] confirmou?"],
      ["a duda vem hoje?", "Maria Eduarda", "a [NOME_1] vem hoje?"],
      ["a Bela pagou?", "Isabela", "a [NOME_1] pagou?"],
      ["o beto remarcou", "Roberto", "o [NOME_1] remarcou"],
      ["o Zé pediu à tarde", "José", "o [NOME_1] pediu à tarde"],
      ["a Ju e a rafa", "Juliana", "a [NOME_1] e a rafa"],
      ["a carol pediu recibo", "Caroline", "a [NOME_1] pediu recibo"],
      ["a babi faltou", "Bárbara", "a [NOME_1] faltou"],
      ["a pri e a Gi", "Priscila", "a [NOME_1] e a Gi"],
      ["a vivi confirmou?", "Viviane", "a [NOME_1] confirmou?"],
    ])("%s (%s)", (texto, nome, esperado) => {
      const v = vigia(nome);
      const saida = v.trocarNaConversa(texto);
      expect(saida).toBe(esperado);
      expect(nome.split(" ")).toContain(v.devolver("[NOME_1]"));
    });

    it("sem paciente com esse nome, ou como palavra comum, fica no texto", () => {
      expect(vigia("Marcos").trocarNaConversa("a gabi e a Bia")).toBe("a gabi e a Bia");
      expect(vigia("Isabela").trocarNaConversa("uma bela notícia")).toBe("uma bela notícia");
    });

    it("serve para duas pacientes: não sai, e o código é de nenhuma das duas", () => {
      const v = vigia("Gabriela", "Gabrielle");
      expect(v.trocarNaConversa("Gabriela e Gabrielle; a Gabi vem?")).toBe("[NOME_1] e [NOME_2]; a [NOME_3] vem?");
      expect(v.devolver("Qual [NOME_3]?")).toBe("Qual Gabi?");
    });
  });

  it("palavra comum que também é nome só conta quando é nome", () => {
    expect(conversa("tenho 3 dias livres em março").saida).toBe("tenho 3 dias livres em março");
    expect(conversa("Março está cheio").saida).toBe("Março está cheio");
    const comMarco = conversa("o Marco vem?");
    expect(comMarco.saida).toBe("o [NOME_1] vem?");
    expect(comMarco.vigia.trocarNaFerramenta("Março: 2 consultas")).toBe("Março: 2 consultas");
    expect(conversa("a rosa faltou").saida).toBe("a [NOME_1] faltou");
    expect(conversa("remarque a Rosa").saida).toBe("remarque a [NOME_1]");
    // Logo depois do primeiro nome, o sobrenome conta mesmo em minúscula.
    expect(conversa("remarque a Rosa dias para sexta").saida).toBe("remarque a [NOME_1] [NOME_2] para sexta");
  });

  it("no prompt do sistema e nas ferramentas só o nome completo sai: 'dias' e 'rosa' são texto nosso", () => {
    const vigia = new Vigia(PACIENTES);
    expect(vigia.trocarNomeCompleto("sem consulta há 30 dias. Paciente: Rosa Dias.")).toBe("sem consulta há 30 dias. Paciente: [NOME_1] [NOME_2].");
  });

  it("a observação da consulta volta pela ferramenta com o primeiro nome sozinho: sai também", () => {
    const vigia = new Vigia(PACIENTES);
    vigia.trocarNaConversa("agende a Rosa Dias amanhã, com a observação: Rosa pediu à tarde");
    expect(vigia.trocarNaFerramenta('Agendar com Rosa Dias, há 30 dias sem vir. Observação: "Rosa pediu à tarde".')).toBe(
      'Agendar com [NOME_1] [NOME_2], há 30 dias sem vir. Observação: "[NOME_1] pediu à tarde".',
    );
  });

  describe("palavra que não é nome fica no texto", () => {
    const vigia = () =>
      new Vigia([
        { firstName: "Ana", lastName: "Passos" },
        { firstName: "Geraldo", lastName: "Leite" },
        { firstName: "Abraão", lastName: "Pessoa" },
        { firstName: "Rafaela", lastName: "Torres" },
        { firstName: "Luma", lastName: "Costa" },
        { firstName: "Samuel", lastName: "Reis" },
      ]);

    it.each([
      "quais os passos para cadastrar um paciente?",
      "quanto cada pessoa pagou?",
      "Gera o relatório da semana",
      "Abra a agenda de amanhã",
      "Luma, o que tenho hoje?",
      "em crise, ligue 192 (SAMU)",
      "oi Luma, bom dia",
    ])("%s", (texto) => {
      expect(vigia().trocarNaConversa(texto)).toBe(texto);
    });

    it.each([
      ["o Passos confirmou?", "o [NOME_1] confirmou?"],
      ["geraldo leite faltou", "[NOME_1] [NOME_2] faltou"],
      ["Rafa faltou hoje", "[NOME_1] faltou hoje"],
      ["a torres remarcou", "a [NOME_1] remarcou"],
      ["Luma, remarque a Luma para sexta", "Luma, remarque a [NOME_1] para sexta"],
      ["Luma Ana faltou?", "Luma [NOME_1] faltou?"],
      ["Luma Costa confirmou?", "[NOME_1] [NOME_2] confirmou?"],
    ])("mas o nome sai: %s", (texto, esperado) => {
      expect(vigia().trocarNaConversa(texto)).toBe(esperado);
    });
  });

  it("Taís e Vitória saem também sem acento e em minúscula", () => {
    const vigia = new Vigia([{ firstName: "Taís", lastName: "Moura" }, { firstName: "Vitória", lastName: "Nascimento" }]);
    expect(vigia.trocarNaConversa("a Tais faltou, a taís não; cancela a da Vitoria e a da vitoria Nascimento")).toBe(
      "a [NOME_1] faltou, a [NOME_1] não; cancela a da [NOME_2] e a da [NOME_2] [NOME_3]",
    );
  });

  it("cadastro em minúsculas: a observação que a ferramenta repete também sai", () => {
    const vigia = new Vigia([{ firstName: "ana", lastName: "dias" }]);
    expect(vigia.trocarNaConversa("agende a Ana dias, obs: pediu à tarde")).toBe("agende a [NOME_1] [NOME_2], obs: pediu à tarde");
    const observacao = vigia.devolver("[NOME_1] pediu à tarde");
    expect(vigia.trocarNaFerramenta(`Há 30 dias sem vir. Observação: "${observacao}"`)).toBe('Há 30 dias sem vir. Observação: "[NOME_1] pediu à tarde"');
  });

  it("cadastro em maiúsculas (planilha importada) e nome sem acento", () => {
    const vigia = new Vigia([{ firstName: "INÊS", lastName: "ROCHA" }]);
    const saida = vigia.trocarNaConversa("a Ines Rocha confirmou? e a inês?");
    expect(saida).toBe("a [NOME_1] [NOME_2] confirmou? e a [NOME_1]?");
    expect(vigia.devolver("[NOME_1] [NOME_2] confirmou.")).toBe("INÊS ROCHA confirmou.");
  });

  it("duas pacientes com o mesmo primeiro nome: a Luma vê que são duas", () => {
    const vigia = new Vigia([...PACIENTES, { firstName: "Ana", lastName: "Lima" }]);
    expect(vigia.trocarNaConversa("remarque a Ana")).toBe("remarque a [NOME_1]");
    expect(vigia.trocarNaFerramenta("Ana Souza; Ana Lima")).toBe("[NOME_1] [NOME_2]; [NOME_1] [NOME_3]");
  });

  it.each([
    ["**[NOME 1 [NOME 2]]**", "**Ana Souza**"],
    ["[NOME_1 NOME_2]", "Ana Souza"],
    ["[NOME\u202f1] e [Nome-2]", "Ana e Souza"],
    ["NOME 1 vem às 14h", "Ana vem às 14h"],
    ["[ NOME_2 ] às 14h", "Souza às 14h"],
    ["o nome 1 da lista", "o nome 1 da lista"],
    ["NOME 2026", "NOME 2026"],
  ])("código embaralhado pelo modelo: %s", (resposta, esperado) => {
    const vigia = new Vigia(PACIENTES);
    vigia.trocarNaConversa("a Ana Souza vem?");
    expect(vigia.devolver(resposta)).toBe(esperado);
  });

  it("aceita o código como o modelo costuma devolver", () => {
    const { vigia } = conversa("a Ana");
    for (const jeito of ["[NOME_1]", "NOME_1", "\\[NOME\\_1\\]", "[nome_1]"]) expect(vigia.devolver(`Oi, ${jeito}!`)).toBe("Oi, Ana!");
    expect(vigia.devolver("e [NOME_99]?"), "código inventado não aparece para ela").toBe("e paciente?");
  });

  it("sem paciente cadastrado, nada muda", () => {
    expect(new Vigia([]).trocarNaConversa("quem eu atendo hoje?")).toBe("quem eu atendo hoje?");
  });
});

describe("nome em outra forma e nome de fora do cadastro", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("outra grafia do nome do cadastro sai também, e volta como está no cadastro", () => {
    const vigia = new Vigia([
      { firstName: "Luiza", lastName: "Prado" },
      { firstName: "Matheus", lastName: "Lima" },
      { firstName: "Thaís", lastName: "Moura" },
    ]);
    expect(vigia.trocarNaConversa("a Luisa vem? e o Mateus? a Tais?")).toBe("a [NOME_1] vem? e o [NOME_2]? a [NOME_3]?");
    expect(vigia.devolver("[NOME_1], [NOME_2] e [NOME_3]")).toBe("Luiza, Matheus e Thaís");
  });

  it("diminutivo e plural do nome do cadastro", () => {
    const vigia = new Vigia([...PACIENTES, { firstName: "João", lastName: "Prado" }]);
    expect(vigia.trocarNaConversa("o Joãozinho e a Rosinha vêm")).toBe("o [NOME_1] e a [NOME_2] vêm");
    expect(vigia.trocarNaConversa("as duas Anas faltaram")).toBe("as duas [NOME_3] faltaram");
    expect(vigia.devolver("[NOME_3]")).toBe("Anas");
    expect(new Vigia([{ firstName: "Luiz", lastName: "Reis" }]).trocarNaConversa("o Luizinho veio")).toBe("o [NOME_1] veio");
  });

  it("o plural ganha código próprio e volta como ela escreveu, não como outra pessoa", () => {
    const vigia = new Vigia([{ firstName: "Luca", lastName: "Reis" }]);
    expect(vigia.trocarNaConversa("o Lucas ligou e o Luca não")).toBe("o [NOME_1] ligou e o [NOME_2] não");
    expect(vigia.devolver("[NOME_1] e [NOME_2]")).toBe("Lucas e Luca");
  });

  it.each([
    [{ firstName: "Ella", lastName: "Reis" }, "Ela faltou ontem. Ela quer remarcar"],
    [{ firstName: "João", lastName: "Filho" }, "Filhos moram com ela"],
    [{ firstName: "Pedro", lastName: "Neto" }, "Netos vêm junto"],
    [{ firstName: "Lia", lastName: "Costa" }, "Costas doendo"],
  ])("pronome e palavra comum não viram outra grafia do paciente %o", (paciente, texto) => {
    expect(new Vigia([paciente]).trocarNaConversa(texto)).toBe(texto);
  });

  it("palavra comum seguida do resto do nome é nome, também em minúsculas", () => {
    const vigia = new Vigia(PACIENTES);
    expect(vigia.trocarNaConversa("remarque o marco antonio para sexta")).toBe("remarque o [NOME_1] [NOME_2] para sexta");
    expect(vigia.trocarNaConversa("marco a consulta de sexta")).toBe("marco a consulta de sexta");
  });

  it("a linha de baixo não continua o parentesco nem o nome", () => {
    const vigia = new Vigia(PACIENTES);
    expect(vigia.trocarNaConversa("ligar para a mãe\nRemarcar a Ana\nCobrar o Pix. Remarcar também o resto")).toBe(
      "ligar para a mãe\nRemarcar a [NOME_1]\nCobrar o Pix. Remarcar também o resto",
    );
    expect(vigia.trocarNaConversa("Mãe: Cláudia\nTelefone: anotado")).toBe("Mãe: [NOME_2]\nTelefone: anotado");
  });

  it("sobrenome comum ligado ao nome por hífen ou sublinhado também sai", () => {
    const vigia = new Vigia([{ firstName: "Ana", lastName: "Dias" }]);
    expect(vigia.trocarNaConversa("o laudo-ana-dias.pdf e ana_dias")).toBe("o laudo-[NOME_1]-[NOME_2].pdf e [NOME_1]_[NOME_2]");
    expect(vigia.trocarNaConversa("Ana - dias depois")).toBe("[NOME_1] - dias depois");
  });

  it("o pai Marco sai; o mês, com cedilha, fica", () => {
    expect(new Vigia([{ firstName: "Ana", lastName: "Souza" }]).trocarNaConversa("o pai, Marco, ligou em março")).toBe(
      "o pai, [NOME_1], ligou em março",
    );
  });

  it.each([
    ["a mãe da Ana, Cláudia, ligou", "a mãe da [NOME_1], [NOME_2], ligou"],
    ["os irmãos João e Pedro vêm juntos", "os irmãos [NOME_1] e [NOME_2] vêm juntos"],
    ["o ex-marido dela se chama Ricardo Prado", "o ex-marido dela se chama [NOME_1] [NOME_2]"],
    ["marido: Ricardo", "marido: [NOME_1]"],
    ["a mãe (Cláudia) vem", "a mãe ([NOME_1]) vem"],
    ["dona Lúcia, a sogra, pagou", "dona [NOME_1], a sogra, pagou"],
    ["MÃE CLÁUDIA LIGOU", "MÃE [NOME_1] LIGOU"],
    ["a mãe dele, Dona Cida, ligou", "a mãe dele, Dona [NOME_1], ligou"],
    ["a Cláudia, mãe da Ana, ligou", "a [NOME_1], mãe da [NOME_2], ligou"],
    ["Cláudia (mãe) ligou", "[NOME_1] (mãe) ligou"],
    ["a mãe dela é a Cláudia", "a mãe dela é a [NOME_1]"],
    ["a mãe, Dra. Cláudia, ligou", "a mãe, Dra. [NOME_1], ligou"],
    ["a mãe da Ana Clara Souza, Cláudia", "a mãe da [NOME_1] [NOME_2] [NOME_3], [NOME_4]"],
    ["a mãe, Cláudia de Medeiros, ligou", "a mãe, [NOME_1] de [NOME_2], ligou"],
    ["a mãe, Maria Cláudia Medeiros", "a mãe, [NOME_1] [NOME_2] [NOME_3]"],
    ["os irmãos João, Pedro e Lucas vêm", "os irmãos [NOME_1], [NOME_2] e [NOME_3] vêm"],
    ["pai: Ricardo e Consulta às 10h. Remarcar a Consulta", "pai: [NOME_1] e Consulta às 10h. Remarcar a Consulta"],
  ])("nome de parente que não é paciente: %s", (texto, esperado) => {
    expect(new Vigia(PACIENTES).trocarNaConversa(texto)).toBe(esperado);
  });

  it("o parente sai nas outras mensagens e na ferramenta, e volta como ela escreveu", () => {
    const vigia = new Vigia(PACIENTES);
    vigia.trocarNaConversa("a mãe dela, Cláudia, ligou");
    expect(vigia.trocarNaConversa("a Cláudia vem junto")).toBe("a [NOME_1] vem junto");
    expect(vigia.trocarNaFerramenta('{"notes":"Cláudia vem junto"}')).toBe('{"notes":"[NOME_1] vem junto"}');
    expect(vigia.devolver("Anotei que [NOME_1] vem junto.")).toBe("Anotei que Cláudia vem junto.");
  });

  it("o parente citado depois no histórico sai também na mensagem anterior", async () => {
    let enviado = "";
    vi.stubGlobal("fetch", vi.fn(async (_url: unknown, init?: RequestInit) => {
      enviado = String(init?.body);
      return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: "Certo, [NOME_1] vem." } }] }), { status: 200 });
    }));
    const resposta = await new Vigia(PACIENTES).fetch("https://ia.exemplo/v1/chat/completions", {
      method: "POST",
      body: JSON.stringify({ messages: [
        { role: "system", content: "Você é a Luma." },
        { role: "user", content: "a Cláudia vem junto?" },
        { role: "assistant", content: "Quem é a Cláudia?" },
        { role: "user", content: "a mãe dela, Cláudia" },
      ] }),
    });
    expect(enviado).not.toContain("Cláudia");
    expect((await resposta.json()).choices[0].message.content).toBe("Certo, Cláudia vem.");
  });

  it("nome depois de quebra de linha ou com acento escapado, dentro de JSON, não passa", async () => {
    let enviado = "";
    vi.stubGlobal("fetch", vi.fn(async (_url: unknown, init?: RequestInit) => {
      enviado = String(init?.body);
      return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: "Pronto." } }] }), { status: 200 });
    }));
    await new Vigia([{ firstName: "João", lastName: "Souza" }]).fetch("https://ia.exemplo/v1/chat/completions", {
      method: "POST",
      body: JSON.stringify({ messages: [
        { role: "user", content: "remarque a de amanhã" },
        { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "propor_remarcacao", arguments: JSON.stringify({ notes: "Remarcar.\nJoão pediu" }) } }] },
        { role: "tool", tool_call_id: "c1", content: JSON.stringify({ obs: "Remarcar.\tJoão Souza pediu" }) },
        { role: "tool", tool_call_id: "c2", content: '{"obs":"Jo\\u00e3o Souza"}' },
      ] }),
    });
    expect(enviado).not.toMatch(/Jo(ão|\\+u00e3o)|Souza/);
    const [, chamada, leitura] = JSON.parse(enviado).messages;
    expect(JSON.parse(chamada.tool_calls[0].function.arguments)).toEqual({ notes: "Remarcar.\n[NOME_1] pediu" });
    expect(JSON.parse(leitura.content)).toEqual({ obs: "Remarcar.\t[NOME_1] [NOME_2] pediu" });
  });

  it.each([
    "Falei com a mãe. Depois ela ligou",
    "mãe, Luma, marque a consulta",
    "no Dia das Mães ela não vem",
    "rezou o Pai Nosso",
    "é filho único e a mãe solo trabalha",
    "o filho quer Terapia Breve",
    "a irmã mora em Santa Maria",
    "falei com a mãe, Hoje ela vem",
    "a filha TDAH e o filho TEA. O que é TDAH?",
    "Certo, a mãe confirmou",
    "Remarcar, pai pediu",
    "a consulta, mãe e filha juntas",
    "Consulta (pai) às 14h",
    "mandei o Contrato, mãe assina amanhã",
  ])("parentesco sem nome de pessoa fica igual: %s", (texto) => {
    expect(new Vigia(PACIENTES).trocarNaConversa(texto)).toBe(texto);
  });

  it("começo de frase que também é começo de nome fica igual", () => {
    const vigia = new Vigia([
      { firstName: "Altair", lastName: "Souza" },
      { firstName: "Vivaldo", lastName: "Lima" },
      { firstName: "Quintino", lastName: "Reis" },
    ]);
    expect(vigia.trocarNaConversa("Alta da paciente na sexta")).toBe("Alta da paciente na sexta");
    expect(vigia.trocarNaConversa("Viva, ela veio")).toBe("Viva, ela veio");
    expect(vigia.trocarNaConversa("Quinta tem consulta")).toBe("Quinta tem consulta");
  });
});

/** Auditoria de 02/01/2027: o que ainda escapava, um teste por item. */
describe("auditoria: texto nosso, ferramentas e JSON", () => {
  afterEach(() => vi.unstubAllGlobals());

  /** Manda um pedido pelo Vigia e devolve o corpo que saiu e a mensagem que voltou. */
  async function passar(vigia: Vigia, messages: unknown[], volta: Record<string, unknown> = { content: "Pronto." }) {
    let enviado = "";
    vi.stubGlobal("fetch", async (_url: unknown, init?: RequestInit) => {
      enviado = String(init?.body);
      return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", ...volta } }] }), { status: 200 });
    });
    const resposta = await vigia.fetch("https://ia.exemplo/v1/chat/completions", { method: "POST", body: JSON.stringify({ messages }) });
    return { enviado, messages: JSON.parse(enviado).messages, mensagem: (await resposta.json()).choices[0].message };
  }

  it("nome como chave do JSON também sai", async () => {
    const { enviado, messages } = await passar(new Vigia(PACIENTES), [
      { role: "tool", tool_call_id: "c1", content: JSON.stringify({ "Ana Souza": { consultas: 2 }, total: 1 }) },
    ]);
    expect(enviado).not.toMatch(/Ana|Souza/);
    expect(JSON.parse(messages[0].content)).toEqual({ "[NOME_1] [NOME_2]": { consultas: 2 }, total: 1 });
  });

  it("nome em JSON guardado dentro de outro JSON também sai", async () => {
    const dentro = JSON.stringify({ obs: "Retorno\nAna Souza", paciente: "Ana Souza" });
    const { enviado, messages } = await passar(new Vigia(PACIENTES), [
      { role: "tool", tool_call_id: "c1", content: JSON.stringify({ dados: dentro.replace("Ana Souza", "\\u0041na Souza") }) },
    ]);
    expect(enviado).not.toMatch(/Ana|u0041na|Souza/);
    expect(JSON.parse(JSON.parse(messages[0].content).dados)).toEqual({ obs: "Retorno\n[NOME_1] [NOME_2]", paciente: "[NOME_1] [NOME_2]" });
  });

  it("texto de ferramenta que só parece JSON não é reescrito", async () => {
    const { messages } = await passar(new Vigia(PACIENTES), [
      { role: "tool", tool_call_id: "c1", content: "1.0" },
      { role: "tool", tool_call_id: "c2", content: JSON.stringify({ versao: "1.0", codigo: "00123" }) },
    ]);
    expect(messages[0].content).toBe("1.0");
    expect(JSON.parse(messages[1].content)).toEqual({ versao: "1.0", codigo: "00123" });
  });

  it("nome completo no texto nosso sai em maiúsculas, sem acento e sem a partícula", () => {
    const vigia = new Vigia(PACIENTES);
    expect(vigia.trocarNomeCompleto("Paciente: ANA SOUZA. Outro: marco antonio lima. E Caroline Silva.")).toBe(
      "Paciente: [NOME_1] [NOME_2]. Outro: [NOME_3] [NOME_4] [NOME_5]. E [NOME_6] [NOME_7].",
    );
    expect(vigia.trocarNomeCompleto("Sobre a Ana\nSouza é outra linha")).toBe("Sobre a Ana\nSouza é outra linha");
  });

  it("nome de uma palavra só não troca a mesma palavra do nosso texto", () => {
    const vigia = new Vigia([{ firstName: "Luma", lastName: "" }, { firstName: "Marco", lastName: "" }]);
    expect(vigia.trocarNomeCompleto("Você é a Luma. Hoje é 2 de março; eu marco. Paciente: Marco")).toBe(
      "Você é a Luma. Hoje é 2 de março; eu marco. Paciente: [NOME_1]",
    );
    expect(new Vigia([{ firstName: "Paciente", lastName: "1" }]).trocarNomeCompleto("Paciente sem consulta")).toBe("Paciente sem consulta");
  });

  it("primeiro nome, apelido ou outra grafia na ferramenta saem mesmo sem terem aparecido antes", () => {
    expect(new Vigia(PACIENTES).trocarNaFerramenta("Paciente: Ana")).toBe("Paciente: [NOME_1]");
    expect(new Vigia(PACIENTES).trocarNaFerramenta("PACIENTE ANA, há 30 dias sem vir")).toBe("PACIENTE [NOME_1], há 30 dias sem vir");
    expect(new Vigia(PACIENTES).trocarNaFerramenta("Carol e Rosinha confirmaram")).toBe("[NOME_1] e [NOME_2] confirmaram");
  });

  it("código inventado pelo modelo não chega à tela quando nenhum nome foi trocado", async () => {
    const vigia = new Vigia(PACIENTES);
    const { mensagem } = await passar(vigia, [{ role: "user", content: "quem eu atendo hoje?" }], { content: "Você atende [NOME_1] às 14h." });
    expect(vigia.trocouNomes).toBe(false);
    expect(mensagem.content).toBe("Você atende paciente às 14h.");
  });

  it("resposta em partes também volta com o nome", async () => {
    const { mensagem } = await passar(new Vigia(PACIENTES), [{ role: "user", content: "a Ana vem?" }], {
      content: [{ type: "text", text: "[NOME_1] vem às 14h." }],
    });
    expect(mensagem.content).toEqual([{ type: "text", text: "Ana vem às 14h." }]);
  });

  it("documento, contato e chave saem também do prompt, da ferramenta e dos argumentos", async () => {
    const { enviado, messages } = await passar(new Vigia(PACIENTES), [
      { role: "system", content: "Modelo dela: CPF 529.982.247-25" },
      { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "agendar_consulta", arguments: JSON.stringify({ notes: "ligar no (81) 98765-4321" }) } }] },
      { role: "tool", tool_call_id: "c1", content: JSON.stringify({ obs: "recibo para ana.souza@exemplo.com", patientId: 7 }) },
    ]);
    expect(enviado).not.toMatch(/529\.982|98765|exemplo\.com/);
    expect(messages[0].content).toBe("Modelo dela: CPF [CPF retirado]");
    expect(JSON.parse(messages[1].tool_calls[0].function.arguments)).toEqual({ notes: "ligar no [telefone retirado]" });
    expect(JSON.parse(messages[2].content)).toEqual({ obs: "recibo para [e-mail retirado]", patientId: 7 });
  });
});

describe("auditoria: parentes e grafias parecidas", () => {
  it("grafia que serve para duas pacientes não volta como uma delas", () => {
    const luizas = () => new Vigia([{ firstName: "Luiza", lastName: "Prado" }, { firstName: "Luisa", lastName: "Reis" }]);
    for (const texto of ["a Luizinha ligou", "a Luisinha ligou", "a Luiz ligou"]) {
      const vigia = luizas();
      expect(vigia.trocarNaConversa(texto)).toBe("a [NOME_1] ligou");
      expect(vigia.devolver("a [NOME_1] ligou")).toBe(texto);
    }
    const exata = luizas();
    exata.trocarNaConversa("a Luisa e a Luiza");
    expect(exata.devolver("[NOME_1] e [NOME_2]"), "escrita igual ao cadastro é a própria").toBe("Luisa e Luiza");

    const anas = new Vigia([{ firstName: "Ana", lastName: "Prado" }, { firstName: "Anna", lastName: "Reis" }]);
    anas.trocarNaConversa("a aninha ligou");
    expect(anas.devolver("[NOME_1]")).toBe("aninha");
  });

  it.each([
    ["MÃE CLÁUDIA MEDEIROS LIGOU", "MÃE [NOME_1] [NOME_2] LIGOU"],
    ["A MÃE, CLÁUDIA DE MEDEIROS, QUER REMARCAR", "A MÃE, [NOME_1] DE [NOME_2], QUER REMARCAR"],
    ["PAI RICARDO PRADO VEM COM ELA", "PAI [NOME_1] [NOME_2] VEM COM ELA"],
    ["a Cláudia Regina Medeiros, mãe da Ana, ligou", "a [NOME_1] [NOME_2] [NOME_3], mãe da [NOME_4], ligou"],
    ["a consulta da Cláudia Regina de Medeiros, mãe da Ana", "a consulta da [NOME_1] [NOME_2] de [NOME_3], mãe da [NOME_4]"],
    ["Cláudia Medeiros (mãe) ligou", "[NOME_1] [NOME_2] (mãe) ligou"],
    ["a mãe, Senhora Cláudia, ligou", "a mãe, Senhora [NOME_1], ligou"],
    ["o pai, Sr. Ricardo, ligou", "o pai, Sr. [NOME_1], ligou"],
    ["a mãe, Cláudia Ligou Ontem", "a mãe, [NOME_1] Ligou Ontem"],
  ])("%s", (texto, esperado) => {
    expect(new Vigia(PACIENTES).trocarNaConversa(texto)).toBe(esperado);
  });
});

describe("o que sai pela rede, com o agente de verdade", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  /** Banco de mentira: consulta com `scheduledAt` é a agenda; sem, a lista de pacientes. */
  const banco = () => ({
    select: (campos: Record<string, unknown> = {}) => {
      const linhas =
        "scheduledAt" in campos
          ? [{ id: 31, scheduledAt: new Date(Date.now() + 3_600_000), duration: 50, status: "scheduled", confirmedAt: null, price: 15000, paid: false, patientId: 7, firstName: "Ana", lastName: "Souza" }]
          : PACIENTES;
      const passo: Record<string, unknown> = { then: (ok: (v: unknown) => unknown, erro: (e: unknown) => unknown) => Promise.resolve(linhas).then(ok, erro) };
      for (const m of ["from", "innerJoin", "where", "orderBy", "limit"]) passo[m] = () => passo;
      return passo;
    },
  });

  function provedor(respostas: Array<Record<string, unknown>>) {
    const pedidos: string[] = [];
    vi.stubEnv("LLM_BASE_URL", "http://provedor.test/v1");
    vi.stubEnv("LLM_API_KEY", "teste");
    vi.stubEnv("LLM_MODEL", "modelo");
    vi.stubGlobal("fetch", async (_url: unknown, init?: RequestInit) => {
      pedidos.push(String(init?.body));
      const message = respostas[Math.min(pedidos.length, respostas.length) - 1];
      return new Response(
        JSON.stringify({ id: `resposta-${pedidos.length}`, object: "chat.completion", created: 1, model: "modelo", choices: [{ index: 0, message, finish_reason: message.tool_calls ? "tool_calls" : "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    return pedidos;
  }

  const psicologa = { userId: 7, role: "therapist" as const, therapistId: 11 };

  it("pergunta, histórico e agenda vão sem nome; a resposta volta com ele", async () => {
    const pedidos = provedor([
      { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "get_minha_agenda", arguments: "{}" } }] },
      { role: "assistant", content: "Você atende [NOME_2] [NOME_3] daqui a uma hora." },
    ]);
    const resposta = await runOpenSourceAgent(
      [
        { role: "user", content: "a Caroline veio ontem?" },
        { role: "assistant", content: "Não achei a Caroline na agenda de ontem." },
        { role: "user", content: "e a ana souza, que horas eu atendo hoje?" },
      ],
      psicologa,
      banco() as never,
    );
    expect(pedidos).toHaveLength(2);
    for (const pedido of pedidos) expect(pedido).not.toMatch(/\bana\b|souza|caroline/i);
    expect(pedidos[1], "a agenda foi, com o código no lugar do nome").toContain("get_minha_agenda");
    expect(pedidos[1]).toContain("R$");
    // Os códigos seguem a ordem em que os nomes aparecem no pedido: Caroline, Ana, Souza.
    expect(resposta.content).toBe("Você atende Ana Souza daqui a uma hora.");
    expect(resposta.protegidos).toEqual(["name"]);
  });

  it("sem nome na conversa, o pedido vai sem o aviso sobre códigos", async () => {
    const pedidos = provedor([{ role: "assistant", content: "Pelo menu Agenda." }]);
    const resposta = await runOpenSourceAgent([{ role: "user", content: "onde vejo a agenda?" }], psicologa, banco() as never);
    expect(pedidos[0]).not.toContain("NOME_");
    expect(resposta.protegidos).toEqual([]);
  });

  it.each([
    ["admin sem perfil de psicóloga", { userId: 1, role: "admin" as const }],
    ["psicóloga sem cadastro ligado", { userId: 7, role: "therapist" as const, therapistId: null }],
  ])("%s: sem a lista de pacientes, a pergunta não sai", async (_caso, acesso) => {
    const pedidos = provedor([{ role: "assistant", content: "Não devia responder." }]);
    const resposta = await runOpenSourceAgent([{ role: "user", content: "como cobro a Ana Souza?" }], acesso, banco() as never);
    expect(pedidos).toEqual([]);
    expect(resposta.content).toMatch(/cadastro de psicóloga/);
    expect(resposta.protegidos).toBeUndefined();
  });

  it("nome de exemplo no modelo de prontuário dela também sai", async () => {
    const pedidos = provedor([{ role: "assistant", content: "Segue o modelo em branco." }]);
    const comModelo = banco();
    const select = comModelo.select;
    comModelo.select = (campos = {}) =>
      "modelo" in campos
        ? ({ from: () => ({ where: () => ({ limit: async () => [{ modelo: "EVOLUÇÃO\nPaciente: Ana\nMãe: Cláudia\nResponsável: Nome completo", templates: [] }] }) }) } as never)
        : select(campos);
    await runOpenSourceAgent([{ role: "user", content: "monte um modelo de prontuário em branco" }], psicologa, comModelo as never);
    expect(pedidos[0], "o modelo foi no pedido").toContain("EVOLUÇÃO");
    expect(pedidos[0]).toContain("Responsável: Nome completo");
    expect(pedidos[0]).not.toMatch(/Paciente: Ana|Cláudia/);
  });

  it("se o pedido mudar de formato, a Luma para em vez de deixar o nome passar", async () => {
    const enviar = vi.fn();
    vi.stubGlobal("fetch", enviar);
    await expect(new Vigia(PACIENTES).fetch("http://provedor.test", { method: "POST", body: new Uint8Array([1]) })).rejects.toThrow(/Vigia/);
    expect(enviar).not.toHaveBeenCalled();
  });
});

describe("o que a psicóloga vê", () => {
  it("frase embaixo da resposta", () => {
    expect(fraseDoVigia(["name"])).toBe("O Vigia não enviou para a IA: nomes de pacientes.");
    expect(fraseDoVigia(["name", "cpf", "phone"])).toBe("O Vigia não enviou para a IA: nomes de pacientes, CPF e telefone.");
    expect(fraseDoVigia([])).toBeNull();
  });

  it("resumo conta perguntas por tipo e ignora registro antigo ou estranho", () => {
    expect(
      resumirProtecoes([{ protegidos: "name,cpf" }, { protegidos: "name" }, { protegidos: "" }, { model: "antigo" }, null, { protegidos: "outra-coisa" }]),
    ).toEqual({ perguntas: 4, porTipo: [{ tipo: "name", perguntas: 2 }, { tipo: "cpf", perguntas: 1 }] });
  });
});
