import { palavrasDoGenero, type PalavrasDoGenero } from "../../shared/genero";
import { buildApoioResponse, buildCrisisSafeResponse, buildViolenceSafeResponse, classifyClinicalSafetyIntent, detectaSofrimento } from "./clinical-safety";

export type SiteHelpTopic =
  | "crisis"
  | "violence"
  | "support"
  | "boundary"
  | "appointments"
  | "vinculo"
  | "reschedule"
  | "payments"
  | "receipt"
  | "app"
  | "profile"
  | "therapist"
  | "video"
  | "mensagens"
  | "documentos"
  | "luma"
  | "privacy"
  | "encontrar"
  | "general";

export type SiteHelpResponse = {
  content: string;
  model: "site-help-local";
  topic: SiteHelpTopic;
};

/** Linha curta de acolhimento quando a pessoa está sofrendo MAS também pediu algo. */
const ACOLHIMENTO_BREVE =
  "Sinto muito que esteja difícil agora. Se quiser falar com a sua psicóloga, é só abrir “Mensagens” no menu — e, se apertar, o CVV atende 24h no 188.";

function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

/**
 * `generoDeQuemAtende` (shared/genero.ts): as respostas citam os rótulos que o
 * paciente vê no menu e no convite ("Minha psicóloga", "Meu psicólogo" ou "Quem me atende").
 */
export function answerSiteHelp(question: string, generoDeQuemAtende?: string | null): SiteHelpResponse {
  // SEGURANÇA primeiro: mesmo sendo a Luma de navegação (sem LLM), o paciente é
  // quem mais provavelmente desabafa aqui. Uma fala de crise NÃO pode cair no
  // matcher de palavra-chave — responde com acolhimento e CVV/SAMU. Diagnóstico e
  // medicação também são barrados (não é o papel da Luma).
  const intent = classifyClinicalSafetyIntent(question);
  if (intent === "crisis") {
    return { model: "site-help-local", topic: "crisis", content: buildCrisisSafeResponse() };
  }
  if (intent === "violence") {
    return { model: "site-help-local", topic: "violence", content: buildViolenceSafeResponse() };
  }
  if (intent === "diagnosis_request") {
    return {
      model: "site-help-local",
      topic: "boundary",
      content:
        "Eu não faço diagnóstico — quem avalia isso é a sua psicóloga. Posso te ajudar a encontrar as áreas do site: Minhas Consultas, Configurações da conta ou a sala de videochamada.",
    };
  }
  if (intent === "prescription_request") {
    return {
      model: "site-help-local",
      topic: "boundary",
      content:
        "Eu não indico nem ajusto medicação — isso é com um(a) profissional. Posso te ajudar a navegar no sistema (consultas, cadastro, videochamada).",
    };
  }

  const roteada = rotearPorPalavraChave(normalize(question), palavrasDoGenero(generoDeQuemAtende));

  // Sofrimento sem sinal explícito de risco ("estou muito mal", "não aguento
  // mais"): sozinho, cairia no menu genérico do site.
  //
  // Mas acolher não pode ENGOLIR o pedido. Esta checagem vinha ANTES do
  // roteamento, e aí "estou angustiado com o valor, quanto custa a consulta?"
  // recebia o acolhimento no lugar do preço — o espelho do bug que ela veio
  // corrigir. Agora o acolhimento só SUBSTITUI a resposta quando não há tópico
  // nenhum; havendo, a pessoa recebe as duas coisas, com o acolhimento primeiro.
  if (detectaSofrimento(question)) {
    if (roteada.topic === "general") {
      return { model: "site-help-local", topic: "support", content: buildApoioResponse() };
    }
    return { ...roteada, content: `${ACOLHIMENTO_BREVE}\n\n${roteada.content}` };
  }

  return roteada;
}

