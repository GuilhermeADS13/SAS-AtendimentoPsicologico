import { cnpjValido } from "../../shared/pix";
import type { DadoProtegido } from "../../shared/vigia";

type SensitiveMatch = Exclude<DadoProtegido, "name">;

/** Cartão de pagamento: 13 a 19 dígitos que fecham a soma de Luhn. */
function cartaoValido(trecho: string): boolean {
  const digitos = Array.from(trecho.replace(/\D/g, ""), Number).reverse();
  const soma = digitos.reduce((s, d, i) => s + (i % 2 ? (d * 2 > 9 ? d * 2 - 9 : d * 2) : d), 0);
  return soma > 0 && soma % 10 === 0;
}

/**
 * Na ORDEM em que saem do texto: chave e e-mail primeiro (os dígitos de dentro deles
 * passariam por telefone); CNPJ e cartão antes de CPF e telefone. O terceiro item
 * confere o trecho quando o formato sozinho pegaria número que não é dado pessoal.
 */
const PATTERNS: Array<[SensitiveMatch, RegExp, ((trecho: string) => boolean)?]> = [
  // Pix copia e cola, antes de tudo: traz a chave, o nome e a cidade de quem recebe.
  ["pix", /(?<![0-9A-Za-z])000201[^\r\n]{20,600}?6304[0-9A-F]{4}(?![0-9A-Za-z])/gi],
  // JWT, cabeçalho de autorização e chaves da AWS.
  ["secret", /(?<![A-Za-z0-9])(?:Bearer\s+[A-Za-z0-9._~+/-]{16,}=*|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*){0,3})/gi],
  ["secret", /(?<![A-Za-z0-9])(?:AKIA|ASIA)[0-9A-Z]{16}(?![A-Za-z0-9])/g],
  ["secret", /(?<![A-Za-z0-9])(?:aws_)?secret_?access_?key["']?\s*[:=]\s*["']?[A-Za-z0-9/+]{40}(?![A-Za-z0-9/+])/gi],
  ["secret", /(?<![A-Za-z0-9])(?:sk-[A-Za-z0-9_-]{16,}|(?:sk|sb_secret|ghp|glpat|gsk)_[A-Za-z0-9_-]{8,}|github_pat_[A-Za-z0-9_]{20,}|AIza[0-9A-Za-z_-]{35})/g],
  ["email", /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi],
  ["pix", /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi],
  ["cnpj", /\b[0-9A-Z]{2}\.[0-9A-Z]{3}\.[0-9A-Z]{3}\/[0-9A-Z]{4}-\d{2}\b/gi],
  ["cnpj", /\b[0-9A-Z]{12}\d{2}\b/g, cnpjValido],
  ["card", /(?<!\d)(?:\d{4}([ .-]?)\d{4}\1\d{4}\1\d{4}(?:\1\d{1,3})?|\d{4}([ .-])\d{6}\2\d{5}|\d{13,19})(?!\d)/g, cartaoValido],
  ["cpf", /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g],
  ["cep", /(?<!\d)\d{5}-\d{3}(?!\d)/g],
  ["phone", /(?<!\d)(?:\+?55\s?)?(?:\(?\d{2}\)?\s?)?9?\d{4}[-\s]?\d{4}(?!\d)/g],
];

/** O que entra no lugar de cada dado em mascararParaIA: a Luma sabe que havia algo ali. */
const NO_LUGAR: Record<SensitiveMatch, string> = {
  cpf: "[CPF retirado]",
  cnpj: "[CNPJ retirado]",
  card: "[cartão retirado]",
  pix: "[chave Pix retirada]",
  cep: "[CEP retirado]",
  email: "[e-mail retirado]",
  phone: "[telefone retirado]",
  secret: "[chave retirada]",
};

/**
 * Troca cada dado pelo texto de `noLugar`, um tipo por vez: o que já saiu não é
 * contado de novo por outro padrão. `replace` com regex /g sempre começa do zero;
 * `.test()` guardaria o lastIndex entre chamadas e deixaria dado passar.
 */
function retirar(value: string, noLugar: (tipo: SensitiveMatch) => string) {
  const tipos = new Set<SensitiveMatch>();
  const texto = PATTERNS.reduce(
    (atual, [tipo, padrao, confere]) =>
      atual.replace(padrao, (trecho) => {
        if (confere && !confere(trecho)) return trecho;
        tipos.add(tipo);
        return noLugar(tipo);
      }),
    value,
  );
  return { texto, tipos: Array.from(tipos) };
}

/** Que tipos de dado pessoal há no texto. Nunca devolve o valor. */
export function tiposDeDadoPessoal(value: string): SensitiveMatch[] {
  return retirar(value, (tipo) => NO_LUGAR[tipo]).tipos;
}

/**
 * Tira documentos, contatos e chaves do texto ANTES de ir ao provedor de IA (fora
 * do Brasil). Nenhuma função da Luma precisa deles: a agenda trabalha com o nome do
 * paciente (que vai trocado por código, ver vigia.ts), a data e o valor. O original
 * continua no histórico, no nosso banco.
 */
export function mascararParaIA(value: string): string {
  return retirar(value, (tipo) => NO_LUGAR[tipo]).texto;
}

export function redactForTelemetry(value: string): string {
  return retirar(value, () => "[REDACTED]").texto;
}

export function minimizeTelemetryMetadata(metadata: Record<string, string | number | boolean | null>) {
  return Object.fromEntries(
    Object.entries(metadata).map(([key, value]) => [
      key,
      typeof value === "string" ? redactForTelemetry(value).slice(0, 160) : value,
    ]),
  );
}
