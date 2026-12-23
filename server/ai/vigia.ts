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
 * cadastro, ou um apelido que não é o começo do nome ("Bia" para Beatriz), passa.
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
 * Nomes que também são palavra do dia a dia, e palavras que são o começo de algum
 * nome ("marca" de Marçal, "mais" de Maísa). Na conversa, só contam como nome com
 * inicial maiúscula ou logo depois de outra palavra de nome. Sem acento.
 */
const PALAVRAS_COMUNS = new Set(
  (
    "abril ali alma amada amado anjos aurora barra barros bela bento branco bravo caldas campo campos caro chaves clara " +
    "conceicao costa cruz deus dia dias domingos dores esperanca esta estar este estrela feliz filho flor flora flores " +
    "fonte fontes franco gloria graca guerra hora ida iris jesus junior justo leal lia linda lua luna luz machado maio " +
    "mais mar marca marcar marco margarida marque mata mel monte moreno nascimento natal neto nobre para paz pedra pena " +
    "pinto ponte porto prado preto primo ramos real reis rios rocha rosa rosario sales sara santo santos segundo serena " +
    "serra sobrinho socorro sol terceiro vale veio vila violeta vitoria"
  ).split(" "),
);

const semAcento = (t: string) => t.normalize("NFD").replace(ACENTO, "").toLowerCase();
const minuscula = (t: string) => t.normalize("NFC").toLowerCase();
const escaparRegex = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** O código como o modelo costuma devolver: com ou sem colchetes, com `\_` do markdown. */
const CODIGO = /\\?\[?\bNOME\\?_(\d{1,4})(?!\d)\\?\]?/gi;

const AVISO_AO_MODELO =
  "\n\nNOMES: por privacidade, cada palavra do nome de um paciente vem como código, ex.: [NOME_1] ou [NOME_1] [NOME_2]. Use o código como se fosse o nome, copiado exatamente como veio, e não comente que é um código.";

type Mensagem = { role?: string; content?: unknown; tool_calls?: Array<{ function?: { arguments?: string } }> };

export class Vigia {
  /** Palavra sem acento → como está no cadastro. */
  private readonly palavras = new Map<string, string>();
  private readonly primeirosNomes = new Set<string>();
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
   * Texto nosso (prompt do sistema, resultado de ferramenta): só o nome completo,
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

  /** Texto livre (o que ela escreveu e o que a Luma respondeu): palavra por palavra. */
  trocarNaConversa(texto: string): string {
    if (!this.palavras.size) return texto;
    let fimDoNomeAnterior = -1;
    return texto.replace(PALAVRA, (palavra, posicao: number) => {
      const chave = semAcento(palavra);
      const colada = fimDoNomeAnterior >= 0 && /^\s+$/.test(texto.slice(fimDoNomeAnterior, posicao));
      const codigo = this.codigoNaConversa(palavra, chave, colada);
      // "Maria da Silva": a partícula não interrompe o nome.
      if (codigo || (colada && PARTICULAS.has(chave))) fimDoNomeAnterior = posicao + palavra.length;
      return codigo ?? palavra;
    });
  }

  private codigoNaConversa(palavra: string, chave: string, colada: boolean): string | null {
    const original = this.palavras.get(chave);
    const comum = PALAVRAS_COMUNS.has(chave);
    if (original) {
      // "Março" não é o Marco: palavra comum precisa bater também no acento.
      const ehNome = !comum || colada || (INICIAL_MAIUSCULA.test(palavra) && minuscula(palavra) === minuscula(original));
      return ehNome ? this.codigo(chave, original) : null;
    }
    // Apelido que é o começo de um primeiro nome ("Carol"). Se serve para mais de um
    // paciente, ganha código próprio: não vai à IA e a Luma pergunta de quem se trata.
    if (comum || chave.length < 4 || !INICIAL_MAIUSCULA.test(palavra)) return null;
    const nomes = Array.from(this.primeirosNomes).filter((n) => n.startsWith(chave));
    if (!nomes.length) return null;
    return nomes.length === 1 ? this.codigo(nomes[0], this.palavras.get(nomes[0])!) : this.codigo(chave, palavra);
  }

  /** Põe os nomes de volta. Código que não existe (inventado pelo modelo) vira "paciente". */
  devolver(texto: string): string {
    return texto.replace(CODIGO, (_codigo, n: string) => this.originais[Number(n) - 1] ?? "paciente");
  }

  private protegerPedido(corpo: { messages: Mensagem[] }): void {
    const trocar = (content: unknown, troca: (t: string) => string): unknown => {
      if (typeof content === "string") return troca(content);
      if (!Array.isArray(content)) return content;
      return content.map((parte) => (typeof parte?.text === "string" ? { ...parte, text: troca(parte.text) } : parte));
    };
    for (const m of corpo.messages) {
      const daConversa = m.role === "user" || m.role === "assistant";
      m.content = trocar(m.content, (t) => (daConversa ? this.trocarNaConversa(t) : this.trocarNomeCompleto(t)));
      for (const chamada of m.tool_calls ?? []) {
        if (chamada.function?.arguments) chamada.function.arguments = this.trocarNaConversa(chamada.function.arguments);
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