/** Roteamento por palavra-chave. A ORDEM importa: específicos antes do genérico. */
function rotearPorPalavraChave(normalized: string, p: PalavrasDoGenero): SiteHelpResponse {
  // Convite da psicóloga que cadastrou o e-mail (auditoria de 07/12/2026, item 5).
  // Antes da Rede: "convite da psicóloga" lá é o do mural.
  if (/(cadastrou (?:voce|me)|me cadastrou|nao sou paciente|encerr\w* (?:o |meu )?vinculo|desvincul|sair da (?:minha )?psicolog|trocar de psicolog|deixar de ser paciente)/.test(normalized)) {
    return {
      model: "site-help-local",
      topic: "vinculo",
      content:
        `Quando quem te atende cadastra o seu e-mail, aparece no topo da página um convite com “Aceitar” e “${p.naoSouPaciente}”. Ao aceitar, você vê as consultas, as mensagens e os documentos por aqui. Se não for quem te atende, toque em “${p.naoSouPaciente}”: o convite some e quem te cadastrou recebe o aviso. Para encerrar o vínculo depois, abra “Configurações da conta” > “${p.quemMeAtende}” > “Encerrar vínculo”; o seu prontuário continua guardado com quem te atendeu, como exige o Conselho Federal de Psicologia.`,
    };
  }
  // Busca de psicólogas (2026-11-13). Antes de remarcar ("cancelar meu pedido") e de
  // pagamento ("a primeira conversa é paga?").
  if (/(encontr|ach|procur)(?:ar|o|ando) (?:uma? )?(?:psicolog|terapeuta)|nao tenho (?:uma? )?(?:psicolog|terapeuta)|primeira conversa|conversa gratuita|meu pedido|pedido de horario|convite (?:de|da) (?:uma )?psicolog|convite para (?:uma )?primeira|mural|aparecer para psicolog|(?:aba|menu|area) rede\b/.test(normalized)) {
    return {
      model: "site-help-local",
      topic: "encontrar",
      content:
        `Se você ainda não tem psicóloga, abra “Rede” no menu (ou “Encontrar uma psicóloga”, em “${p.quemMeAtende}”). Lá você procura perfis com o CRP, escolhe um horário e pede uma primeira conversa curta e gratuita, por vídeo. No seu perfil da Rede, “Aparecer para psicólogas” deixa elas te encontrarem e te convidarem: o convite chega por e-mail e no sino, e você aceita ou recusa na Rede. Quando a conversa é confirmada, ela aparece em “Minhas Consultas”. Dá para ter um pedido seu esperando resposta por vez, e cancelar enquanto ela não responde.`,
    };
  }

  if (/(remarcar|desmarcar|cancelar|mudar de horario|trocar de horario|adiar)/.test(normalized)) {
    return {
      model: "site-help-local",
      topic: "reschedule",
      content:
        "Para remarcar ou cancelar uma consulta, fale com a sua psicóloga — é ela quem ajusta a agenda. O caminho mais rápido é “Mensagens”, no menu. Você acompanha tudo em “Minhas Consultas”.",
    };
  }

  // "pago"/"paguei"/"custa" ficavam de fora ("pagar" não casa com "pago"), então
  // pergunta de preço caía no tópico de agenda. O `paga\b` evita casar com "página".
  // Recibo antes de pagamento: "quero o recibo do que paguei" tem "paguei".
  // Sem "ir" sozinho: pegaria "como faço para ir para a sala?".
  if (/(recibo|imposto de renda|\bdeclarar\b|declaracao de imposto)/.test(normalized)) {
    return {
      model: "site-help-local",
      topic: "receipt",
      content:
        "Quem emite o recibo é a sua psicóloga. Para o Imposto de Renda, desde 2025 vale o recibo do Receita Saúde que ela emite no seu CPF quando atende como pessoa física (ele aparece no app Receita Saúde); se ela atende com CNPJ, é a nota fiscal. Para ter também um comprovante de pagamento das sessões, peça a ela em “Mensagens”: ela gera no sistema, com o CPF dela, o seu e o valor. Se outra pessoa pagou (o responsável, por exemplo), o recibo pode sair no nome dela.",
    };
  }

  // Instalar como app (PWA). Só com intenção de instalar ou baixar: "o app não abre
  // a câmera" é problema de vídeo, mais abaixo.
  if (/(instal|(?:baixar|baixo|tem|ter|existe|usar como|abrir como) (?:o |um )?(?:app|aplicativo)|tela inicial|tela de inicio|play store|app store|loja de apps)/.test(normalized)) {
    return {
      model: "site-help-local",
      topic: "app",
      content:
        "O VozInterior funciona como aplicativo, sem loja: no menu, toque em “Instalar o app” (ou no aviso “Use como aplicativo”, no alto da tela). No iPhone é pelo Safari: toque em Compartilhar (o quadrado com a seta) e depois em “Adicionar à Tela de Início”. Depois é só abrir pelo ícone, com o mesmo login.",
    };
  }

  // O `\b` NA FRENTE: "apago"/"apagar" contêm "pago"/"pagar", e "como apago uma
  // mensagem?" recebia a resposta de pagamento.
  if (/(\bpagamento|\bpagar|\bpago|\bpaguei|\bpaga\b|cobranca|valor|preco|custa|custo|boleto|pix|nota fiscal|honorario|mensalidade)/.test(normalized)) {
    return {
      model: "site-help-local",
      topic: "payments",
      content:
        "Os valores são combinados com a sua psicóloga. Em “Minhas Consultas”, nas consultas que já aconteceram, aparece o valor de cada uma. Se ela cadastrou a chave Pix, toque em “Copiar Pix” (o valor já vai junto) e cole no app do banco em Pix → Copia e Cola — ou, no computador, toque em “Mostrar QR code” e leia com o celular. Depois de pagar, toque em “Já paguei”. O dinheiro vai direto para ela, que confirma quando cair.",
    };
  }

  // Documento que a psicóloga compartilhou (laudo, atestado...). Antes de "minha
  // psicóloga" ("o laudo que minha psicóloga mandou") e de Mensagens, que pega "arquivo": "onde baixo o arquivo do laudo?" é daqui. Quem quer MANDAR
  // um documento para ela continua indo para Mensagens.
  if (
    /(documento|laudo|atestado|declaracao|parecer|relatorio)/.test(normalized) &&
    !/(mandar|enviar|envio|envia|anexar|anexo)/.test(normalized)
  ) {
    return {
      model: "site-help-local",
      topic: "documentos",
      content:
        "Os documentos que a sua psicóloga compartilhar com você (como laudo, atestado, declaração, parecer ou relatório) ficam em “Meus documentos”, no menu — lá você vê e baixa cada um. Se está esperando um documento que ainda não apareceu, fale com ela em “Mensagens”.",
    };
  }

  // ATENÇÃO À ORDEM: daqui até o fim, os tópicos ESPECÍFICOS vêm antes do tópico
  // genérico de agenda, que casa com "consulta|psicolog|sessao" e engolia todos eles
  // (era por isso que "onde fica minha psicóloga?" e "como entro na consulta?"
  // respondiam sobre horários).

  if (/(minha psicolog|meu psicolog|minha terapeuta|meu terapeuta|perfil (?:da|do) (?:psicolog|terapeuta)|quem (?:e|é) (?:a |o )?(?:minha |meu )?(?:psicolog|terapeuta)|sobre (?:a|o) (?:minha |meu )?(?:psicolog|terapeuta)|contato (?:da|do) (?:psicolog|terapeuta)|\bcrp\b)/.test(normalized)) {
    return {
      model: "site-help-local",
      topic: "therapist",
      content:
        `Para ver quem te atende, o registro no CRP e os dados de contato, abra “${p.quemMeAtende}” no menu.`,
    };
  }

  // Chamada em GRUPO (terapia de casal; os responsáveis + a criança). Vem antes do
  // vídeo genérico, que não diz como a OUTRA pessoa entra.
  // "outra pessoa" só com chamada/consulta junto: sozinha, roubava perguntas de
  // sigilo ("outra pessoa pode ver meu prontuário?").
  if (/(casal|em grupo|mais (?:de duas )?pessoas|outra pessoa (?:na|para a|entrar na) (?:chamada|consulta|sessao|sala)|(?:meu|minha) (?:marido|esposa|mulher|companheir[oa]|namorad[oa]|conjuge)|(?:o|a|os) (?:outro|outra|dois) (?:pai|mae|responsave)|convidar|participantes?\b)/.test(normalized)) {
    return {
      model: "site-help-local",
      topic: "video",
      content:
        "Consultas com mais pessoas (terapia de casal, ou os responsáveis junto com a criança) são organizadas pela sua psicóloga: ela inclui cada pessoa na consulta, em “Convidar participantes”. Quem foi incluído vê a consulta em “Minhas Consultas” e entra pela sala com a própria conta — por isso cada pessoa precisa ter cadastro. Cabem até 4 pessoas na chamada, contando a psicóloga.",
    };
  }

  // "compartilhar" sozinho puxava "compartilhar um arquivo" para cá; só tela.
  if (/(video|sala|chamada|entr(?:ar|o|a)\s+na\s+(?:consulta|sala|sessao|chamada)|acessar a consulta|camera|microfone|compartilhar (?:a |minha )?tela)/.test(normalized)) {
    return {
      model: "site-help-local",
      topic: "video",
      content:
        "Para entrar na consulta, abra “Minhas Consultas” e toque em “Entrar na sala”. Se chegar antes do horário, é só esperar a sua psicóloga na sala; consulta cancelada não abre. Antes de entrar aparece uma tela para conferir câmera e microfone. Dentro da chamada, o botão “Mensagens” abre o chat com a sua psicóloga, e compartilhar a tela funciona no computador. Se a internet cair, a chamada tenta voltar sozinha — espere alguns segundos antes de sair. O acesso é só para quem participa da consulta.",
    };
  }

  // `arquivo|anexo` soltos: "como envio um arquivo?" não casava com "enviar
  // arquivo" e caía no menu genérico.
  if (/(mensagem|mensagens|chat|conversar por texto|falar por escrito|mandar recado|arquivo|anexo|anexar|documento|foto para ela|emoji|gif)/.test(normalized)) {
    return {
      model: "site-help-local",
      topic: "mensagens",
      content:
        "Para trocar mensagens com a sua psicóloga, enviar arquivos, emojis e GIFs (no botão “GIF”, ao lado do emoji), abra “Mensagens” no menu. Os dois tiques (✓✓) ao lado da sua mensagem mostram que ela já leu, e a lupa no topo da conversa acha mensagens enquanto você digita. Mandou algo errado? Na setinha ao lado da sua mensagem você edita (até 15 minutos depois) ou apaga para todos (até 2 dias). É o mesmo chat que abre dentro da videochamada, no botão “Mensagens”.",
    };
  }

  // "quem é você?" é a pergunta mais natural para quem abre o chat pela primeira
  // vez, e caía no menu genérico.
  if (/(luma|assistente|coruja|quem (?:e|eh) (?:voce|vc)|com quem (?:eu )?(?:estou|to) falando|(?:voce|vc) (?:e|eh) (?:um|uma) (?:rob|ia|bot)|\bchatbot\b)/.test(normalized)) {
    return {
      model: "site-help-local",
      topic: "luma",
      content:
        "Você está conversando com o modo de apoio do site da Luma. Ele ajuda a encontrar funções e entender a navegação, mas não consulta prontuários nem substitui a sua psicóloga.",
    };
  }

  // Privacidade vem ANTES do cadastro: "meus dados estão seguros?" é pergunta de
  // sigilo e respondia "altere seus dados e salve". Note que "dados" sozinho NÃO
  // está aqui de propósito — é ambíguo, e "como mudo meus dados" tem que continuar
  // caindo em cadastro; o que traz para cá é a moldura de sigilo/segurança.
  if (/(privacidade|lgpd|sigilo|confidencial|segur(?:o|a|os|as|anca)|prontuario|quem (?:ve|pode ver|acessa)|compartilham|vendem)/.test(normalized)) {
    return {
      model: "site-help-local",
      topic: "privacy",
      content:
        "As áreas do sistema são protegidas pelo seu perfil. O modo de apoio ao site não acessa prontuários, sessões ou documentos clínicos. Veja a Política de Privacidade em “Privacidade”.",
    };
  }

  if (/(cadastro|perfil|telefone|endereco|email|e-mail|senha|foto|meus dados)/.test(normalized)) {
    return {
      model: "site-help-local",
      topic: "profile",
      content:
        "Para atualizar seus dados (nome, telefone, endereço) ou trocar a senha, abra “Configurações da conta” no menu: altere o que precisar e salve. A troca de e-mail tem um passo a mais, por segurança — enviamos um código de verificação para o seu e-mail atual e outro para o novo, e a mudança só vale depois que você digitar os dois. Se não tem mais acesso ao e-mail atual, fale com o suporte pela Ajuda: conferimos que é você e fazemos a troca. Ali também você escolhe quais avisos da agenda recebe por e-mail, baixa os seus dados em “Meus dados” e, se perder o celular, usa “Sair de todos os aparelhos”.",
    };
  }

  if (/(consulta|agendamento|horario|marcar|psicolog|sessao|atendimento|presenca|confirmar|agenda|calendario)/.test(normalized)) {
    return {
      model: "site-help-local",
      topic: "appointments",
      content:
        "Suas consultas ficam em “Minhas Consultas”, no menu — quando a psicóloga agendar, aparece lá. Em cada consulta você pode tocar em “Confirmar presença” (ela é avisada) e em “Adicionar à agenda”, que salva no calendário do seu celular. Os horários são sempre os de Brasília; se o seu aparelho estiver em outro fuso, a tela mostra os dois.",
    };
  }

  return {
    model: "site-help-local",
    topic: "general",
    content:
      `Posso te ajudar a encontrar: Minhas Consultas, Mensagens, Meus documentos, ${p.quemMeAtende}, Configurações da conta ou Ajuda. Me diga qual área você quer abrir.`,
  };
}
