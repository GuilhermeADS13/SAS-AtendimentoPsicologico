import { Button } from "@/components/ui/button";
import { LogoLockup } from "@/components/Logo";
import { ArrowLeft, LifeBuoy } from "lucide-react";
import { Link } from "wouter";
import { useRole } from "@/hooks/useRole";

/**
 * Endereço que não existe. Antes era a tela padrão do modelo do Manus, em inglês e
 * com um alerta vermelho: para quem chega por um link quebrado da bio, parecia que
 * o sistema tinha caído. O servidor responde 404 de verdade (server/_core/vite.ts).
 */
export default function NotFound() {
  // Logado, "/" manda para o painel: o botão diz isso e já leva direto (QA de 09/12/2026).
  const { user, isTherapist } = useRole();
  const voltar = !user
    ? { href: "/", rotulo: "Ir para a página inicial" }
    : isTherapist
      ? { href: "/dashboard", rotulo: "Voltar ao Início" }
      : { href: "/consultas", rotulo: "Ir para Minhas consultas" };
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <header className="border-b border-border">
        <div className="mx-auto flex h-16 max-w-5xl items-center px-4">
          <Link href="/" aria-label="Página inicial">
            <LogoLockup markClassName="w-8 h-8" />
          </Link>
        </div>
      </header>
      <main className="flex flex-1 items-center justify-center px-4 py-16">
        <div className="max-w-md space-y-5 text-center">
          <p className="text-sm font-semibold uppercase tracking-wider text-primary">Erro 404</p>
          <h1 className="text-3xl font-bold tracking-tight text-foreground text-balance">
            Não encontramos esta página
          </h1>
          <p className="text-muted-foreground text-pretty">
            O endereço pode ter sido digitado errado ou a página mudou de lugar.
          </p>
          <div className="flex flex-col justify-center gap-3 pt-2 sm:flex-row">
            <Button asChild>
              <Link href={voltar.href}>
                <ArrowLeft className="mr-2 h-4 w-4" />
                {voltar.rotulo}
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/ajuda">
                <LifeBuoy className="mr-2 h-4 w-4" />
                Ver a ajuda
              </Link>
            </Button>
          </div>
        </div>
      </main>
    </div>
  );
}
