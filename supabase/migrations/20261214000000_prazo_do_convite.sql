-- Prazo do convite (auditoria de 14/12/2026): a ficha que espera o paciente criar a
-- conta não vale para sempre. O convite vale 30 dias contados desta data, ou da
-- criação da ficha quando ela é nula; "Enviar convite por e-mail" e a troca do
-- e-mail da ficha renovam. Só acrescenta; segura de reaplicar.
ALTER TABLE "patients" ADD COLUMN IF NOT EXISTS "conviteRenovadoEm" timestamp with time zone;
