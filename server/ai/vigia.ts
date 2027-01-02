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
 * a outra grafia de um paciente: "tais" e "marinha" são palavras) e o apelido que não
 * está em APELIDOS nem é o começo do nome.
 *
 * Documento, contato e chave saem no mesmo ponto (ver data-loss-prevention.ts), porque
 * o prompt e o que as ferramentas devolvem não passam pela rota que já os tira.
 */
import { eq } from "drizzle-orm";
import { patients } from "../../drizzle/schema";
import type { getDb } from "../db";
import { mascararParaIA } from "./data-loss-prevention";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

export type NomeDePaciente = { firstName: string; lastName: string };

/** Exige a psicóloga: sem ela a lista seria vazia e o nome passaria inteiro. */
export async function nomesDosPacientes(db: Db, therapistId: number): Promise<NomeDePaciente[]> {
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
  `(?<![\\p{L}\\p{M}])(?:${PARENTES}|dona|senhora?|sra?\\.?|dra?\\.?|doutora?)` +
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
/** Até 7 palavras: o nome inteiro, com as partículas, e o que vier antes dele. */
const TRECHO = `[\\p{L}\\p{M}]+(?:${ESPACO}+[\\p{L}\\p{M}]+){0,6}`;
/**
 * O nome antes do parentesco: "a Cláudia Regina Medeiros, mãe da Ana", "a Cláudia, a mãe",
 * "Cláudia (mãe)". Sem o artigo antes, "Certo, a mãe confirmou" seria nome. O nome é o fim
 * do trecho (ver `nomeNoFim`): com a flag "i", \p{Lu} aceita minúscula.
 */
const NOME_ANTES_DO_PARENTESCO = new RegExp(
  `(?<![\\p{L}\\p{M}])(?:[ao]${ESPACO}+(${TRECHO})${ESPACO}*,|(${TRECHO})${ESPACO}*\\()` +
    `${ESPACO}*(?:[ao]${ESPACO}+)?(?:${PARENTES})(?![\\p{L}\\p{M}])`,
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
    "obrigada nosso nossa dela dele dona senhor senhora sr sra doutor doutora dr dra luma vozinterior pix whatsapp hoje " +
    "amanha ontem segunda terca quarta quinta sexta costas tdah tea toc tag tod cpf crp sus " +
    "marcar remarcar desmarcar agendar cancelar confirmar cobrar avisar ligar enviar preciso consulta sessao agenda " +
    "contrato recibo financeiro prontuario telefone paciente nome idade contato endereco profissao data assinatura " +
    // O que vem logo depois do nome, quando a frase está toda em maiúsculas.
    "pediu disse diz fala quer queria pode precisa prefere vai vem vir veio foi tem tinha estava esta confirma cancela " +
    "avisa pede paga falta atrasa chega trouxe fez deu perdeu respondeu atendeu esqueceu recebeu escreveu " +
    "pedindo querendo perguntando avisando dizendo para pra por com sem em no na nos nas ao pelo pela ja so se nem " +
    "sabado domingo janeiro fevereiro março abril maio junho julho agosto setembro outubro novembro dezembro"
  ).split(" "),
);

const semAcento = (t: string) => t.normalize("NFD").replace(ACENTO, "").toLowerCase();
const minuscula = (t: string) => t.normalize("NFC").toLowerCase();
const naoENome = (palavra: string) => NAO_E_NOME.has(semAcento(palavra)) || NAO_E_NOME.has(minuscula(palavra));
/** "Ligou", "Confirmou", "Pediu", "Ligaram": depois de um nome, é o que a pessoa fez. */
const VERBO = /(?:ou|iu|[aei]ram)$/;

/** Até onde vai o nome: em "Cláudia Ligou Ontem" e "CLÁUDIA MEDEIROS LIGOU", até o verbo. */
function nomeNoComeco(palavras: string[]): string[] {
  const fim = palavras.findIndex((palavra, i) => {
    const chave = semAcento(palavra);
    if (PARTICULAS.has(chave)) return false;
    return chave.length < 2 || !INICIAL_MAIUSCULA.test(palavra) || naoENome(palavra) || (i > 0 && VERBO.test(chave));
  });
  return fim < 0 ? palavras : palavras.slice(0, fim);
}
const nomeNoFim = (palavras: string[]) => nomeNoComeco([...palavras].reverse()).reverse();

