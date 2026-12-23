/**
 * Vigia: troca o nome dos pacientes por código antes de o pedido sair para o
 * provedor de IA (fora do Brasil) e põe o nome de volta na resposta.
 *
 * Quem está em terapia é dado sensível por si só, mesmo sem nada do prontuário. O
 * código é por PALAVRA do nome ("Ana Souza" = "[NOME_1] [NOME_2]"), então "a Ana"
 * na pergunta casa com "Ana Souza" na agenda sem o modelo saber quem é. As
 * ferramentas acham consulta e paciente pelo número, não pelo nome.
 *
 * Fica no `fetch` do cliente de IA, o único ponto por onde tudo passa: prompt,
 * histórico, resultado das ferramentas e a chamada forçada de agenda.
 *
 * Limite conhecido: só reconhece os pacientes cadastrados DELA. Um nome de fora do
 * cadastro, ou um apelido que não está em APELIDOS nem é o começo do nome, passa.
 */
import { eq } from "drizzle-orm";
import { patients } from "../../drizzle/schema";
import type { getDb } from "../db";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

export type NomeDePaciente = { firstName: string; lastName: string };

export async function nomesDosPacientes(db: Db, therapistId: number | null | undefined): Promise<NomeDePaciente[]> {
  if (therapistId == null) return [];
  return db
    .select({ firstName: patients.firstName, lastName: patients.lastName })
    .from(patients)
    .where(eq(patients.therapistId, therapistId));
}

// `new RegExp`: o TypeScript do projeto recusa a flag "u" na forma literal.
const PALAVRA = new RegExp("[\\p{L}\\p{M}]+", "gu");
const ACENTO = new RegExp("\\p{M}", "gu");
const INICIAL_MAIUSCULA = new RegExp("^\\p{Lu}", "u");
const PARTICULAS = new Set(["da", "de", "do", "das", "dos", "e", "di", "del", "van", "von"]);

/**
 * Palavras que uma conversa de agenda usa e que também são nome ("passos", "dias") ou
 * o começo de um ("Gera" de Geraldo, SAMU de Samuel). Na conversa, só contam como nome
 * com inicial maiúscula ou logo depois de outra palavra de nome, e nunca como apelido.
 * Sem acento. Lista curta de propósito: palavra trocada a mais só atrapalha a frase (se
 * a Luma a repetir, sai o nome do cadastro); nome que passa já chegou à IA. Por isso
 * "clara", "rosa" e "vitoria" não estão aqui.
 */
const PALAVRAS_COMUNS = new Set(
  (
    "abra abril adia bela belo bom branco campo campos caro casa chaves dia dias domingos dores esta estar este feliz " +
    "filho fonte fontes forte fortes gera grande guia hora junior libera maio mais marca marcar marco marque " +
    "nascimento natal neto novo para parente passos pena pequeno pessoa primo quadros real sala salva samu segundo " +
    "sera sobrinho terceiro vale veio velho"
  ).split(" "),
);

/**
 * Apelido → os primeiros nomes a que ele serve, tudo sem acento. Contam também em
 * minúscula ("a gabi faltou"); os de duas letras, só com maiúscula ("a Ju").
 */
