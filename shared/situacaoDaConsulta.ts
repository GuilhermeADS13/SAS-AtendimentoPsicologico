/**
 * Regras da consulta que valem em TODAS as telas: Agenda, Início, Financeiro,
 * relatório da clínica, Minhas Consultas (paciente) e a sala de vídeo.
 *
 * Relatório de 07/12/2026: consulta que já tinha passado seguia "Agendado", com
 * "Entrar na videochamada" e "Confirmar presença"; e o Início dizia "R$ 0,00 a
 * receber" enquanto o Financeiro somava R$ 20,00 das mesmas consultas, porque
 * cada tela tinha a própria definição.
 */

type Consulta = { status: string; scheduledAt: Date | string; duration?: number | null };

/** Folga depois do fim previsto: a sessão pode atrasar ou a conexão pode cair. */
export const HORAS_DE_FOLGA_NA_SALA = 2;

const MINUTO = 60_000;
const inicioDe = (c: Pick<Consulta, "scheduledAt">) => new Date(c.scheduledAt).getTime();

/** O horário já chegou: confirmar presença não faz mais sentido. */
export function jaComecou(c: Pick<Consulta, "scheduledAt">, agora: Date = new Date()): boolean {
  return inicioDe(c) <= agora.getTime();
}

/**
 * Para marcar consulta nova: começou há mais de 15 min. Até lá conta como "agora"
 * (a psicóloga marca a sessão que está começando, e a tela só tem minutos).
 */
export function horarioJaPassou(inicio: Date, agora: Date = new Date()): boolean {
  return inicio.getTime() < agora.getTime() - 15 * MINUTO;
}

/** Passou do fim previsto e da folga: o paciente não entra mais na sala. */
export function salaEncerrada(c: Consulta, agora: Date = new Date()): boolean {
  return agora.getTime() > inicioDe(c) + ((c.duration ?? 60) + HORAS_DE_FOLGA_NA_SALA * 60) * MINUTO;
}

/**
 * Passou e ninguém registrou o que houve (Realizada, Não compareceu ou
 * Cancelada). Não é consulta futura: sai de "Próximas", perde sala e lembrete, e
 * a psicóloga precisa dar o desfecho.
 */
export function aguardandoDesfecho(c: Consulta, agora: Date = new Date()): boolean {
  return c.status === "scheduled" && salaEncerrada(c, agora);
}

/**
 * Manda o e-mail "consulta cancelada" ao paciente? Só se a consulta ainda não
 * passou. Marcar como "Cancelada" uma consulta que já passou é registro do que
 * houve (o desfecho), não aviso: o paciente recebia "sua consulta de semanas
 * atrás foi cancelada" (decisão de 07/12/2026).
 */
export function avisaCancelamento(c: Pick<Consulta, "scheduledAt" | "duration">, agora: Date = new Date()): boolean {
  return !salaEncerrada({ status: "cancelled", ...c }, agora);
}

type ConsultaComValor = Consulta & { price: number | null; paid: boolean };

/**
 * Entra no "a receber" e em "Quem ainda não pagou": o horário já chegou, tem
 * valor, não foi paga e não foi cancelada nem falta. Consulta futura NÃO entra
 * (ainda não é dívida).
 *
 * A que passou sem desfecho entra (decisão de 2026-10-26: muita psicóloga não
 * marca "Realizada", e a cobrança não pode sumir por isso). Quem mostra o total
 * diz quantas estão assim (`resumoAReceber().semDesfecho`), para não parecer
 * dívida sem explicação.
 */
export function contaComoAReceber(c: ConsultaComValor, agora: Date = new Date()): boolean {
  return (
    !c.paid &&
    (c.price ?? 0) > 0 &&
    c.status !== "cancelled" &&
    c.status !== "no_show" &&
    jaComecou(c, agora)
  );
}

/** O total "a receber" do Início, o de "Quem ainda não pagou" e o "devendo" do relatório: o mesmo número. */
export function resumoAReceber(consultas: ConsultaComValor[], agora: Date = new Date()) {
  const lista = consultas.filter((c) => contaComoAReceber(c, agora));
  return {
    totalCentavos: lista.reduce((soma, c) => soma + (c.price ?? 0), 0),
    consultas: lista.length,
    /** Destas, quantas já passaram e seguem "Agendada" (as mesmas do filtro da Agenda). */
    semDesfecho: lista.filter((c) => aguardandoDesfecho(c, agora)).length,
  };
}

/**
 * O selo de pagamento na Agenda. Antes era só pago/pendente: cancelada aparecia
 * "Pagamento pendente" (parecia dívida) e consulta sem valor podia ficar "Pago".
 *
 * Cancelada (QA de 09/12/2026): não recebe pagamento nenhum ("cancelada", sem
 * ação). Se já estava paga antes de cancelar, a única ação é registrar a
 * devolução ("cancelada_paga"). Falta pode ser cobrada ("nao_cobrada").
 */
export type PagamentoNaAgenda = "pago" | "pendente" | "nao_cobrada" | "sem_valor" | "pago_sem_valor" | "cancelada" | "cancelada_paga";

export function pagamentoNaAgenda(c: { status: string; price: number | null; paid: boolean }): PagamentoNaAgenda {
  if (c.status === "cancelled") return c.paid ? "cancelada_paga" : "cancelada";
  const temValor = (c.price ?? 0) > 0;
  if (c.paid) return temValor ? "pago" : "pago_sem_valor";
  if (!temValor) return "sem_valor";
  if (c.status === "no_show") return "nao_cobrada";
  return "pendente";
}

/** Marcar como paga exige valor: "Pago" sem valor não soma nada e confunde o Financeiro. */
export const podeMarcarComoPaga = (price: number | null | undefined) => (price ?? 0) > 0;

export const MENSAGEM_PAGA_SEM_VALOR = "Defina o valor da consulta (em Editar) antes de marcar como paga.";
export const MENSAGEM_PAGA_CANCELADA = "Consulta cancelada não recebe pagamento.";

/**
 * Por que esta consulta não pode ser marcada como paga (null = pode). A mesma
 * regra na Agenda, no servidor e na Luma. Desmarcar o pago é sempre livre: é como
 * se registra a devolução de uma consulta paga e depois cancelada.
 */
export function motivoParaNaoMarcarPaga(c: { status: string; price: number | null | undefined }): string | null {
  if (c.status === "cancelled") return MENSAGEM_PAGA_CANCELADA;
  if (!podeMarcarComoPaga(c.price)) return MENSAGEM_PAGA_SEM_VALOR;
  return null;
}

/** "3 de 11 consultas", ou "11 consultas" / "1 consulta" quando nada está filtrado. */
export function contagemDeConsultas(mostradas: number, total: number): string {
  const palavra = (n: number) => (n === 1 ? "consulta" : "consultas");
  return mostradas === total ? `${total} ${palavra(total)}` : `${mostradas} de ${total} ${palavra(total)}`;
}
