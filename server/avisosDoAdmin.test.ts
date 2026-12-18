/**
 * Avisos periódicos do admin (pedido de 17/12/2026): quando cada um cabe, pela hora de
 * Brasília, e o texto que vai ao Telegram (só números e o link, nunca nome ou e-mail).
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { avisosQueCabem, mesAnterior, textoDoVerificador, textoDosFeedbacks } from "./avisosDoAdmin";

/** "AAAA-MM-DD HH:MM" de Brasília (UTC-3) → instante. */
const br = (quando: string) => new Date(`${quando.replace(" ", "T")}:00-03:00`);

describe("quando cada aviso cabe", () => {
  it("o verificador da semana sai a partir de segunda às 9h e vale até domingo", () => {
    expect(avisosQueCabem(br("2026-12-14 08:59")).verificador).toBeNull();
    expect(avisosQueCabem(br("2026-12-14 09:00")).verificador).toBe("verificador:2026-12-14");
    expect(avisosQueCabem(br("2026-12-17 15:00")).verificador).toBe("verificador:2026-12-14");
    // Domingo 23h em Brasília já é segunda em UTC: continua a semana de 14/12.
    expect(avisosQueCabem(br("2026-12-20 23:00")).verificador).toBe("verificador:2026-12-14");
    // Semana que vira o ano.
    expect(avisosQueCabem(br("2027-01-01 10:00")).verificador).toBe("verificador:2026-12-28");
  });

  it("o lembrete dos feedbacks sai no dia 5 às 9h, com folga até o dia 10", () => {
    expect(avisosQueCabem(br("2027-01-04 23:00")).feedbacks).toBeNull();
    expect(avisosQueCabem(br("2027-01-05 08:59")).feedbacks).toBeNull();
    expect(avisosQueCabem(br("2027-01-05 09:00")).feedbacks).toBe("feedbacks:2027-01");
    expect(avisosQueCabem(br("2027-01-10 23:59")).feedbacks).toBe("feedbacks:2027-01");
    expect(avisosQueCabem(br("2027-01-11 00:00")).feedbacks).toBeNull();
    // 17/12, dia do deploy: não manda o lembrete de dezembro fora de hora.
    expect(avisosQueCabem(br("2026-12-17 10:00")).feedbacks).toBeNull();
  });

  it("o mês anterior vira o ano e começa à meia-noite de Brasília", () => {
    const mes = mesAnterior(br("2027-01-05 09:00"));
    expect(mes.nome).toBe("dezembro");
    expect(mes.inicio.toISOString()).toBe("2026-12-01T03:00:00.000Z");
    expect(mes.fim.toISOString()).toBe("2027-01-01T03:00:00.000Z");
  });
});

describe("texto do Telegram", () => {
  beforeEach(() => vi.stubEnv("APP_URL", "https://vozinterior.app.br"));
  afterEach(() => vi.unstubAllEnvs());

  it("o verificador diz o que é cada coisa, sem os ignorados, e só avisa quando sobra algo", () => {
    // O caso da primeira segunda (17/12/2026): 2 para resolver e 10 para olhar.
    const semana = [
      { regra: "consultas_sem_desfecho", nivel: "atencao", quantidade: 5, ignorado: false },
      { regra: "consultas_sem_desfecho", nivel: "atencao", quantidade: 6, ignorado: false },
      ...Array.from({ length: 5 }, () => ({ regra: "conta_sem_psicologa", nivel: "aviso", quantidade: 1, ignorado: false })),
      { regra: "chamadas_abertas", nivel: "aviso", quantidade: 2, ignorado: false },
      { regra: "chamadas_abertas", nivel: "aviso", quantidade: 1, ignorado: false },
      { regra: "chamadas_abertas", nivel: "aviso", quantidade: 1, ignorado: false },
      { regra: "convite_vencido", nivel: "aviso", quantidade: 1, ignorado: false },
      { regra: "paciente_sem_entrar", nivel: "aviso", quantidade: 1, ignorado: false },
    ] as const;
    expect(textoDoVerificador([...semana])).toBe(
      [
        "Verificador semanal do VozInterior",
        "Para resolver: 11 consultas passadas sem desfecho (2 psicólogas).",
        "Para olhar: 5 contas de paciente sem psicóloga; 4 videochamadas abertas; 1 convite vencido; 1 paciente com consulta sem entrar no app.",
        "Confira: https://vozinterior.app.br/solicitacoes",
      ].join("\n"),
    );
    // Ignorado não conta; sem nada para resolver, a linha some.
    const soOlhar = semana.map((a) => ({ ...a, ignorado: a.nivel === "atencao" || a.regra === "conta_sem_psicologa" }));
    expect(textoDoVerificador(soOlhar)).not.toMatch(/Para resolver|contas de paciente/);
    expect(textoDoVerificador(semana.map((a) => ({ ...a, ignorado: true })))).toBeNull();
    expect(textoDoVerificador([])).toBeNull();
  });

  it("o lembrete dos feedbacks diz quantos chegaram e quantos faltam ler", () => {
    expect(textoDosFeedbacks("novembro", 0, 0)).toBe(
      "Dia 5 no VozInterior: nenhum feedback das assinantes em novembro. https://vozinterior.app.br/feedbacks",
    );
    expect(textoDosFeedbacks("novembro", 1, 1)).toMatch(/Em novembro chegou 1; 1 ainda sem ler\. Abra: .*\/feedbacks$/);
    expect(textoDosFeedbacks("novembro", 3, 0)).toMatch(/chegaram 3; todos já lidos\./);
    expect(textoDosFeedbacks("novembro", 0, 2)).toMatch(/não chegou nenhum; 2 ainda sem ler\./);
  });

  it("o texto sai só de números: nenhum nome ou e-mail passa pelo Telegram", () => {
    const fonte = readFileSync(new URL("./avisosDoAdmin.ts", import.meta.url), "utf8");
    expect(fonte).toContain("enviarTelegram(texto)");
    // Do achado só entra o nível; do feedback, só a contagem.
    expect(fonte).not.toMatch(/\.(quem|email|problema|oQueFazer)\b|feedbacks\.texto/);
  });

  it("o ciclo de 15 minutos roda os avisos", () => {
    const fonte = readFileSync(new URL("./notifications.ts", import.meta.url), "utf8");
    const ciclo = fonte.slice(fonte.indexOf("export function rodarCicloDeNotificacoes"));
    expect(ciclo).toContain("rodarAvisosDoAdmin(");
  });
});
