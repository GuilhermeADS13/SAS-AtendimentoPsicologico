import { describe, expect, it } from "vitest";
import {
  aguardandoDesfecho,
  avisaCancelamento,
  contaComoAReceber,
  contagemDeConsultas,
  horarioJaPassou,
  jaComecou,
  MENSAGEM_PAGA_CANCELADA,
  MENSAGEM_PAGA_SEM_VALOR,
  motivoParaNaoMarcarPaga,
  pagamentoNaAgenda,
  podeMarcarComoPaga,
  resumoAReceber,
  salaEncerrada,
} from "../shared/situacaoDaConsulta";
import { mudancaDeSituacaoPermitida } from "./ai/clinical-tools";
import { montarRelatorioDeGestao } from "./relatorioDeGestao";
import { salaDisponivel } from "./roomAccess";

const agora = new Date("2026-12-07T15:00:00-03:00");
const HORA = 3_600_000;
const DIA = 24 * HORA;
const em = (deltaMs: number) => new Date(agora.getTime() + deltaMs);

type C = { patientId: number; scheduledAt: Date; duration: number; status: string; price: number | null; paid: boolean; confirmedAt: null };
const consulta = (mudancas: Partial<C> = {}): C => ({
  patientId: 1,
  scheduledAt: em(-10 * DIA),
  duration: 60,
  status: "scheduled",
  price: 1000,
  paid: false,
  confirmedAt: null,
  ...mudancas,
});

describe("consulta que passou sem desfecho (relatório de 07/12/2026)", () => {
  it("agendada que já passou do fim e da folga: aguardando desfecho, sala fechada", () => {
    const c = consulta({ scheduledAt: em(-10 * DIA) });
    expect(aguardandoDesfecho(c, agora)).toBe(true);
    expect(salaEncerrada(c, agora)).toBe(true);
    expect(salaDisponivel(c, "patient", agora)).toBe(false);
  });

  it("futura, em andamento ou dentro da folga de 2 h: ainda é agendada", () => {
    expect(aguardandoDesfecho(consulta({ scheduledAt: em(DIA) }), agora)).toBe(false);
    expect(aguardandoDesfecho(consulta({ scheduledAt: em(-30 * 60_000) }), agora)).toBe(false);
    // Terminou há 1h59 (60 min de sessão + folga de 2 h): o paciente ainda entra.
    const quaseFechando = consulta({ scheduledAt: em(-(HORA + 119 * 60_000)) });
    expect(aguardandoDesfecho(quaseFechando, agora)).toBe(false);
    expect(salaDisponivel(quaseFechando, "patient", agora)).toBe(true);
  });

  it("com desfecho registrado não está aguardando, por mais antiga que seja", () => {
    for (const status of ["completed", "no_show", "cancelled"]) {
      expect(aguardandoDesfecho(consulta({ status }), agora)).toBe(false);
    }
  });

  it("e-mail de cancelamento só para consulta que ainda não passou", () => {
    expect(avisaCancelamento(consulta({ scheduledAt: em(2 * DIA) }), agora)).toBe(true);
    expect(avisaCancelamento(consulta({ scheduledAt: em(-30 * 60_000) }), agora)).toBe(true); // em andamento
    expect(avisaCancelamento(consulta({ scheduledAt: em(-10 * DIA) }), agora)).toBe(false); // registro do desfecho
  });

  it("confirmar presença só antes do horário", () => {
    expect(jaComecou(consulta({ scheduledAt: em(HORA) }), agora)).toBe(false);
    expect(jaComecou(consulta({ scheduledAt: em(0) }), agora)).toBe(true);
    expect(jaComecou(consulta({ scheduledAt: em(-10 * DIA) }), agora)).toBe(true);
  });
});

