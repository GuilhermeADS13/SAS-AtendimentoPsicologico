/** Só os dígitos ("(81) 99999-0000" → "81999990000"). */
export const soDigitos = (valor: string) => valor.replace(/\D/g, "");

/**
 * Número para o link wa.me (55 + DDD + número), ou null se não dá para ligar.
 * Decide pelo TAMANHO, não por começar com 55: um celular de DDD 55 (RS) tem 11
 * dígitos e começa com 55, e era tratado como se já tivesse o código do país
 * (auditoria de 07/12/2026, item 17).
 */
export function numeroDoWhatsApp(valor: string | null | undefined): string | null {
  const d = soDigitos(valor ?? "");
  if (d.length === 10 || d.length === 11) return `55${d}`;
  if ((d.length === 12 || d.length === 13) && d.startsWith("55")) return d;
  return null;
}

/** "(81) 99999-0000" enquanto digita. Aceita fixo (10 dígitos) e celular (11). */
export function mascaraTelefone(valor: string): string {
  const d = soDigitos(valor).slice(0, 11);
  if (d.length <= 2) return d.length ? `(${d}` : "";
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}

/**
 * Telefone para MOSTRAR, sempre no mesmo formato "(81) 99999-0000", venha como vier
 * gravado (só dígitos, com máscara, com 55). Não muda o que está salvo; o que não
 * parece telefone brasileiro aparece como foi digitado (QA de 09/12/2026).
 */
export function telefoneParaExibir(valor: string | null | undefined): string {
  const original = (valor ?? "").trim();
  let d = soDigitos(original);
  // "+1 415 555 0100" também tem 11 dígitos: com "+" de outro país, fica como está.
  if (original.startsWith("+") && !d.startsWith("55")) return original;
  if ((d.length === 12 || d.length === 13) && d.startsWith("55")) d = d.slice(2);
  return d.length === 10 || d.length === 11 ? mascaraTelefone(d) : original;
}

/**
 * Celular brasileiro: DDD (11–99) + 9 dígitos começando por 9. É o que o
 * cadastro exige — o número serve para contato e, quando o SMS for ligado, para
 * recuperar o acesso; um fixo não recebe SMS.
 */
export function celularValido(valor: string): boolean {
  return /^[1-9][1-9]9\d{8}$/.test(soDigitos(valor));
}

/**
 * Telefone de contato (do paciente, de emergência): vazio, ou DDD + fixo (8
 * dígitos) ou celular (9), com ou sem o 55. É o número que o botão "Lembrar"
 * abre no WhatsApp — sem DDD o link não chega a ninguém.
 */
export function telefoneValido(valor: string | null | undefined): boolean {
  if (!valor?.trim()) return true;
  let d = soDigitos(valor);
  if (d.length >= 12 && d.startsWith("55")) d = d.slice(2);
  return /^[1-9][1-9]\d{8,9}$/.test(d);
}