/** O que pode haver entre duas palavras do mesmo nome: espaço, hífen, sublinhado, ponto da inicial. */
const ENTRE_PALAVRAS = new RegExp("^[^\\p{L}\\p{N}\\r\\n]{1,4}$", "u");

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

/** O texto da mensagem, que vem inteiro ou em partes. */
function nasPartes(content: unknown, troca: (t: string) => string): unknown {
  if (typeof content === "string") return troca(content);
  if (!Array.isArray(content)) return content;
  return content.map((parte) => (typeof parte?.text === "string" ? { ...parte, text: troca(parte.text) } : parte));
}

/**
 * Texto em JSON (argumentos de ferramenta, resultado das leituras): troca dentro de cada
 * string já decodificada. No JSON cru, a quebra de linha de uma observação é "\n", e o
 * "n" gruda no nome seguinte ("nJoão"), que passaria inteiro; "Jo\u00e3o" também. Vale
 * para as chaves ({"Ana Souza": ...}) e para o JSON guardado dentro de uma string.
 */
function emCadaTexto(texto: string, troca: (t: string) => string): string {
  let dados: unknown;
  try {
    dados = JSON.parse(texto);
  } catch {
    return troca(texto);
  }
  // "1.0" e "00123" são texto: reescritos como número, mudariam.
  if (typeof dados !== "string" && (typeof dados !== "object" || !dados)) return troca(texto);
  const percorrer = (valor: unknown): unknown => {
    if (typeof valor === "string") return emCadaTexto(valor, troca);
    if (Array.isArray(valor)) return valor.map(percorrer);
    if (valor && typeof valor === "object") return Object.fromEntries(Object.entries(valor).map(([chave, v]) => [troca(chave), percorrer(v)]));
    return valor;
  };
  return JSON.stringify(percorrer(dados));
}

export class Vigia {
  /** Palavra sem acento → como está no cadastro. */
  private readonly palavras = new Map<string, string>();
  /** Grafia simplificada (ver `fonetica`) → as palavras sem acento do cadastro: Luiza e Luisa. */
  private readonly porFonetica = new Map<string, string[]>();
  /** Nome de parente ou acompanhante citado na conversa, sem acento → como ela escreveu. */
  private readonly terceiros = new Map<string, string>();
  private readonly primeirosNomes = new Set<string>();
  /** Duas palavras seguidas de um nome, sem acento: "marco antonio" de Marco Antônio Lima. */
  private readonly pares = new Set<string>();
  /** A palavra que vem depois de "Luma" no nome de uma paciente com esse nome. */
  private readonly depoisDeLuma = new Set<string>();
  /** Nomes completos, sem acento nem partícula, pela primeira palavra; o mais longo primeiro. */
  private readonly nomesCompletos = new Map<string, string[][]>();
  private readonly codigos = new Map<string, string>();
  private readonly originais: string[] = [];

