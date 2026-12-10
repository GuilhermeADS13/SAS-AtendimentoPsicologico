import { trpc } from "@/lib/trpc";
import { useRole } from "@/hooks/useRole";
import { palavrasDoGenero } from "@shared/genero";

/**
 * Palavras com gênero para a conta logada (shared/genero.ts): a psicóloga usa o que
 * escolheu no Perfil; o paciente, o de quem o atende. Sem conta ou sem escolha, o
 * texto fica neutro. As duas consultas já são feitas por outras telas (mesmo cache).
 */
export function usePalavrasDaConta() {
  const { user, isTherapist, isPatient } = useRole();
  const minha = trpc.therapists.me.useQuery(undefined, { enabled: isTherapist, staleTime: 5 * 60_000 });
  const deQuemMeAtende = trpc.me.therapist.useQuery(undefined, { enabled: isPatient, staleTime: 5 * 60_000 });
  const genero = !user ? null : isTherapist ? minha.data?.genero : deQuemMeAtende.data?.genero;
  return palavrasDoGenero(genero);
}
