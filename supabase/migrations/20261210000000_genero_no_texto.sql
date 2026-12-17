-- Como o sistema se refere a quem atende (QA de 09/12/2026, item 17): a psicóloga
-- escolhe no Perfil ("feminino" ou "masculino"); nulo = não informou, texto neutro.
-- Ver shared/genero.ts. Só acrescenta; segura de reaplicar.
ALTER TABLE "therapists" ADD COLUMN IF NOT EXISTS "genero" varchar(10);
