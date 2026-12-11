/**
 * Declaração de comparecimento ou de acompanhamento psicológico, grátis e sem conta
 * (/declaracao-de-comparecimento, 11/12/2026).
 *
 * Segue o art. 9º da Resolução CFP nº 06/2019 e os modelos do Manual Orientativo de
 * Registro e Elaboração de Documentos Psicológicos (CFP, nov/2025):
 * - título "Declaração"; nome completo (ou nome social) de quem foi atendido; a
 *   finalidade; local, dias, horários e duração do acompanhamento;
 * - fecho com local, data de emissão, nome completo e CRP de quem assina;
 * - terceira pessoa ("Declara-se, para fins de…"), art. 6º, § 4º;
 * - sem sintomas, situações ou estados psicológicos (art. 9º, § 1º);
 * - sem prazo de validade: o manual diz que ele vale só para atestado, laudo e relatório.
 * O termo de entrega (art. 16, § 1º) sai numa página à parte, para a psicóloga guardar.
 */
import { isValidCrp } from "./crp";
import { FUSO_BR } from "./datas";
import { cpfValido, mascaraCpf, soDigitosDoCpf } from "./recibo";

export type TipoDeDeclaracao = "comparecimento" | "em-andamento" | "encerrado";

export type DadosDaDeclaracao = {
  tipo: TipoDeDeclaracao;
  /** Nome completo ou nome social completo de quem foi atendido. */
  nomeAtendido: string;
  /** Quem acompanha (mãe, pai, responsável). Preenchido, a declaração é em nome dele. */
  acompanhante?: string;
  /** CPF de quem a declaração nomeia primeiro (opcional, como nos modelos do CFP). */
  cpf?: string;
  /** O motivo específico: "apresentação ao empregador", "comprovação junto à escola"… */
  finalidade: string;
  modalidade: "presencial" | "online";
  /** Presencial: endereço do consultório. */
  endereco?: string;
  /** Comparecimento: dia (AAAA-MM-DD) e horário (HH:MM). */
  data?: string;
  horaInicio?: string;
  horaFim?: string;
  /** Acompanhamento: início, fim (encerrado) e previsão de encerramento (em andamento). */
  inicio?: string;
  fim?: string;
  previsaoDeEncerramento?: string;
  /** "semanais, às quartas-feiras, das 16h às 17h". */
  frequencia?: string;
  nomeProfissional: string;
  crp: string;
  /** Cidade onde a declaração é emitida. */
  cidade: string;
  emitidaEm: Date;
};

export type TextoDaDeclaracao = { titulo: string; corpo: string[]; local: string; assinatura: string[] };

const DATA_ISO = /^\d{4}-\d{2}-\d{2}$/;
const HORA = /^\d{2}:\d{2}$/;