const APELIDOS = new Map<string, RegExp>(
  Object.entries({
    adri: /^adri/, ale: /^ale(?:x|ss)/, aninha: /^ana$/, babi: /^barbara$/, bea: /^beatri/, bel: /^isab/,
    bela: /^isab/, beto: /berto$/, bia: /^(?:beatri|bia)/, biel: /^gabriel$/, bru: /^brun/, cadu: /^carlos$/,
    cami: /^cami/, carlinhos: /^carlos$/, carol: /^carol/, chico: /^francisco$/, cris: /^ch?ris/, dani: /^dani/,
    debi: /^debora/, dede: /^andre/, dri: /^adri/, drica: /^adri/, duda: /^eduard/, dudu: /^eduardo$/, edu: /^eduard/,
    fabi: /^fabi/, fe: /^(?:fernand|fel?i)/, fer: /^fernand/, fran: /^franc/, gabi: /^gabr/, gi: /^gi/,
    gu: /^(?:gustavo|guilherme)$/, guga: /^gustavo$/, gui: /^guilherm/, guto: /^(?:augusto|gustavo)$/, isa: /^isa/,
    jana: /^jana/, jess: /^jess/, ju: /^ju/, juju: /^ju/, kaka: /^[ck]ar/, lari: /^lari/, lau: /^laur/,
    lele: /^le(?:t|andr)/, lena: /lena$/, leo: /^leo/, leti: /^let/, lili: /^lil/, lipe: /lip+e$/, lu: /^lu/,
    lulu: /^lu/, maju: /^julia$/, malu: /^lu(?:i[sz]a|cia)$/, manu: /^e?manu/, mari: /^mari/, marquinhos: /^marcos$/,
    mila: /mila$/, nanda: /nanda$/, nando: /nando$/, nati: /^nat/, naty: /^nat/, pati: /^patri/, paty: /^patri/,
    paulinha: /^paula$/, paulinho: /^paulo$/, pedrinho: /^pedro$/, pri: /^pri/, rafa: /^rafa/,
    rick: /^(?:ricardo|henrique)$/, sil: /^sil/, tati: /^tati/, taty: /^tati/, teo: /^th?eo/, tiao: /^sebastiao$/,
    tina: /tina$/, tonho: /^anton/, toni: /^anton/, toninho: /^anton/, vic: /^vi[ct]/, vini: /^vini/, vivi: /^vi[tv]/,
    xande: /^alexandre$/, ze: /^jose$/, zeca: /^jose$/,
  }),
);

const semAcento = (t: string) => t.normalize("NFD").replace(ACENTO, "").toLowerCase();
const minuscula = (t: string) => t.normalize("NFC").toLowerCase();
const escaparRegex = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** O que vem antes de "Luma" quando é uma paciente com esse nome ("remarque a Luma"). */
const ANTES_DE_PACIENTE = new RegExp("(?<!\\p{L})(?:a|à|da|de|na|com|pra|para|e)\\s+$", "iu");
const PALAVRA_SEGUINTE = new RegExp("^\\s+([\\p{L}\\p{M}]+)", "u");

/**
 * O código como o modelo devolve: sem colchetes, com `\_` do markdown, ou embaralhado
 * como a Groq já fez ("[NOME 1 [NOME 2]]"). O separador pode vir como espaço ou hífen.
 */
const CODIGO = /(\\?\[+\s?)?\bNOME([\s_\\\u2010-\u2015-]*)(\d{1,4})(?!\d)(?:\s?\\?\])*/gi;

const AVISO_AO_MODELO =
  "\n\nNOMES: por privacidade, cada palavra do nome de um paciente vem como código, ex.: [NOME_1] ou [NOME_1] [NOME_2]. Use o código como se fosse o nome, copiado exatamente como veio, com os colchetes e o sublinhado, e não comente que é um código.";

type Mensagem = { role?: string; content?: unknown; tool_calls?: Array<{ function?: { arguments?: string } }> };

export class Vigia {
  /** Palavra sem acento → como está no cadastro. */
  private readonly palavras = new Map<string, string>();
  private readonly primeirosNomes = new Set<string>();
  /** A palavra que vem depois de "Luma" no nome de uma paciente com esse nome. */
  private readonly depoisDeLuma = new Set<string>();
  private readonly nomesCompletos: RegExp | null;
  private readonly codigos = new Map<string, string>();
  private readonly originais: string[] = [];

  constructor(nomes: readonly NomeDePaciente[]) {
    const completos = new Set<string>();
    for (const { firstName, lastName } of nomes) {
      for (const [parte, ehPrimeiro] of [[firstName, true], [lastName, false]] as const) {
        for (const palavra of parte.match(PALAVRA) ?? []) {
          const chave = semAcento(palavra);
          if (chave.length < 2 || PARTICULAS.has(chave)) continue;
          if (!this.palavras.has(chave)) this.palavras.set(chave, palavra);
          if (ehPrimeiro) this.primeirosNomes.add(chave);
        }
      }
      // Como as ferramentas e o prompt montam o nome; a 2ª forma é a de dentro de um JSON.
      const completo = `${firstName} ${lastName}`.trim();
      const [primeira, segunda] = (completo.match(PALAVRA) ?? []).map(semAcento);
      if (primeira === "luma" && segunda) this.depoisDeLuma.add(segunda);
      if (completo) completos.add(completo).add(JSON.stringify(completo).slice(1, -1));
    }
    const alternativas = Array.from(completos).sort((a, b) => b.length - a.length).map(escaparRegex);
    this.nomesCompletos = alternativas.length ? new RegExp(`(?<!\\p{L})(?:${alternativas.join("|")})(?!\\p{L})`, "gu") : null;
  }