  constructor(nomes: readonly NomeDePaciente[]) {
    for (const { firstName, lastName } of nomes) {
      for (const [parte, ehPrimeiro] of [[firstName, true], [lastName, false]] as const) {
        for (const palavra of parte.match(PALAVRA) ?? []) {
          const chave = semAcento(palavra);
          if (chave.length < 2 || PARTICULAS.has(chave)) continue;
          if (!this.palavras.has(chave)) {
            this.palavras.set(chave, palavra);
            this.porFonetica.set(fonetica(chave), [...(this.porFonetica.get(fonetica(chave)) ?? []), chave]);
          }
          if (ehPrimeiro) this.primeirosNomes.add(chave);
        }
      }
      const chaves = (`${firstName} ${lastName}`.match(PALAVRA) ?? []).map(semAcento);
      const [primeira, segunda] = chaves;
      if (primeira === "luma" && segunda) this.depoisDeLuma.add(segunda);
      const semParticulas = chaves.filter((c) => !PARTICULAS.has(c));
      for (let i = 1; i < semParticulas.length; i++) this.pares.add(`${semParticulas[i - 1]} ${semParticulas[i]}`);
      const completo = semParticulas.filter((c) => this.palavras.has(c));
      if (completo.length) this.nomesCompletos.set(completo[0], [...(this.nomesCompletos.get(completo[0]) ?? []), completo]);
    }
    this.nomesCompletos.forEach((lista) => lista.sort((a, b) => b.length - a.length));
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
   * Texto nosso (prompt do sistema e das ferramentas): só o nome completo, com ou sem
   * acento e em qualquer caixa. "dias", "rosa" e "campos" ali são palavras, não sobrenomes.
   */
  trocarNomeCompleto(texto: string): string {
    const achadas = Array.from(texto.matchAll(PALAVRA), (a) => ({ palavra: a[0], chave: semAcento(a[0]), inicio: a.index ?? 0 }));
    const nomeEm = (i: number): number[] => {
      for (const nome of this.nomesCompletos.get(achadas[i].chave) ?? []) {
        const posicoes = [i];
        for (let j = i + 1; posicoes.length < nome.length && j < achadas.length; j++) {
          const anterior = achadas[j - 1];
          if (!ENTRE_PALAVRAS.test(texto.slice(anterior.inicio + anterior.palavra.length, achadas[j].inicio))) break;
          if (achadas[j].chave === nome[posicoes.length]) posicoes.push(j);
          // "Caroline da Silva", "Ana B. Souza": partícula e inicial não interrompem o nome.
          else if (!PARTICULAS.has(achadas[j].chave) && achadas[j].chave.length > 1) break;
        }
        if (posicoes.length === nome.length && (nome.length > 1 || this.sozinhaENome(achadas[i].palavra, nome[0]))) return posicoes;
      }
      return [];
    };
    const codigos = new Map<number, string>();
    for (let i = 0; i < achadas.length; i++) {
      for (const p of nomeEm(i)) {
        codigos.set(achadas[p].inicio, this.codigo(achadas[p].chave, this.palavras.get(achadas[p].chave)!));
        i = p;
      }
    }
    return codigos.size ? texto.replace(PALAVRA, (palavra, posicao: number) => codigos.get(posicao) ?? palavra) : texto;
  }

  /** Cadastro de uma palavra só: no texto nosso, "Luma" é a assistente, "Paciente" é o de "Paciente 1" e "marco" é o verbo. */
  private sozinhaENome(palavra: string, chave: string): boolean {
    if (naoENome(palavra)) return false;
    return PALAVRAS_COMUNS.has(chave) ? this.comumComoNome(palavra, chave) : INICIAL_MAIUSCULA.test(palavra) || palavra === this.palavras.get(chave);
  }

  /**
   * O que vai e volta das ferramentas: além do nome completo, a palavra com maiúscula que é
   * nome, apelido ou outra grafia de paciente. A proposta de agendar repete a observação que
   * ela ditou ("Ana pediu à tarde"), com o primeiro nome sozinho.
   */
  trocarNaFerramenta(texto: string): string {
    return this.trocarNomeCompleto(texto).replace(PALAVRA, (palavra) => {
      const chave = semAcento(palavra);
      if (INICIAL_MAIUSCULA.test(palavra)) return this.codigoNaConversa(palavra, chave, false) ?? palavra;
      // `devolver` põe a forma do cadastro, que pode estar em minúsculas (planilha importada).
      const codigo = !PALAVRAS_COMUNS.has(chave) && palavra === this.palavras.get(chave) ? this.codigos.get(chave) : undefined;
      return codigo ?? palavra;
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
      ...Array.from(texto.matchAll(PARENTESCO), (a) =>
        nomeNoComeco(NOME_DE_TERCEIRO.exec(texto.slice((a.index ?? 0) + a[0].length))?.[0].match(PALAVRA) ?? []),
      ),
      ...Array.from(texto.matchAll(NOME_ANTES_DO_PARENTESCO), (a) => nomeNoFim((a[1] ?? a[2]).match(PALAVRA) ?? [])),
    ];
    for (const palavra of nomes.flat()) {
      const chave = semAcento(palavra);
      // Nome que também é de paciente já sai pela regra do cadastro.
      if (!PARTICULAS.has(chave) && !this.palavras.has(chave) && !this.terceiros.has(chave)) this.terceiros.set(chave, palavra);
    }
  }

  /** As palavras do cadastro que esta pode ser em outra grafia ou no diminutivo ("Luisa", "Joãozinho"). */
  private variantes(chave: string): string[] {
    const candidatas = [chave];
    for (const [fim, volta] of DIMINUTIVOS) if (chave.endsWith(fim)) candidatas.push(chave.slice(0, -fim.length) + volta);
    // "Filhinho" não é o sobrenome Filho.
    return this.comAMesmaGrafia(candidatas.filter((c) => c.length >= 3 && !PALAVRAS_COMUNS.has(c)));
  }

  private comAMesmaGrafia(chaves: string[]): string[] {
    return Array.from(new Set(chaves.flatMap((c) => this.porFonetica.get(fonetica(c)) ?? [])));
  }

  /**
   * Serve para um paciente só: é o código dele. Para mais de um ("Luizinha", com Luiza e
   * Luisa), ganha código próprio e volta como ela escreveu: a Luma pergunta de quem se trata.
   */
  private codigoDe(nomes: string[], chave: string, palavra: string): string {
    return nomes.length === 1 ? this.codigo(nomes[0], this.palavras.get(nomes[0])!) : this.codigo(chave, palavra);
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
      const variantes = this.variantes(chave);
      if (variantes.length) return this.codigoDe(variantes, chave, palavra);
      // "as duas Anas": código próprio, com a palavra como ela escreveu ("Marcos" não é o Marco).
      const singular = chave.endsWith("s") ? chave.slice(0, -1) : "";
      if (singular.length >= 3 && !PALAVRAS_COMUNS.has(singular) && this.palavras.has(singular)) return this.codigo(chave, palavra);
    }
    // Apelido conhecido, ou o começo de um primeiro nome ("Rena" de Renata, só com maiúscula).
    const apelido = APELIDOS.get(chave);
    const curto = apelido ? chave.length < 3 : chave.length < 4;
    if (apelido ? (comum || curto) && !maiuscula : comum || curto || !maiuscula) return null;
    const nomes = Array.from(this.primeirosNomes).filter((n) => (apelido ? apelido.test(n) : n.startsWith(chave)));
    return nomes.length ? this.codigoDe(this.comAMesmaGrafia(nomes), chave, palavra) : null;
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
    // Antes de trocar: o parente citado numa mensagem sai também nas outras do histórico.
    // Só a conversa: nenhuma ferramenta devolve texto livre além da observação que ela
    // mesma ditou, que já passou por aqui. Se uma passar a devolver, ler aqui também.
    for (const m of corpo.messages) {
      if (m.role !== "user" && m.role !== "assistant") continue;
      nasPartes(m.content, (t) => {
        this.registrarTerceiros(t);
        return t;
      });
    }
    for (const m of corpo.messages) {
      // Documento e contato antes do nome: "ana.souza@..." com código no meio não seria mais e-mail.
      m.content = nasPartes(m.content, (t) => {
        if (m.role === "user" || m.role === "assistant") return this.trocarNaConversa(mascararParaIA(t));
        if (m.role === "tool") return emCadaTexto(t, (s) => this.trocarNaFerramenta(mascararParaIA(s)));
        return this.trocarNomeCompleto(mascararParaIA(t));
      });
      for (const chamada of m.tool_calls ?? []) {
        if (chamada.function?.arguments) {
          chamada.function.arguments = emCadaTexto(chamada.function.arguments, (s) => this.trocarNaFerramenta(this.trocarNaConversa(mascararParaIA(s))));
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
    // Mesmo sem nenhum nome trocado: o modelo pode inventar um código, e ele não pode aparecer na tela.
    if (!resposta.ok) return resposta;

    const dados = await resposta.json();
    for (const { message } of (dados.choices ?? []) as Array<{ message?: Mensagem }>) {
      if (message) message.content = nasPartes(message.content, (t) => this.devolver(t));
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