/** "2025-05-30" → "30 de maio de 2025" (sem passar pelo fuso do aparelho). */
export function dataPorExtenso(iso: string): string {
  const [ano, mes, dia] = iso.split("-").map(Number);
  return new Date(Date.UTC(ano, mes - 1, dia, 12)).toLocaleDateString("pt-BR", {
    timeZone: "UTC",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

/** "16:00" → "16h"; "14:50" → "14h50". */
export function horaPorExtenso(hhmm: string): string {
  const [h, m] = hhmm.split(":");
  return `${Number(h)}h${m === "00" ? "" : m}`;
}

const preenchido = (s: string | undefined): s is string => !!s && s.trim().length > 0;
const dataValida = (s: string | undefined): s is string => !!s && DATA_ISO.test(s);

/** O que impede de gerar a declaração. Vazio = pode gerar. */
export function problemasDaDeclaracao(d: DadosDaDeclaracao): string[] {
  const p: string[] = [];
  if (!preenchido(d.nomeAtendido)) p.push("Falta o nome de quem foi atendido.");
  if (d.acompanhante !== undefined && !preenchido(d.acompanhante)) p.push("Falta o nome de quem acompanha.");
  if (preenchido(d.cpf) && !cpfValido(d.cpf)) p.push("O CPF está com número errado.");
  if (!preenchido(d.finalidade)) p.push("Falta a finalidade (para que a declaração vai servir).");
  if (d.modalidade === "presencial" && !preenchido(d.endereco)) p.push("Falta o endereço do consultório.");
  if (d.tipo === "comparecimento") {
    if (!dataValida(d.data)) p.push("Falta o dia do atendimento.");
    if (!d.horaInicio || !HORA.test(d.horaInicio) || !d.horaFim || !HORA.test(d.horaFim)) {
      p.push("Falta o horário do atendimento (início e fim).");
    } else if (d.horaFim <= d.horaInicio) {
      p.push("O horário de fim precisa ser depois do início.");
    }
  } else {
    if (!dataValida(d.inicio)) p.push("Falta a data de início do acompanhamento.");
    if (d.tipo === "encerrado") {
      if (!dataValida(d.fim)) p.push("Falta a data de encerramento.");
      else if (dataValida(d.inicio) && d.fim < d.inicio) p.push("O encerramento precisa ser depois do início.");
    }
    if (!preenchido(d.frequencia)) p.push("Faltam a frequência, os dias e os horários das sessões.");
  }
  if (!preenchido(d.nomeProfissional)) p.push("Falta o seu nome completo.");
  if (!isValidCrp(d.crp)) p.push("Falta o CRP (região/número, como 06/123456).");
  if (!preenchido(d.cidade)) p.push("Falta a cidade onde a declaração é emitida.");
  return p;
}

/**
 * Palavras que costumam indicar sintoma, diagnóstico ou estado psicológico, que a
 * declaração não pode trazer (art. 9º, § 1º). É um lembrete na tela, não um filtro.
 */
const ESTADO_PSICOLOGICO =
  /\b(?:sintoma|ansiedade|ansios|depress|transtorno|diagn[oó]stic|autis|p[aâ]nico|burnout|estresse|trauma|surto|fobia|bipolar|borderline|suic[ií]d)|\b(?:cid|tea|tdah|luto|crises?)\b/i;

export function pareceEstadoPsicologico(texto: string | undefined): boolean {
  return !!texto && ESTADO_PSICOLOGICO.test(texto);
}

/** O manual do CFP pede o motivo específico, não "para os devidos fins". */
export function finalidadeGenerica(texto: string | undefined): boolean {
  return !!texto && /devidos fins|fins de direito/i.test(texto);
}

/** O que ainda não foi preenchido aparece como lacuna na prévia. */
const LACUNA = "______";
const ou = (s: string | undefined) => (preenchido(s) ? s.trim() : LACUNA);
const diaOu = (s: string | undefined) => (dataValida(s) ? dataPorExtenso(s) : LACUNA);
const horaOu = (s: string | undefined) => (s && HORA.test(s) ? horaPorExtenso(s) : LACUNA);

/**
 * O texto da declaração, igual para a prévia, o PDF e o Word. Com campos vazios sai
 * com lacunas (para a prévia); só se gera o arquivo sem `problemasDaDeclaracao`.
 */
export function textoDaDeclaracao(d: DadosDaDeclaracao): TextoDaDeclaracao {
  const nome = ou(d.nomeAtendido);
  const acompanhante = d.acompanhante === undefined ? undefined : ou(d.acompanhante);
  const cpf = preenchido(d.cpf) && cpfValido(d.cpf) ? `, CPF ${mascaraCpf(soDigitosDoCpf(d.cpf))},` : "";
  const quem = acompanhante ? `${acompanhante}${cpf}` : `${nome}${cpf}`;
  const local = d.modalidade === "online" ? ", na modalidade on-line" : `, no consultório situado em ${ou(d.endereco)}`;
  const sessoes = `, com sessões ${ou(d.frequencia)}`;
  const abertura = `Declara-se, para fins de ${ou(d.finalidade)}, que ${quem}`;

  let frase: string;
  if (d.tipo === "comparecimento") {
    const quando = ` no dia ${diaOu(d.data)}, das ${horaOu(d.horaInicio)} às ${horaOu(d.horaFim)}`;
    frase = acompanhante
      ? `${abertura} acompanhou ${nome} ao atendimento psicológico${quando}${local}.`
      : `${abertura} compareceu ao atendimento psicológico${quando}${local}.`;
  } else if (d.tipo === "em-andamento") {
    const previsao = dataValida(d.previsaoDeEncerramento)
      ? `, com previsão de encerramento em ${dataPorExtenso(d.previsaoDeEncerramento)}`
      : "";
    const acompanhamento = `em acompanhamento psicológico desde ${diaOu(d.inicio)}${local}${sessoes}${previsao}.`;
    frase = acompanhante ? `${abertura} acompanha ${nome}, que está ${acompanhamento}` : `${abertura} está ${acompanhamento}`;
  } else {
    const acompanhamento = `em acompanhamento psicológico de ${diaOu(d.inicio)} a ${diaOu(d.fim)}${local}${sessoes}.`;
    frase = acompanhante ? `${abertura} acompanhou ${nome}, que esteve ${acompanhamento}` : `${abertura} esteve ${acompanhamento}`;
  }

  const emitidaEm = d.emitidaEm.toLocaleDateString("pt-BR", { timeZone: FUSO_BR, day: "numeric", month: "long", year: "numeric" });
  return {
    titulo: "DECLARAÇÃO",
    corpo: [frase],
    local: `${ou(d.cidade)}, ${emitidaEm}.`,
    assinatura: [ou(d.nomeProfissional), `CRP ${ou(d.crp)}`],
  };
}

/**
 * Termo de entrega (art. 16, § 1º): quem recebe assina que recebeu e que responde
 * pelo uso e pelo sigilo. Fica com a psicóloga, junto do prontuário.
 */
export function textoDoTermoDeEntrega(d: DadosDaDeclaracao): { titulo: string; corpo: string[]; assinaturas: string[] } {
  const emitidaEm = d.emitidaEm.toLocaleDateString("pt-BR", { timeZone: FUSO_BR });
  return {
    titulo: "TERMO DE ENTREGA",
    corpo: [
      `Eu, ______________________________________________, confirmo ter recebido de ${d.nomeProfissional.trim()}, CRP ${d.crp.trim()}, a declaração emitida em ${emitidaEm} referente a ${d.nomeAtendido.trim()}, e me responsabilizo pelo uso e pelo sigilo das informações nela contidas.`,
      `${d.cidade.trim()}, _____ / _____ / ________.`,
    ],
    assinaturas: ["Assinatura de quem recebeu", `${d.nomeProfissional.trim()}, CRP ${d.crp.trim()}`],
  };
}