describe("a receber: Início, Financeiro e relatório usam o mesmo número", () => {
  // O caso relatado: duas consultas de R$ 10 que passaram e seguem "Agendado".
  // O Início dizia R$ 0,00 ("Tudo em dia") e o Financeiro R$ 20,00.
  const consultas = [
    consulta({ patientId: 1, scheduledAt: em(-45 * DIA) }),
    consulta({ patientId: 2, scheduledAt: em(-8 * DIA) }),
    // Não entram:
    consulta({ patientId: 3, scheduledAt: em(3 * DIA), price: 15000 }), // futura: ainda não é dívida
    consulta({ patientId: 3, status: "cancelled", price: 15000 }), // cancelada
    consulta({ patientId: 3, status: "no_show", price: 15000 }), // falta
    consulta({ patientId: 3, status: "completed", price: 15000, paid: true }), // paga
    consulta({ patientId: 3, status: "completed", price: null }), // sem valor
    consulta({ patientId: 3, status: "cancelled", price: null, paid: true }), // dado antigo: cancelada sem valor "paga"
  ];

  it("só as que já começaram, com valor, sem pagamento, nem canceladas nem falta", () => {
    expect(consultas.filter((c) => contaComoAReceber(c, agora))).toHaveLength(2);
  });

  it("o total explica quantas ainda estão sem desfecho", () => {
    expect(resumoAReceber(consultas, agora)).toEqual({ totalCentavos: 2000, consultas: 2, semDesfecho: 2 });
  });

  it("o 'devendo' do relatório (base do Financeiro) bate com o Início", () => {
    const pacientes = [1, 2, 3].map((id) => ({ id, nome: `Paciente ${id}`, status: "active", createdAt: em(-300 * DIA) }));
    const r = montarRelatorioDeGestao(consultas, pacientes, agora);
    expect(r.totalDevido).toBe(resumoAReceber(consultas, agora).totalCentavos);
    expect(r.inadimplentes.map((i) => i.nome).sort()).toEqual(["Paciente 1", "Paciente 2"]);
  });

  it("sessão em andamento já é cobrável, mas ainda não está 'sem desfecho' (mesma regra do filtro da Agenda)", () => {
    const emAndamento = [consulta({ scheduledAt: em(-20 * 60_000) })];
    expect(resumoAReceber(emAndamento, agora)).toEqual({ totalCentavos: 1000, consultas: 1, semDesfecho: 0 });
  });

  it("realizada e não paga entra, e não é contada como sem desfecho", () => {
    const lista = [consulta({ status: "completed", price: 8000 }), consulta({ price: 1000 })];
    expect(resumoAReceber(lista, agora)).toEqual({ totalCentavos: 9000, consultas: 2, semDesfecho: 1 });
  });
});

describe("selo de pagamento na Agenda", () => {
  it("cancelada ou falta sem pagamento não aparece como pendente", () => {
    expect(pagamentoNaAgenda({ status: "cancelled", price: 1000, paid: false })).toBe("cancelada");
    expect(pagamentoNaAgenda({ status: "no_show", price: 1000, paid: false })).toBe("nao_cobrada");
    expect(pagamentoNaAgenda({ status: "scheduled", price: 1000, paid: false })).toBe("pendente");
    expect(pagamentoNaAgenda({ status: "completed", price: 1000, paid: true })).toBe("pago");
  });

  it("sem valor não tem o que marcar; o 'Pago' sem valor que já existe pode ser desfeito", () => {
    expect(pagamentoNaAgenda({ status: "completed", price: null, paid: false })).toBe("sem_valor");
    expect(pagamentoNaAgenda({ status: "completed", price: null, paid: true })).toBe("pago_sem_valor");
  });

  /** QA de 09/12/2026: cancelada seguia com "registrar pagamento" e "Desfazer pago". */
  it("cancelada não recebe pagamento; a paga antes de cancelar só registra a devolução", () => {
    expect(pagamentoNaAgenda({ status: "cancelled", price: null, paid: false })).toBe("cancelada");
    expect(pagamentoNaAgenda({ status: "cancelled", price: 1000, paid: true })).toBe("cancelada_paga");
    expect(pagamentoNaAgenda({ status: "cancelled", price: null, paid: true })).toBe("cancelada_paga");
    expect(motivoParaNaoMarcarPaga({ status: "cancelled", price: 1000 })).toBe(MENSAGEM_PAGA_CANCELADA);
    expect(motivoParaNaoMarcarPaga({ status: "completed", price: null })).toBe(MENSAGEM_PAGA_SEM_VALOR);
    expect(motivoParaNaoMarcarPaga({ status: "no_show", price: 1000 })).toBeNull();
    expect(motivoParaNaoMarcarPaga({ status: "completed", price: 1000 })).toBeNull();
  });

  it("o servidor só marca como paga a consulta que tem valor", () => {
    expect(podeMarcarComoPaga(null)).toBe(false);
    expect(podeMarcarComoPaga(undefined)).toBe(false);
    expect(podeMarcarComoPaga(0)).toBe(false);
    expect(podeMarcarComoPaga(1000)).toBe(true);
  });
});

