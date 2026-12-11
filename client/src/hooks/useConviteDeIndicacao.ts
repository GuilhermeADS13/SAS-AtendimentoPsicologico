import { useLocation } from "wouter";
import { toast } from "sonner";
import { useAuth } from "@/_core/hooks/useAuth";
import { emDemonstracao } from "@/lib/demonstracao";
import {
  CONVITE_DE_INDICACAO,
  deveConvidar,
  lerConvitesFeitos,
  registrarConvite,
  type MomentoDeIndicacao,
} from "@shared/conviteDeIndicacao";

/** Por conta: no mesmo navegador, duas contas não dividem os convites. */
const chave = (userId: number) => `vozinterior:convites-de-indicacao:${userId}`;

/**
 * Convida a indicar uma colega no momento certo (shared/conviteDeIndicacao.ts).
 * Devolve a função que cada tela chama quando o momento acontece. Não convida na
 * demonstração nem sem armazenamento (janela anônima), onde o convite se repetiria.
 */
export function useConviteDeIndicacao(): (momento: MomentoDeIndicacao) => void {
  const { user } = useAuth();
  const [, setLocation] = useLocation();
  return (momento) => {
    if (!user || emDemonstracao()) return;
    const agora = Date.now();
    try {
      const feitos = lerConvitesFeitos(localStorage.getItem(chave(user.id)));
      if (!deveConvidar(feitos, momento, agora)) return;
      localStorage.setItem(chave(user.id), JSON.stringify(registrarConvite(feitos, momento, agora)));
    } catch {
      return;
    }
    const convite = CONVITE_DE_INDICACAO[momento];
    toast(convite.titulo, {
      description: convite.texto,
      duration: 15_000,
      action: { label: "Indicar", onClick: () => setLocation("/indique") },
    });
  };
}
