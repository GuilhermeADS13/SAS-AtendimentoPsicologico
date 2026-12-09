/**
 * Textos de "Remover" (aparelho confirmado por código) e "Sair" (login aberto do
 * paciente) em Configurações. O aparelho em uso avisa ANTES do clique o que vai
 * acontecer, e a confirmação diz a consequência no próprio botão (QA de 09/12/2026:
 * o "Remover" do aparelho atual parecia igual aos outros).
 */

export function remocaoDoAparelho(a: { nome: string; esteAparelho: boolean }) {
  return a.esteAparelho
    ? {
        botao: "Remover este",
        aviso: "Se remover este, o sistema pede um código novo agora.",
        titulo: "Remover este aparelho?",
        descricao:
          "É o aparelho que você está usando agora. Ao remover, a tela recarrega e pede um código novo, enviado para o seu e-mail, para você continuar.",
        confirmar: "Remover e pedir o código",
      }
    : {
        botao: "Remover",
        aviso: null,
        titulo: `Remover ${a.nome}?`,
        descricao: "Quem estiver nesse aparelho vai precisar de um código novo, enviado para o seu e-mail, para continuar.",
        confirmar: "Remover",
      };
}

export function saidaDaSessao(s: { nome: string; estaSessao: boolean }) {
  return s.estaSessao
    ? {
        botao: "Sair deste",
        aviso: "Se sair deste, você sai da conta agora.",
        titulo: "Sair deste aparelho?",
        descricao: "É o aparelho que você está usando agora: você sai da conta em seguida e precisa entrar de novo com a senha.",
        confirmar: "Sair da conta agora",
      }
    : {
        botao: "Sair",
        aviso: null,
        titulo: `Sair do ${s.nome}?`,
        descricao: "Esse aparelho sai da sua conta em até 1 hora e, para voltar, vai precisar entrar de novo.",
        confirmar: "Sair",
      };
}