  /** Algum nome foi trocado neste pedido? */
  get trocouNomes(): boolean {
    return this.originais.length > 0;
  }

  private codigo(chave: string, original: string): string {
    let codigo = this.codigos.get(chave);
    if (!codigo) {
      this.originais.push(original);
      codigo = `[NOME_${this.originais.length}]`;
      this.codigos.set(chave, codigo);
    }
    return codigo;
  }

  /**
   * Texto nosso (prompt do sistema e das ferramentas): só o nome completo,
   * igual ao cadastro. "dias", "rosa" e "campos" ali são palavras, não sobrenomes.
   */
  trocarNomeCompleto(texto: string): string {
    if (!this.nomesCompletos) return texto;
    return texto.replace(this.nomesCompletos, (nome) =>
      nome.replace(PALAVRA, (palavra) => {
        const chave = semAcento(palavra);
        const original = this.palavras.get(chave);
        return original ? this.codigo(chave, original) : palavra;
      }),
    );
  }

  /**
   * O que vai e volta das ferramentas: além do nome completo, a palavra que já virou
   * código nesta pergunta. A proposta de agendar repete a observação que ela ditou
   * ("Ana pediu à tarde"), com o primeiro nome sozinho.
   */
  trocarNaFerramenta(texto: string): string {
    return this.trocarNomeCompleto(texto).replace(PALAVRA, (palavra) => {
      const chave = semAcento(palavra);
      const codigo = this.codigos.get(chave);
      // `devolver` põe a forma do cadastro, que pode estar em minúsculas (planilha importada).
      const ehNome = PALAVRAS_COMUNS.has(chave)
        ? this.comumComoNome(palavra, chave)
        : INICIAL_MAIUSCULA.test(palavra) || palavra === this.palavras.get(chave);
      return codigo && ehNome ? codigo : palavra;
    });
  }

  /** Texto livre (o que ela escreveu e o que a Luma respondeu): palavra por palavra. */
  trocarNaConversa(texto: string): string {
    if (!this.palavras.size) return texto;
    let fimDoNomeAnterior = -1;
    return texto.replace(PALAVRA, (palavra, posicao: number) => {
      const chave = semAcento(palavra);
      if (chave === "luma" && this.ehAAssistente(texto, posicao, posicao + palavra.length)) return palavra;
      const colada = fimDoNomeAnterior >= 0 && /^\s+$/.test(texto.slice(fimDoNomeAnterior, posicao));
      const codigo = this.codigoNaConversa(palavra, chave, colada);
      // "Maria da Silva": a partícula não interrompe o nome.
      if (codigo || (colada && PARTICULAS.has(chave))) fimDoNomeAnterior = posicao + palavra.length;
      return codigo ?? palavra;
    });
  }

  /** "Luma, marque a Ana" fala com a assistente, mesmo se ela atende uma Luma. */
  private ehAAssistente(texto: string, inicio: number, fim: number): boolean {
    const seguinte = PALAVRA_SEGUINTE.exec(texto.slice(fim))?.[1];
    const comSobrenome = seguinte != null && this.depoisDeLuma.has(semAcento(seguinte));
    return !comSobrenome && !ANTES_DE_PACIENTE.test(texto.slice(0, inicio));
  }

  /** Palavra comum usada como nome: maiúscula, com o acento do cadastro ou sem ("Março" não é o Marco). */
  private comumComoNome(palavra: string, chave: string): boolean {
    const original = this.palavras.get(chave) ?? palavra;
    return INICIAL_MAIUSCULA.test(palavra) && [minuscula(original), chave].includes(minuscula(palavra));
  }

