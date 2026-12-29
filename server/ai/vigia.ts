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
 * Reconhece os pacientes cadastrados DELA, também em outra grafia ("Luisa" de Luiza),
 * no diminutivo e no plural, e o nome de parente colado ao parentesco ("a mãe dela,
 * Cláudia", "a Cláudia, mãe da Ana"). Limite conhecido: passa o nome de fora do
 * cadastro sem parentesco ao lado ("a Cláudia ligou"), o escrito em minúsculas (também
 * a outra grafia de um paciente: "tais" e "marinha" são palavras), o resto de um nome
 * todo em maiúsculas e o apelido que não está em APELIDOS nem é o começo do nome.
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
    "abra abril adia alta bela belo boa bom branco campo campos caro casa chaves dia dias domingos dona dores esta estar " +
    "este feliz filho fonte fontes forte fortes gera grande guia hora junior libera maio mais marca marcar marco marque " +
    "nascimento natal neto novo para parente passos pena pequeno pessoa primo quadros quarta quinta real sabado sala " +
    "salva samu segundo sera sexta sobrinho terca terceiro vale veio velho viva"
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

/** "Joãozinho", "Rosinha", "Pedrinho": o fim do diminutivo e o que volta no lugar. */
const DIMINUTIVOS: ReadonlyArray<readonly [string, string]> = [
  ["zinho", ""], ["zinha", ""], ["inho", "o"], ["inha", "a"], ["inho", ""], ["inha", ""],
];

/** Grafias do mesmo nome: Luiza e Luisa, Matheus e Mateus, Thaís e Tais, Isabella e Isabela. */
const fonetica = (chave: string) =>
  chave.replace(/th/g, "t").replace(/ph/g, "f").replace(/y/g, "i").replace(/z/g, "s").replace(/k/g, "c").replace(/w/g, "v").replace(/(.)\1+/g, "$1");

/** Espaço na mesma linha: a palavra da linha de baixo ("Mãe: Cláudia\nTelefone") é outra coisa. */
const ESPACO = "[^\\S\\r\\n]";
const PALAVRA_MAIUSCULA = "\\p{Lu}[\\p{L}\\p{M}]*";
const PARENTES =
  "m[ãa]es?|pais?|filh[oa]s?|marido|espos[oa]|namorad[oa]|irm[ãa]o?s?|av[óôo]s?|ti[oa]s?|prim[oa]s?|" +
  "companheir[oa]|noiv[oa]|madrasta|padrasto|entead[oa]s?|sogr[oa]|cunhad[oa]|genro|nora|respons[áa]vel|" +
  "cuidador[a]?|acompanhante";

/**
 * Parente ou acompanhante seguido do nome, que não está no cadastro: "a mãe da Ana,
 * Cláudia", "o ex-marido dela se chama Ricardo Prado", "marido: Ricardo", "dona Lúcia",
 * "a mãe dela é a Cláudia", "Dra. Cláudia".
 * Só o parentesco ignora maiúsculas; o nome que vem depois precisa de inicial maiúscula.
 */
const PARENTESCO = new RegExp(
  `(?<![\\p{L}\\p{M}])(?:${PARENTES}|dona|sra?\\.?|dra?\\.?|doutora?)` +
    `(?:${ESPACO}+(?:dele|dela|deles|delas|d[aoe]s?${ESPACO}+[\\p{L}\\p{M}]+))?` +
    `(?:${ESPACO}+(?:se${ESPACO}+chama|chamad[oa]|de${ESPACO}+nome|é${ESPACO}+[ao]))?` +
    `(?:${ESPACO}*[,:(\\-\\u2013]${ESPACO}*|${ESPACO}+)(?=\\S)`,
  "giu",
);
/** O nome depois do parentesco: até 5 palavras com maiúscula ("Cláudia de Medeiros", "João, Pedro e Lucas"). */
const NOME_DE_TERCEIRO = new RegExp(
  `^${PALAVRA_MAIUSCULA}(?:(?:${ESPACO}+(?:(?:d[aeo]s?|e)${ESPACO}+)?|${ESPACO}*,${ESPACO}*)${PALAVRA_MAIUSCULA}){0,4}`,
  "u",
);
/**
 * O nome antes do parentesco: "a Cláudia, mãe da Ana", "a Cláudia, a mãe", "Cláudia (mãe)".
 * Sem o artigo antes, "Certo, a mãe confirmou" seria nome. A maiúscula é conferida depois:
 * com a flag "i", \p{Lu} aceita minúscula.
 */
const NOME_ANTES_DO_PARENTESCO = new RegExp(
  `(?:(?<![\\p{L}\\p{M}])[ao]${ESPACO}+([\\p{L}\\p{M}]+(?:${ESPACO}+[\\p{L}\\p{M}]+)?)${ESPACO}*,${ESPACO}*(?:[ao]${ESPACO}+)?` +
    `|([\\p{L}\\p{M}]+)${ESPACO}*\\(${ESPACO}*(?:[ao]${ESPACO}+)?)(?:${PARENTES})(?![\\p{L}\\p{M}])`,
  "giu",
);
/**
 * Com maiúscula perto de um parentesco, mas não é nome ("Pai Nosso", "a mãe, Hoje...",
 * "o filho TEA"). Sem acento, menos "março", que sem a cedilha é o Marco. Limite: outra
 * palavra com maiúscula depois da vírgula ("a mãe, Preciso remarcar") ainda vira código;
 * atrapalha a frase, mas não vaza.
 */
const NAO_E_NOME = new Set(
  (
    "a o os as um uma e eu ela ele elas eles voce que quando mas depois antes tambem agora sim nao ok oi ola obrigado " +
    "obrigada nosso nossa dela dele dona senhor senhora doutor doutora dr dra luma vozinterior pix whatsapp hoje " +
    "amanha ontem segunda terca quarta quinta sexta costas tdah tea toc tag tod cpf crp sus " +
    "marcar remarcar desmarcar agendar cancelar confirmar cobrar avisar ligar enviar preciso consulta sessao agenda " +
    "contrato recibo financeiro prontuario telefone " +
    "sabado domingo janeiro fevereiro março abril maio junho julho agosto setembro outubro novembro dezembro"
  ).split(" "),
);

const semAcento = (t: string) => t.normalize("NFD").replace(ACENTO, "").toLowerCase();
const minuscula = (t: string) => t.normalize("NFC").toLowerCase();
const escaparRegex = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const naoENome = (palavra: string) => NAO_E_NOME.has(semAcento(palavra)) || NAO_E_NOME.has(minuscula(palavra));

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

/**
 * Texto em JSON (argumentos de ferramenta, resultado das leituras): troca dentro de cada
 * string já decodificada. No JSON cru, a quebra de linha de uma observação é "\n", e o
 * "n" gruda no nome seguinte ("nJoão"), que passaria inteiro; "Jo\u00e3o" também.
 */
function emCadaTexto(texto: string, troca: (t: string) => string): string {
  let dados: unknown;
  try {
    dados = JSON.parse(texto);
  } catch {
    return troca(texto);
  }
  const percorrer = (valor: unknown): unknown => {
    if (typeof valor === "string") return troca(valor);
    if (Array.isArray(valor)) return valor.map(percorrer);
    if (valor && typeof valor === "object") return Object.fromEntries(Object.entries(valor).map(([chave, v]) => [chave, percorrer(v)]));
    return valor;
  };
  return JSON.stringify(percorrer(dados));
}

export class Vigia {
  /** Palavra sem acento → como está no cadastro. */
  private readonly palavras = new Map<string, string>();
  /** Grafia simplificada (ver `fonetica`) → a palavra sem acento do cadastro. */
  private readonly porFonetica = new Map<string, string>();
  /** Nome de parente ou acompanhante citado na conversa, sem acento → como ela escreveu. */
  private readonly terceiros = new Map<string, string>();
  private readonly primeirosNomes = new Set<string>();
  /** Duas palavras seguidas de um nome, sem acento: "marco antonio" de Marco Antônio Lima. */
  private readonly pares = new Set<string>();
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
          if (!this.porFonetica.has(fonetica(chave))) this.porFonetica.set(fonetica(chave), chave);
          if (ehPrimeiro) this.primeirosNomes.add(chave);
        }
      }
      // Como as ferramentas e o prompt montam o nome; a 2ª forma é a de dentro de um JSON.
      const completo = `${firstName} ${lastName}`.trim();
      const chaves = (completo.match(PALAVRA) ?? []).map(semAcento);
      const [primeira, segunda] = chaves;
      if (primeira === "luma" && segunda) this.depoisDeLuma.add(segunda);
      const semParticulas = chaves.filter((c) => !PARTICULAS.has(c));
      for (let i = 1; i < semParticulas.length; i++) this.pares.add(`${semParticulas[i - 1]} ${semParticulas[i]}`);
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
    this.registrarTerceiros(texto);
    if (!this.palavras.size && !this.terceiros.size) return texto;
    let fimDoNomeAnterior = -1;
    return texto.replace(PALAVRA, (palavra, posicao: number) => {
      const chave = semAcento(palavra);
      if (chave === "luma" && this.ehAAssistente(texto, posicao, posicao + palavra.length)) return palavra;
      // "laudo-ana-dias.pdf", "ana_dias": hífen ou sublinhado sozinho também cola no nome.
      const colada = fimDoNomeAnterior >= 0 && /^(?:\s+|[_-])$/.test(texto.slice(fimDoNomeAnterior, posicao));
      // "remarque o marco antonio": palavra comum seguida da que vem depois dela no nome.
      const seguinte = PALAVRAS_COMUNS.has(chave) ? PALAVRA_SEGUINTE.exec(texto.slice(posicao + palavra.length))?.[1] : undefined;
      const antesDoPar = seguinte != null && this.pares.has(`${chave} ${semAcento(seguinte)}`);
      const codigo = this.codigoNaConversa(palavra, chave, colada || antesDoPar);
      // "Maria da Silva": a partícula não interrompe o nome.
      if (codigo || (colada && PARTICULAS.has(chave))) fimDoNomeAnterior = posicao + palavra.length;
      return codigo ?? palavra;
    });
  }

  /** Guarda o nome de parente ou acompanhante, para ele sair como código no pedido todo. */
  private registrarTerceiros(texto: string): void {
    const nomes = [
      ...Array.from(texto.matchAll(PARENTESCO), (a) => NOME_DE_TERCEIRO.exec(texto.slice((a.index ?? 0) + a[0].length))?.[0]),
      ...Array.from(texto.matchAll(NOME_ANTES_DO_PARENTESCO), (a) => a[1] ?? a[2]),
    ];
    for (const nome of nomes) {
      const palavras = nome?.match(PALAVRA) ?? [];
      const [primeira = ""] = palavras;
      // "MÃE CLÁUDIA MEDEIROS LIGOU": em maiúsculas não dá para saber onde o nome acaba.
      const emMaiusculas = primeira.length > 1 && primeira === primeira.toUpperCase();
      for (const palavra of emMaiusculas ? [primeira] : palavras) {
        const chave = semAcento(palavra);
        if (PARTICULAS.has(chave)) continue;
        if (chave.length < 2 || !INICIAL_MAIUSCULA.test(palavra) || naoENome(palavra)) break;
        // Nome que também é de paciente já sai pela regra do cadastro.
        if (!this.palavras.has(chave) && !this.terceiros.has(chave)) this.terceiros.set(chave, palavra);
      }
    }
  }

  /** Outra grafia ou diminutivo de uma palavra do cadastro ("Luisa", "Joãozinho"). */
  private variante(chave: string): string | undefined {
    const candidatas = [chave];
    for (const [fim, volta] of DIMINUTIVOS) if (chave.endsWith(fim)) candidatas.push(chave.slice(0, -fim.length) + volta);
    for (const candidata of candidatas) {
      // "Filhinho" não é o sobrenome Filho.
      if (candidata.length < 3 || PALAVRAS_COMUNS.has(candidata)) continue;
      const achada = this.palavras.has(candidata) ? candidata : this.porFonetica.get(fonetica(candidata));
      if (achada) return achada;
    }
    return undefined;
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
    const maiuscula = INICIAL_MAIUSCULA.test(palavra);
    const terceiro = this.terceiros.get(chave);
    if (terceiro) return maiuscula ? this.codigo(chave, terceiro) : null;
    if (!comum && maiuscula && !naoENome(palavra)) {
      const variante = this.variante(chave);
      if (variante) return this.codigo(variante, this.palavras.get(variante)!);
      // "as duas Anas": código próprio, com a palavra como ela escreveu ("Marcos" não é o Marco).
      const singular = chave.endsWith("s") ? chave.slice(0, -1) : "";
      if (singular.length >= 3 && !PALAVRAS_COMUNS.has(singular) && this.palavras.has(singular)) return this.codigo(chave, palavra);
    }
    // Apelido conhecido, ou o começo de um primeiro nome ("Rena" de Renata, só com
    // maiúscula). Se serve para mais de um paciente, ganha código próprio: não vai à IA
    // e a Luma pergunta de quem se trata.
    const apelido = APELIDOS.get(chave);
    const curto = apelido ? chave.length < 3 : chave.length < 4;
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
    // Antes de trocar: o parente citado numa mensagem sai também nas outras do histórico.
    // Só a conversa: nenhuma ferramenta devolve texto livre além da observação que ela
    // mesma ditou, que já passou por aqui. Se uma passar a devolver, ler aqui também.
    for (const m of corpo.messages) {
      if (m.role !== "user" && m.role !== "assistant") continue;
      trocar(m.content, (t) => {
        this.registrarTerceiros(t);
        return t;
      });
    }
    for (const m of corpo.messages) {
      m.content = trocar(m.content, (t) => {
        if (m.role === "user" || m.role === "assistant") return this.trocarNaConversa(t);
        return m.role === "tool" ? emCadaTexto(t, (s) => this.trocarNaFerramenta(s)) : this.trocarNomeCompleto(t);
      });
      for (const chamada of m.tool_calls ?? []) {
        if (chamada.function?.arguments) {
          chamada.function.arguments = emCadaTexto(chamada.function.arguments, (s) => this.trocarNaFerramenta(this.trocarNaConversa(s)));
        }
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
