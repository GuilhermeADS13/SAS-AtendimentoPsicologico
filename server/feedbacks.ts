/**
 * Feedback das assinantes (pedido de 17/12/2026, regras em shared/feedback.ts): a
 * psicóloga manda pelo item "Feedback" do menu; o admin lê em /feedbacks e marca como
 * lido. No dia 5 o admin recebe o lembrete do mês no Telegram (server/avisosDoAdmin.ts).
 */
import { TRPCError } from "@trpc/server";
import { and, count, desc, eq, gt } from "drizzle-orm";
import { z } from "zod";
import { feedbacks, users } from "../drizzle/schema";
import { FEEDBACKS_POR_DIA, TEXTO_DO_FEEDBACK_MAX, TEXTO_DO_FEEDBACK_MIN, TIPOS_DE_FEEDBACK } from "../shared/feedback";
import { getDb } from "./db";
import { adminProcedure, router, therapistProcedure } from "./_core/trpc";

async function banco() {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  return db;
}

export const feedbacksRouter = router({
  enviar: therapistProcedure
    .input(
      z.object({
        tipo: z.enum(TIPOS_DE_FEEDBACK),
        texto: z
          .string()
          .trim()
          .min(TEXTO_DO_FEEDBACK_MIN, "Conte um pouco mais, em pelo menos uma frase.")
          .max(TEXTO_DO_FEEDBACK_MAX, `O texto passou de ${TEXTO_DO_FEEDBACK_MAX} caracteres. Divida em duas mensagens.`),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await banco();
      const [hoje] = await db
        .select({ n: count() })
        .from(feedbacks)
        .where(and(eq(feedbacks.userId, ctx.user.id), gt(feedbacks.createdAt, new Date(Date.now() - 24 * 60 * 60 * 1000))));
      if ((hoje?.n ?? 0) >= FEEDBACKS_POR_DIA) {
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message: `Você já mandou ${FEEDBACKS_POR_DIA} feedbacks hoje. Amanhã dá para mandar mais.`,
        });
      }
      await db.insert(feedbacks).values({ userId: ctx.user.id, tipo: input.tipo, texto: input.texto });
      return { success: true } as const;
    }),

  /** Todos, do mais novo ao mais antigo, com quem mandou. */
  listar: adminProcedure.query(async () => {
    const db = await getDb();
    if (!db) return [];
    return db
      .select({
        id: feedbacks.id,
        tipo: feedbacks.tipo,
        texto: feedbacks.texto,
        createdAt: feedbacks.createdAt,
        lidoEm: feedbacks.lidoEm,
        nome: users.name,
        email: users.email,
      })
      .from(feedbacks)
      .innerJoin(users, eq(users.id, feedbacks.userId))
      .orderBy(desc(feedbacks.createdAt));
  }),

  marcarLido: adminProcedure
    .input(z.object({ id: z.number().int().positive(), lido: z.boolean() }))
    .mutation(async ({ input }) => {
      const db = await banco();
      await db
        .update(feedbacks)
        .set({ lidoEm: input.lido ? new Date() : null })
        .where(eq(feedbacks.id, input.id));
      return { success: true } as const;
    }),
});
