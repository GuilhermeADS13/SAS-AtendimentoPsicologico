-- Feedback das assinantes e avisos periódicos do admin (pedido de 17/12/2026). Só
-- acrescenta; segura de reaplicar.

-- 1) O que a psicóloga manda pelo item "Feedback" do menu. O admin lê em /feedbacks e
--    marca como lido; apagar a conta apaga junto.
CREATE TABLE IF NOT EXISTS "feedbacks" (
  "id" serial PRIMARY KEY,
  "userId" integer NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "tipo" varchar(20) NOT NULL CHECK ("tipo" IN ('sugestao', 'problema', 'elogio')),
  "texto" text NOT NULL,
  "createdAt" timestamp with time zone NOT NULL DEFAULT now(),
  "lidoEm" timestamp with time zone
);
CREATE INDEX IF NOT EXISTS "feedbacks_userId" ON "feedbacks" ("userId");
CREATE INDEX IF NOT EXISTS "feedbacks_createdAt" ON "feedbacks" ("createdAt");

-- 2) Qual aviso periódico do admin (verificador da semana, feedbacks do mês) já saiu,
--    para um deploy no meio do dia não mandar de novo.
CREATE TABLE IF NOT EXISTS "avisosDoAdmin" (
  "chave" varchar(64) PRIMARY KEY,
  "enviadoEm" timestamp with time zone NOT NULL DEFAULT now()
);

-- Como as outras tabelas: a API pública do Supabase não lê nem escreve; só o servidor.
ALTER TABLE "feedbacks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "avisosDoAdmin" ENABLE ROW LEVEL SECURITY;
