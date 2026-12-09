-- Aceite do vínculo (auditoria de 07/12/2026, item 5): a ficha que a psicóloga
-- cadastra pelo e-mail só se liga à conta quando o paciente aceita. Ficam as datas
-- do aceite e da recusa (ou do fim do vínculo pedido pelo paciente).
-- Só acrescenta; segura de reaplicar.
ALTER TABLE "patients" ADD COLUMN IF NOT EXISTS "vinculoAceitoEm" timestamp with time zone;
ALTER TABLE "patients" ADD COLUMN IF NOT EXISTS "vinculoRecusadoEm" timestamp with time zone;
