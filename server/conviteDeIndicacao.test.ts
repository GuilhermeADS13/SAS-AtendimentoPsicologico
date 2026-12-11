/**
 * Convite para indicar no momento certo (shared/conviteDeIndicacao.ts, 11/12/2026).
 */
import { describe, expect, it } from "vitest";
import {
  CONVITE_DE_INDICACAO,
  INTERVALO_ENTRE_CONVITES_MS,
  MOMENTOS_DE_INDICACAO,
  deveConvidar,
  lerConvitesFeitos,
  registrarConvite,
} from "../shared/conviteDeIndicacao";

const DIA = 24 * 60 * 60 * 1000;

describe("convite para indicar no momento certo", () => {
  it("convida uma vez em cada momento", () => {
    const nenhum = lerConvitesFeitos(null);
    expect(deveConvidar(nenhum, "pix", 0)).toBe(true);
    const depoisDoPix = registrarConvite(nenhum, "pix", 0);
    expect(deveConvidar(depoisDoPix, "pix", 30 * DIA)).toBe(false);
    expect(deveConvidar(depoisDoPix, "videochamada", 30 * DIA)).toBe(true);
  });

  it("entre dois convites, pelo menos 3 dias; o momento que cai antes fica para a próxima vez", () => {
    const feitos = registrarConvite(lerConvitesFeitos(null), "receita-saude", 10 * DIA);
    expect(deveConvidar(feitos, "pix", 10 * DIA + DIA)).toBe(false);
    expect(deveConvidar(feitos, "pix", 10 * DIA + INTERVALO_ENTRE_CONVITES_MS)).toBe(true);
  });

  it("o guardado no navegador volta igual; lixo vale como nenhum convite", () => {
    const feitos = registrarConvite(registrarConvite(lerConvitesFeitos(null), "pix", 1), "videochamada", 2);
    expect(lerConvitesFeitos(JSON.stringify(feitos))).toEqual({ momentos: ["pix", "videochamada"], ultimoEm: 2 });
    expect(lerConvitesFeitos("{quebrado")).toEqual({ momentos: [], ultimoEm: null });
    expect(lerConvitesFeitos(JSON.stringify({ momentos: ["outro", "pix"], ultimoEm: "ontem" }))).toEqual({
      momentos: ["pix"],
      ultimoEm: null,
    });
  });

  it("cada momento tem pergunta própria e diz o prêmio da regra de indicação", () => {
    const titulos = MOMENTOS_DE_INDICACAO.map((m) => CONVITE_DE_INDICACAO[m].titulo);
    expect(new Set(titulos).size).toBe(MOMENTOS_DE_INDICACAO.length);
    for (const m of MOMENTOS_DE_INDICACAO) {
      expect(CONVITE_DE_INDICACAO[m].titulo).toMatch(/^Conhece colega que ainda .+\?$/);
      expect(CONVITE_DE_INDICACAO[m].texto).toContain("1 mês grátis");
    }
  });
});
