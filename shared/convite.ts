/**
 * Prazo do convite ao paciente (auditoria de 14/12/2026): a ficha que espera ele
 * criar a conta não vale para sempre. Vale 30 dias contados da última renovação
 * ("Enviar convite por e-mail" ou troca do e-mail da ficha) ou, sem renovação, da
 * criação da ficha. Vencido, some da conta do paciente até a psicóloga renovar.
 */
export const PRAZO_DO_CONVITE_DIAS = 30;
const PRAZO_MS = PRAZO_DO_CONVITE_DIAS * 24 * 60 * 60 * 1000;

export function conviteVenceEm(ficha: { conviteRenovadoEm?: Date | string | null; createdAt: Date | string }): Date {
  return new Date(new Date(ficha.conviteRenovadoEm ?? ficha.createdAt).getTime() + PRAZO_MS);
}

/** Convites criados ou renovados depois deste momento ainda valem. */
export function inicioDosConvitesValidos(agora: Date = new Date()): Date {
  return new Date(agora.getTime() - PRAZO_MS);
}
