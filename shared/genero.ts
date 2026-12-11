/**
 * Como o sistema se refere a quem atende (QA de 09/12/2026, item 17): a psicóloga
 * escolhe no Perfil. Vazio = não informou, e o texto fica neutro ("Quem me atende").
 *
 * Do lado da profissional vale o gênero DELA (menu, Ajuda); do lado do paciente, o de
 * quem o atende (menu, convite, Luma). Nunca deduzir do nome.
 */
export const GENEROS = ["feminino", "masculino"] as const;
export type GeneroProfissional = (typeof GENEROS)[number];

export type PalavrasDoGenero = {
  /** Menu e título da tela de indicação (lado da profissional). */
  indique: string;
  /** Aba da Ajuda para quem atende. */
  souProfissional: string;
  /** Menu do paciente: a tela de quem o atende. */
  quemMeAtende: string;
  /** Botão do convite do paciente. */
  naoSouPaciente: string;
  /** Convite: o que o paciente ganha ao aceitar. */
  conversaCom: string;
  /** Convite: confirmação de "não sou paciente". */
  avisoDaRecusa: string;
  /** Tour do paciente, passo de quem o atende. */
  dadosDeQuemAtende: string;
  /** Videochamada do paciente, enquanto a conexão não fecha. */
  conectandoCom: string;
  /** Videochamada do paciente, antes de quem atende entrar na sala. */
  aguardandoEntrar: string;
};

export function palavrasDoGenero(genero: string | null | undefined): PalavrasDoGenero {
  if (genero === "feminino") {
    return {
      indique: "Indique uma colega",
      souProfissional: "Sou psicóloga",
      quemMeAtende: "Minha psicóloga",
      naoSouPaciente: "Não sou paciente dela",
      conversaCom: "conversa com ela",
      avisoDaRecusa: "Ela será avisada e o convite some.",
      dadosDeQuemAtende: "Aqui estão os dados da sua psicóloga, inclusive o contato para falar com ela fora do sistema.",
      conectandoCom: "Conectando com a psicóloga…",
      aguardandoEntrar: "Aguardando a psicóloga entrar…",
    };
  }
  if (genero === "masculino") {
    return {
      indique: "Indique um colega",
      souProfissional: "Sou psicólogo",
      quemMeAtende: "Meu psicólogo",
      naoSouPaciente: "Não sou paciente dele",
      conversaCom: "conversa com ele",
      avisoDaRecusa: "Ele será avisado e o convite some.",
      dadosDeQuemAtende: "Aqui estão os dados do seu psicólogo, inclusive o contato para falar com ele fora do sistema.",
      conectandoCom: "Conectando com o psicólogo…",
      aguardandoEntrar: "Aguardando o psicólogo entrar…",
    };
  }
  return {
    indique: "Indique colegas",
    souProfissional: "Sou profissional",
    quemMeAtende: "Quem me atende",
    naoSouPaciente: "Não sou paciente",
    conversaCom: "conversa com quem te atende",
    avisoDaRecusa: "Quem te cadastrou recebe o aviso e o convite some.",
    dadosDeQuemAtende: "Aqui estão os dados de quem te atende, inclusive o contato fora do sistema.",
    conectandoCom: "Conectando com quem te atende…",
    aguardandoEntrar: "Aguardando quem te atende entrar…",
  };
}
