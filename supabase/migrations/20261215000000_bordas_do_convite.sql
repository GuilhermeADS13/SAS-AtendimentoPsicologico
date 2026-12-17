-- Bordas do convite do paciente (revisão de segurança de 15/12/2026). Só acrescenta;
-- segura de reaplicar.

-- 1) A recusa fica presa ao E-MAIL, por psicóloga. Antes ela morava só na ficha
--    ("vinculoRecusadoEm") e trocar o e-mail da ficha A→B→A, ou excluir e cadastrar
--    de novo, fazia o convite voltar para quem disse "Não sou paciente dela".
CREATE TABLE IF NOT EXISTS "recusasDeConvite" (
  "therapistId" integer NOT NULL REFERENCES "therapists"("id") ON DELETE CASCADE,
  "email" varchar(320) NOT NULL,
  "recusadoEm" timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY ("therapistId", "email")
);

-- As recusas que já existem (a ficha recusada ainda tem o e-mail que recusou: a troca
-- de e-mail apagava a marca).
INSERT INTO "recusasDeConvite" ("therapistId", "email", "recusadoEm")
SELECT "therapistId", lower(trim("email")), min("vinculoRecusadoEm")
FROM "patients"
WHERE "vinculoRecusadoEm" IS NOT NULL AND trim("email") <> ''
GROUP BY "therapistId", lower(trim("email"))
ON CONFLICT DO NOTHING;

-- 2) Envios do "Enviar convite por e-mail": o limite antes ficava na memória e zerava a
--    cada deploy. Só as últimas 48 h interessam (o servidor apaga o resto a cada envio).
CREATE TABLE IF NOT EXISTS "convitesEnviados" (
  "id" serial PRIMARY KEY,
  "therapistId" integer NOT NULL REFERENCES "therapists"("id") ON DELETE CASCADE,
  "patientId" integer REFERENCES "patients"("id") ON DELETE CASCADE,
  "email" varchar(320) NOT NULL,
  "enviadoEm" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "convitesEnviados_enviadoEm" ON "convitesEnviados" ("enviadoEm");

-- Como as outras tabelas: a API pública do Supabase não lê nem escreve; só o servidor.
ALTER TABLE "recusasDeConvite" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "convitesEnviados" ENABLE ROW LEVEL SECURITY;