  private codigoNaConversa(palavra: string, chave: string, colada: boolean): string | null {
    const original = this.palavras.get(chave);
    const comum = PALAVRAS_COMUNS.has(chave);
    if (original) {
      const ehNome = !comum || colada || this.comumComoNome(palavra, chave);
      return ehNome ? this.codigo(chave, original) : null;
    }
    // Apelido conhecido, ou o começo de um primeiro nome ("Rena" de Renata, só com
    // maiúscula). Se serve para mais de um paciente, ganha código próprio: não vai à IA
    // e a Luma pergunta de quem se trata.
    const apelido = APELIDOS.get(chave);
    const curto = apelido ? chave.length < 3 : chave.length < 4;
    const maiuscula = INICIAL_MAIUSCULA.test(palavra);
    if (apelido ? (comum || curto) && !maiuscula : comum || curto || !maiuscula) return null;
    const nomes = Array.from(this.primeirosNomes).filter((n) => (apelido ? apelido.test(n) : n.startsWith(chave)));
    if (!nomes.length) return null;
    return nomes.length === 1 ? this.codigo(nomes[0], this.palavras.get(nomes[0])!) : this.codigo(chave, palavra);
  }

  /** Põe os nomes de volta. Código que não existe (inventado pelo modelo) vira "paciente". */
  devolver(texto: string): string {
    return texto.replace(CODIGO, (codigo: string, colchete: string | undefined, separador: string, n: string) => {
      const nome = this.originais[Number(n) - 1];
      // "o nome 1 da lista" e "NOME 2026" são texto comum, não código.
      if (!colchete && !separador.includes("_") && !(nome && codigo.startsWith("NOME"))) return codigo;
      return nome ?? "paciente";
    });
  }

  private protegerPedido(corpo: { messages: Mensagem[] }): void {
    const trocar = (content: unknown, troca: (t: string) => string): unknown => {
      if (typeof content === "string") return troca(content);
      if (!Array.isArray(content)) return content;
      return content.map((parte) => (typeof parte?.text === "string" ? { ...parte, text: troca(parte.text) } : parte));
    };
    for (const m of corpo.messages) {
      m.content = trocar(m.content, (t) => {
        if (m.role === "user" || m.role === "assistant") return this.trocarNaConversa(t);
        return m.role === "tool" ? this.trocarNaFerramenta(t) : this.trocarNomeCompleto(t);
      });
      for (const chamada of m.tool_calls ?? []) {
        if (chamada.function?.arguments) chamada.function.arguments = this.trocarNaFerramenta(this.trocarNaConversa(chamada.function.arguments));
      }
    }
    const sistema = corpo.messages.find((m) => m.role === "system");
    // No fim do prompt: a parte fixa do começo continua igual e segue no cache da Groq.
    if (this.trocouNomes && typeof sistema?.content === "string") sistema.content += AVISO_AO_MODELO;
  }

  /** `fetch` do cliente de IA. Pedido que ele não sabe ler não sai: melhor a Luma falhar do que vazar. */
  readonly fetch: typeof fetch = async (url, init) => {
    const corpo = typeof init?.body === "string" ? JSON.parse(init.body) : null;
    if (!Array.isArray(corpo?.messages)) throw new Error("Vigia: pedido à IA em formato desconhecido, não enviado");
    this.protegerPedido(corpo);
    const resposta = await fetch(url, { ...init, body: JSON.stringify(corpo) });
    if (!resposta.ok || !this.trocouNomes) return resposta;

    const dados = await resposta.json();
    for (const { message } of (dados.choices ?? []) as Array<{ message?: Mensagem }>) {
      if (typeof message?.content === "string") message.content = this.devolver(message.content);
      for (const chamada of message?.tool_calls ?? []) {
        if (chamada.function?.arguments) chamada.function.arguments = this.devolver(chamada.function.arguments);
      }
    }
    const headers = new Headers(resposta.headers);
    // O corpo mudou de tamanho e já está descompactado.
    headers.delete("content-length");
    headers.delete("content-encoding");
    return new Response(JSON.stringify(dados), { status: resposta.status, statusText: resposta.statusText, headers });
  };
}
