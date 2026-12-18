/**
 * Feedback das assinantes (pedido de 17/12/2026): a psicóloga manda pelo item
 * "Feedback" do menu, o admin lê em /feedbacks e recebe no dia 5 o lembrete do mês
 * (server/avisosDoAdmin.ts).
 */
export const TIPOS_DE_FEEDBACK = ["sugestao", "problema", "elogio"] as const;
export type TipoDeFeedback = (typeof TIPOS_DE_FEEDBACK)[number];

export const ROTULO_DO_TIPO: Record<TipoDeFeedback, string> = {
  sugestao: "Sugestão",
  problema: "Problema",
  elogio: "Elogio",
};

export const TEXTO_DO_FEEDBACK_MIN = 5;
export const TEXTO_DO_FEEDBACK_MAX = 2000;
/** Por conta, nas últimas 24 h: segura clique repetido sem atrapalhar quem tem muito a dizer. */
export const FEEDBACKS_POR_DIA = 5;
