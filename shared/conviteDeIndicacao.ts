/**
 * Convite para indicar no momento certo (11/12/2026, plano de captação, seção 4).
 *
 * O "Indique" só aparecia no menu. Agora o convite aparece uma vez em cada momento em
 * que ela sente o valor do sistema: o arquivo do Receita Saúde baixado, um Pix
 * confirmado e uma sessão por vídeo de pelo menos 15 minutos (chamada de teste não
 * conta). Um convite por vez: entre dois, pelo menos 3 dias; o momento que cair nesse
 * intervalo fica para a próxima vez que acontecer. A regra do prêmio é a de
 * shared/indicacao.ts: quando quem foi indicado assina, as duas contas ganham 1 mês.
 */

export const MOMENTOS_DE_INDICACAO = ["receita-saude", "pix", "videochamada"] as const;
export type MomentoDeIndicacao = (typeof MOMENTOS_DE_INDICACAO)[number];

export type ConvitesFeitos = { momentos: MomentoDeIndicacao[]; ultimoEm: number | null };

export const INTERVALO_ENTRE_CONVITES_MS = 3 * 24 * 60 * 60 * 1000;
export const SESSAO_MINIMA_PARA_CONVITE_S = 15 * 60;

const NENHUM: ConvitesFeitos = { momentos: [], ultimoEm: null };

/** O que ficou guardado no navegador; qualquer coisa estranha vale como "nenhum convite". */
export function lerConvitesFeitos(salvo: string | null): ConvitesFeitos {
  if (!salvo) return NENHUM;
  try {
    const v = JSON.parse(salvo) as { momentos?: unknown; ultimoEm?: unknown };
    const momentos = Array.isArray(v.momentos)
      ? v.momentos.filter((m): m is MomentoDeIndicacao => MOMENTOS_DE_INDICACAO.includes(m as MomentoDeIndicacao))
      : [];
    const ultimoEm = typeof v.ultimoEm === "number" && Number.isFinite(v.ultimoEm) ? v.ultimoEm : null;
    return { momentos, ultimoEm };
  } catch {
    return NENHUM;
  }
}

export function deveConvidar(feitos: ConvitesFeitos, momento: MomentoDeIndicacao, agora: number): boolean {
  if (feitos.momentos.includes(momento)) return false;
  return feitos.ultimoEm === null || agora - feitos.ultimoEm >= INTERVALO_ENTRE_CONVITES_MS;
}

export function registrarConvite(feitos: ConvitesFeitos, momento: MomentoDeIndicacao, agora: number): ConvitesFeitos {
  return { momentos: [...feitos.momentos, momento], ultimoEm: agora };
}

const PREMIO = "Indique o VozInterior: quando quem você indicar assinar, vocês ganham 1 mês grátis cada.";

/** O texto do convite: a pergunta liga o que ela acabou de fazer a quem ainda faz na mão. */
export const CONVITE_DE_INDICACAO: Record<MomentoDeIndicacao, { titulo: string; texto: string }> = {
  "receita-saude": { titulo: "Conhece colega que ainda emite recibo por recibo?", texto: PREMIO },
  pix: { titulo: "Conhece colega que ainda cobra sessão por mensagem?", texto: PREMIO },
  videochamada: { titulo: "Conhece colega que ainda manda link de chamada a cada sessão?", texto: PREMIO },
};
