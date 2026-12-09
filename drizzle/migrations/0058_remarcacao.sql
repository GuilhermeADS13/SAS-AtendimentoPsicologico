-- Auditoria de 07/12/2026, item 4 (2026-12-09): remarcar vira um EVENTO com data.
-- O lembrete era deduplicado por consulta: remarcada, a consulta não ganhava lembrete
-- do horário novo. Agora o lembrete vale para o horário atual (criado depois de
-- remarcadaEm), e a remarcação tem aviso próprio ao paciente. O cancelamento repetido
-- deixou de existir: consulta cancelada não volta a valer (regra no servidor).
-- Só acrescenta; segura de reaplicar.
ALTER TABLE "appointments" ADD COLUMN IF NOT EXISTS "remarcadaEm" timestamp with time zone;
ALTER TYPE "notification_type" ADD VALUE IF NOT EXISTS 'appointment_rescheduled';
