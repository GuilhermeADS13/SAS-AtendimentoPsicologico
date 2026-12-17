-- Envio de convite sobrevive à ficha (code review de 17/12/2026): com ON DELETE CASCADE,
-- apagar a ficha apagava junto o registro de cada "Enviar convite por e-mail", e
-- cadastrar, convidar, apagar e cadastrar de novo zerava os limites de envio (que
-- contam por e-mail e por psicóloga). Com SET NULL o envio fica e continua contando;
-- o servidor já apaga os envios com mais de 48 h. Segura de reaplicar.
ALTER TABLE "convitesEnviados" DROP CONSTRAINT IF EXISTS "convitesEnviados_patientId_fkey";
ALTER TABLE "convitesEnviados"
  ADD CONSTRAINT "convitesEnviados_patientId_fkey"
  FOREIGN KEY ("patientId") REFERENCES "patients"("id") ON DELETE SET NULL;
