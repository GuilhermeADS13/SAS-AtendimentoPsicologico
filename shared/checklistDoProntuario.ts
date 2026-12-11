/**
 * Checklist grátis "Seu prontuário está em dia?" (/prontuario-em-dia, 11/12/2026).
 *
 * Cada item resume um ponto da Resolução CFP nº 001/2009 (registro documental) e diz
 * onde ele está escrito. Nada além do que a resolução diz: o texto foi conferido no
 * original em 11/12/2026, e a Resolução CFP nº 005/2025 (estágio) ainda remete a ela
 * como a norma do prontuário.
 */

export type RespostaDoChecklist = "sim" | "nao" | "nao-se-aplica";

export type ItemDoChecklist = {
  id: string;
  pergunta: string;
  /** Onde está na Resolução CFP nº 001/2009. */
  onde: string;
  /** O que a resolução pede, em poucas palavras. */
  regra: string;
  /** Rótulo da opção "não se aplica"; sem ele, o item vale para todo mundo. */
  naoSeAplica?: string;
};

export const ITENS_DO_CHECKLIST: readonly ItemDoChecklist[] = [
  {
    id: "identificacao",
    pergunta: "Cada prontuário tem a identificação de quem você atende (ou da instituição)?",
    onde: "art. 2º, I",
    regra: "O registro traz a identificação do usuário ou da instituição.",
  },
  {
    id: "demanda",
    pergunta: "Você registrou a avaliação da demanda e os objetivos do trabalho?",
    onde: "art. 2º, II",
    regra: "Avaliação de demanda e definição dos objetivos do trabalho fazem parte do registro.",
  },
  {
    id: "evolucao",
    pergunta: "A evolução de cada atendimento está registrada, com os procedimentos que você usou?",
    onde: "art. 2º, III",
    regra:
      "A evolução fica registrada de modo a permitir conhecer e acompanhar o trabalho, com os procedimentos técnico-científicos adotados.",
  },
  {
    id: "encerramento",
    pergunta: "Quando um atendimento termina ou é encaminhado, isso fica registrado?",
    onde: "art. 2º, IV",
    regra: "O encaminhamento ou o encerramento fica registrado.",
  },
  {
    id: "instrumentos",
    pergunta: "Os resultados de testes e outros instrumentos de avaliação ficam numa pasta que só você acessa?",
    onde: "art. 2º, V",
    regra: "Documentos resultantes de instrumentos de avaliação psicológica ficam em pasta de acesso exclusivo da psicóloga.",
    naoSeAplica: "Não uso testes",
  },
  {
    id: "copias",
    pergunta: "Você guarda cópia das declarações, atestados e relatórios que emite, com a data, a finalidade e para quem foi?",
    onde: "art. 2º, VI",
    regra: "Cópias dos documentos que você produz para o usuário ou a instituição ficam arquivadas, com data de emissão, finalidade e destinatário.",
    naoSeAplica: "Nunca emiti",
  },
  {
    id: "atualizado",
    pergunta: "O registro fica sempre atualizado e organizado?",
    onde: "art. 1º, § 2º",
    regra: "O registro é mantido permanentemente atualizado e organizado por quem acompanha o atendimento.",
  },
  {
    id: "guarda",
    pergunta: "Você guarda os registros por pelo menos 5 anos?",
    onde: "art. 4º, § 1º",
    regra: "A guarda é de no mínimo 5 anos, e pode ser maior nos casos previstos em lei ou por determinação judicial.",
  },
  {
    id: "sigilo",
    pergunta: "Os registros ficam num lugar que garante sigilo e privacidade?",
    onde: "art. 4º, § 2º",
    regra: "O registro fica em local que garanta sigilo e privacidade, à disposição dos Conselhos de Psicologia para orientação e fiscalização.",
  },
  {
    id: "acesso",
    pergunta: "Se o paciente ou o responsável legal pedir, você consegue dar acesso a tudo o que está no prontuário?",
    onde: "art. 5º, II",
    regra: "O usuário ou o representante legal tem garantido o acesso integral ao que está registrado no prontuário.",
  },
  {
    id: "grupo",
    pergunta: "Em atendimento de grupo que não é eventual, você mantém também a documentação individual de cada pessoa?",
    onde: "art. 5º, III",
    regra: "Além dos registros dos atendimentos do grupo, fica a documentação individual de cada usuário.",
    naoSeAplica: "Não atendo grupo",
  },
  {
    id: "equipe",
    pergunta: "Em serviço multiprofissional, o registro vai para o prontuário único, só com o necessário para o trabalho?",
    onde: "art. 6º",
    regra: "Em serviço multiprofissional, o registro é feito em prontuário único, só com as informações necessárias aos objetivos do trabalho.",
    naoSeAplica: "Não atendo em equipe",
  },
];

export type ResultadoDoChecklist = {
  emDia: number;
  /** Itens que valem para ela (os marcados "não se aplica" saem da conta). */
  aplicaveis: number;
  semResposta: number;
  /** Os marcados "ainda não", na ordem da tela. */
  faltam: ItemDoChecklist[];
};

export function resultadoDoChecklist(respostas: Partial<Record<string, RespostaDoChecklist>>): ResultadoDoChecklist {
  let emDia = 0;
  let aplicaveis = 0;
  let semResposta = 0;
  const faltam: ItemDoChecklist[] = [];
  for (const item of ITENS_DO_CHECKLIST) {
    const r = respostas[item.id];
    if (r === "nao-se-aplica" && item.naoSeAplica) continue;
    aplicaveis++;
    if (r === "sim") emDia++;
    else if (r === "nao") faltam.push(item);
    else semResposta++;
  }
  return { emDia, aplicaveis, semResposta, faltam };
}