describe("mudança de situação da consulta (auditoria de 07/12/2026, item 3)", () => {
  it("agendada vira realizada ou cancelada; falta só depois do horário", () => {
    expect(mudancaDeSituacaoPermitida("scheduled", "completed", em(-HORA), agora)).toBeNull();
    expect(mudancaDeSituacaoPermitida("scheduled", "cancelled", em(DIA), agora)).toBeNull();
    expect(mudancaDeSituacaoPermitida("scheduled", "no_show", em(-HORA), agora)).toBeNull();
    expect(mudancaDeSituacaoPermitida("scheduled", "no_show", em(DIA), agora)).toMatch(/depois do horário/);
  });

  it("realizada ou falta só voltam para agendada (desfazer)", () => {
    expect(mudancaDeSituacaoPermitida("completed", "scheduled", em(-HORA), agora)).toBeNull();
    expect(mudancaDeSituacaoPermitida("no_show", "scheduled", em(-HORA), agora)).toBeNull();
    expect(mudancaDeSituacaoPermitida("completed", "no_show", em(-HORA), agora)).toMatch(/Desfaça/);
    expect(mudancaDeSituacaoPermitida("no_show", "cancelled", em(-HORA), agora)).toMatch(/Desfaça/);
  });

  it("cancelada não volta a valer", () => {
    for (const para of ["scheduled", "completed", "no_show"] as const) {
      expect(mudancaDeSituacaoPermitida("cancelled", para, em(DIA), agora)).toMatch(/não volta a valer/);
    }
  });

  it("marcar a mesma situação de novo não é erro", () => {
    expect(mudancaDeSituacaoPermitida("cancelled", "cancelled", em(DIA), agora)).toBeNull();
  });
});

describe("consulta nova com horário que já passou (item 18)", () => {
  it("até 15 min atrás ainda conta como agora; antes disso, já passou", () => {
    expect(horarioJaPassou(em(HORA), agora)).toBe(false);
    expect(horarioJaPassou(em(-10 * 60_000), agora)).toBe(false);
    expect(horarioJaPassou(em(-20 * 60_000), agora)).toBe(true);
  });
});

// QA de 09/12/2026: "11 de 11 consulta(s)".
describe("contagem de consultas na Agenda", () => {
  it("sem filtro, só o total, no singular ou no plural", () => {
    expect(contagemDeConsultas(11, 11)).toBe("11 consultas");
    expect(contagemDeConsultas(1, 1)).toBe("1 consulta");
    expect(contagemDeConsultas(0, 0)).toBe("0 consultas");
  });

  it("filtrado, mostra quantas de quantas", () => {
    expect(contagemDeConsultas(3, 11)).toBe("3 de 11 consultas");
    expect(contagemDeConsultas(0, 1)).toBe("0 de 1 consulta");
  });
});
