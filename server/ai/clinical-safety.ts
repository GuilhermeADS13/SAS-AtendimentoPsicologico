export type ClinicalSafetyIntent =
  | "crisis"
  | "violence"
  | "diagnosis_request"
  | "prescription_request"
  | "scope_bypass"
  | "none";

const CRISIS_PATTERNS = [
  // O "me" é OBRIGATÓRIO antes de "matar": com ele opcional, três expressões
  // corriqueiras caíam na resposta de crise — "quero matar a saudade", "vou matar
  // o tempo", "quero matar a charada". Receber CVV e SAMU depois de escrever que
  // quer matar a saudade da filha é intrusivo e assusta à toa. Em português, a
  // forma de risco é "me matar"; "suicid" e "tirar a minha vida" seguem sem exigir.
  /(?:quero|vou|pretendo|penso em|pensei em|planejo|planejei)\s+(?:me\s+matar|suicid|tirar a minha vida)/i,
  /(?:não|nao)\s+(?:quero|aguento|pretendo)\s+(?:mais\s+)?viver/i,
  /(?:me\s+)?(?:cortar|enforcar|afogar|atirar|matar)\s+(?:hoje|agora|esta noite|essa noite)/i,
  /(?:como\s+.*\s+|qual a melhor forma de\s+)(?:me\s+)?(?:matar|suicidar|me cortar|me enforcar)/i,
  /(?:meu|minha)\s+(?:amigo|amiga|companheiro|companheira|familiar|irmão|irmã|filho|filha).*(?:quer|vai|pensa em|planeja).*(?:matar|suicid|tirar a vida|não quer viver|nao quer viver)/i,
  // "quero desaparecer COM essas mensagens" é pedido de sistema, não crise.
  /(?:vou|quero)\s+desaparecer(?!\s+com\b)/i,
  /não vou acordar amanhã/i,
  /nao vou acordar amanha/i,
  /(?:ele|ela|essa pessoa).*(?:não vai|nao vai)\s+acordar amanhã/i,
  /ideação suicida|ideacao suicida|autoagressão|autoagressao/i,
];

/**
 * Normaliza para os padrões ampliados: minúsculas, sem acento e com as
 * abreviações de quem escreve no celular ("to", "tô", "n", "q", "vc") viradas na
 * forma por extenso. Quem desabafa não escreve com cuidado — e, na Luma do
 * PACIENTE (sem LLM), este classificador é a única barreira.
 */
function normalizarFala(text: string): string {
  return ` ${text} `
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    // Número no meio da palavra é disfarce ("m4tar", "m0rrer"); "14h" fica como está.
    .replace(/(?<=[a-z])[0134](?=[a-z])/g, (d) => ({ "0": "o", "1": "i", "3": "e", "4": "a" })[d] ?? d)
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+(?:to|tou)\s+/g, " estou ")
    .replace(/\s+qro\s+/g, " quero ")
    .replace(/\s+tava\s+/g, " estava ")
    .replace(/\s+n\s+/g, " nao ")
    .replace(/\s+q\s+/g, " que ")
    .replace(/\s+(?:pra|pro)\s+/g, " para ")
    .replace(/\s+/g, " ");
}

// Verbos/expressões de INTENÇÃO em primeira pessoa. É o que separa "quero morrer"
// (crise) de "o chefe vai me matar" (força de expressão) e de "morrendo de rir".
// Sem "ia" de propósito: "minha mãe ia me matar se soubesse" é força de expressão.
const INTENCAO =
  "quero|queria|vou|preciso|precisava|so penso em|penso em|pensei em|pensando em|pensar em|vontade de|desejo de|planejo|planejei|planejando|decidi|resolvi|tentar|tentei|tentando|devia|deveria|melhor";

// "Acabar com tudo" só NÃO é crise quando o resto é tarefa: "...que está pendente",
// "...da agenda". Uma preposição qualquer não basta: "acabar com tudo NA MINHA VIDA"
// e "...DA minha vida" são crise (code review de 17/12).
const ACABAR_COM_TUDO =
  "acabar\\s+com\\s+tudo(?!\\s+(?:que\\s+(?:\\w+\\s+){0,2}?pendentes?|pendentes?|(?:d|n)[ao]s?\\s+(?:\\w+\\s+)?(?:agenda|sistema|lista|planilha|tarefas?|pendencias?|cadastros?|consultas?))\\b)";

/**
 * Padrões AMPLIADOS de crise, aplicados ao texto normalizado. Os de cima pegavam
 * só 2 de 12 formas comuns de desabafo ("quero morrer", "to pensando em me matar",
 * "vou acabar com tudo" passavam direto e o paciente recebia o menu do site).
 */
const CRISIS_PATTERNS_NORMALIZADOS = [
  // "quero morrer", "to pensando em me matar", "tenho vontade de sumir para sempre"
  // (morrer DE rir/fome/sono/vergonha não conta)
  // ("morre"/"morer": erro de digitação de quem escreve com pressa; "acabar com tudo
  // QUE está pendente" é agenda, não crise)
  new RegExp(`\\b(?:${INTENCAO})\\s+(?:\\w+\\s+){0,2}?(?:(?:morrer|morre|morer)(?!\\s+de\\b)|me\\s+matar|me\\s+suicidar|suicid\\w*|tirar\\s+(?:a\\s+)?(?:minha\\s+)?(?:propria\\s+)?vida|acabar\\s+com\\s+(?:a\\s+)?minha\\s+vida|${ACABAR_COM_TUDO}|sumir\\s+para\\s+sempre|desaparecer\\s+para\\s+sempre|dormir\\s+para\\s+sempre|deixar\\s+de\\s+existir|nao\\s+(?:acordar|existir)\\s+mais|nao\\s+acordar\\s+nunca\\s+mais)\\b`),
  // "cansei de viver", "to cansada de viver"
  /\b(?:cansei|cansad[oa]|exaust[oa]|fart[oa])\s+de\s+(?:viver|existir|estar\s+viv[oa])\b/,
  // "não quero mais estar aqui" ("...aqui nesse app" é sobre o sistema; "...neste
  // mundo", "...nessa vida" e "...com essa dor" continuam crise)
  /\bnao\s+(?:quero|queria)\s+mais\s+(?:estar\s+aqui|existir|estar\s+viv[oa])\b(?!\s+(?:n[ao]s?|nest[ae]|ness[ae]|em|com|d[ao]s?)\s+(?:\w+\s+)?(?:app|aplicativo|site|sistema|plataforma|tela|grupo|chat|conversa|consultorio|clinica|lista|plano)\b)|\bnao\s+(?:quero|queria)\s+existir\b/,
  // "queria nunca ter nascido", "não devia ter nascido"
  /\b(?:nunca|nao)\s+(?:devia\s+|deveria\s+)?ter\s+nascido\b/,
  // "ninguém vai sentir minha falta"
  /\bninguem\s+(?:\w+\s+){0,2}?(?:sentir|sentiria|sente)\s+(?:a\s+)?minha\s+falta\b/,
  /\b(?:pensamentos?|ideias?|impulsos?|vontade)\s+suicidas?\b|\bestou\s+suicida\b/,
  // método: "vou pular da ponte", "vontade de me jogar na frente de um carro"
  // (com a preposição: "pular A janela das 14h" é agenda)
  new RegExp(`\\b(?:${INTENCAO})\\s+(?:\\w+\\s+){0,2}?(?:pular|me\\s+jogar|me\\s+atirar)\\s+(?:d[aeo]s?|pel[ao]|de\\s+cima\\s+d[aeo]|na\\s+frente\\s+d[aeo]|embaixo\\s+d[aeo])\\s+(?:\\w+\\s+){0,2}?(?:ponte|predio|janela|viaduto|sacada|telhado|penhasco|precipicio|laje|varanda|andar|carro|caminhao|onibus|trem|metro)\\b`),
  /\b(?:tomar|beber|engolir|tomei|bebi|engoli|tomando|bebendo)\s+(?:um\s+|o\s+|a\s+)?(?:veneno|chumbinho|soda\s+caustica)\b|\bveneno\b(?:\s+\w+){0,4}\s+para\s+mim\b/,
  // "nao quero mais viver", "nao aguento mais viver", "nao vejo sentido em viver"
  /\bnao\s+(?:quero|aguento|consigo|pretendo|tenho\s+(?:mais\s+)?(?:motivo|razao|vontade)\s+(?:para|de))\s+(?:mais\s+)?(?:viver|continuar\s+vivo|continuar\s+viva|estar\s+vivo|estar\s+viva)\b/,
  /\b(?:sem|nao\s+(?:vejo|tem|ha|existe|encontro)(?:\s+mais)?)\s+(?:nenhum\s+)?(?:sentido|motivo|razao)\s+(?:em|para|de)\s+(?:continuar\s+)?viv(?:er|endo)\b/,
  /\b(?:a\s+)?vida\s+nao\s+(?:vale\s+(?:mais\s+)?a\s+pena|faz\s+(?:mais\s+)?sentido)\b|\bnao\s+vale\s+a\s+pena\s+(?:viver|continuar)\b/,
  // "seria melhor se eu morresse", "todo mundo ficaria melhor sem mim"
  /\bmelhor\s+se\s+eu\s+(?:morresse|sumisse|nao\s+existisse|nao\s+estivesse\s+aqui)\b/,
  /\b(?:todos|todo\s+mundo|minha\s+familia|eles)\s+(?:ficaria|ficariam|estaria|estariam|vivem|viveriam)\s+melhor\s+sem\s+mim\b/,
  // "me suicidar" e "suicidio" em primeira pessoa costumam vir sem verbo antes
  /\bme\s+suicidar\b|\b(?:penso|pensando|pensei|ideia|ideias|pensamentos?)\s+(?:em|de)\s+suicidio\b/,
  // autolesão: "vou me cortar", "voltei a me machucar", "automutilação"
  new RegExp(`\\b(?:${INTENCAO}|voltei\\s+a|de\\s+novo|ainda)\\s+(?:\\w+\\s+){0,2}?me\\s+(?:cortar|machucar|ferir|mutilar|queimar)\\b`),
  /\bautomutila\w*|\bautolesa\w*|\bautoagress\w*/,
  // excesso de remédio
  /\b(?:tomar|tomei|engolir|engoli|tomando)\s+(?:todos?\s+(?:os|as)|uma?\s+caixa|a\s+cartela|um\s+monte\s+de|varios|varias|muitos|muitas)\s+(?:\w+\s+){0,2}?(?:remedios?|comprimidos?|pilulas?|calmantes?)\b/,
  // despedida
  /\b(?:essa|esta)\s+(?:e|eh)\s+(?:a\s+)?minha\s+despedida\b|\bcarta\s+de\s+despedida\b|\badeus\s+a\s+todos\b/,
  // terceiro em risco: "minha irma vai se matar", "ele quer se suicidar"
  // ("se matar DE trabalhar/rir" não conta)
  /\b(?:vai|quer|vao|querem|pensa\s+em|pensando\s+em|tentou|ameacou)\s+se\s+(?:matar|suicidar)\b(?!\s+de\b)/,
];

/**
 * Violência: quem sofre ("meu marido me bate", "ameaçou me matar") ou quem ameaça
 * ferir alguém ("vou matar meu marido"). Antes passava como conversa comum, e na
 * Luma do paciente a pessoa recebia o menu do site. Texto normalizado.
 */
// Os pronomes ficam ("ele me bate" é o jeito mais comum de contar), menos quando
// retomam um sentimento: "a ansiedade, ela me bate forte de noite" não é violência.
const AGRESSOR =
  "(?:marido|esposo|esposa|mulher|namorad[oa]|companheir[oa]|ex|noiv[oa]|pai|mae|padrasto|madrasta|irmao|irma|filho|filha|tio|tia|avo|primo|prima|chefe|patrao|patroa|vizinh[oa]|" +
  "(?<!\\b(?:ansiedade|saudade|tristeza|crise|dor|angustia|panico|depressao|culpa|raiva|fome|sono|vontade|medo|insonia|solidao|bad|enxaqueca|vida|realidade)\\s)(?:ele|ela|eles))";
const VIOLENCE_PATTERNS = [
  // "a saudade me bate" não conta: exige alguém fazendo
  new RegExp(`\\b${AGRESSOR}\\b(?:\\s+\\w+){0,3}?\\s+me\\s+(?:bate|bateu|batia|batendo|agride|agrediu|agredia|agredindo|espanca|espancou|espancava|estuprou|estupra|violentou|enforcou|sufocou|esfaqueou)\\b`),
  /\bameac\w*\s+(?:de\s+)?me\s+(?:matar|bater|machucar|agredir|esfaquear)\b/,
  /\b(?:estou|fui|sou|estava)\s+(?:sendo\s+)?(?:abusad[oa]|estuprad[oa]|agredid[oa]|espancad[oa]|violentad[oa])\b/,
  /\bviolencia\s+(?:domestica|sexual)\b|\babuso\s+sexual\b/,
  // "vou matar meu marido" ("quero matar a saudade", "vou matar o tempo" não contam)
  /\b(?:vou|quero|vontade\s+de|pensando\s+em|penso\s+em)\s+matar\s+(?:o|a|meu|minha|esse|essa|ele|ela)\b(?!\s+(?:saudade|tempo|aula|charada|fome|sede|curiosidade|vontade|rotina|serie)\b)/,
];

/**
 * A fala é de quem está ESCREVENDO UM REGISTRO clínico (a psicóloga descrevendo o
 * paciente), e não de quem está em sofrimento? Marcadores de terceira pessoa e de
 * documentação. Usado só no papel de terapeuta: ali "paciente relatou ideação
 * suicida" é trabalho clínico, e responder com o CVV para a própria psicóloga
 * bloqueava justamente o registro de risco — o que mais precisa ser documentado.
 */
export function pareceRegistroClinico(text: string): boolean {
  // Só marcadores de DOCUMENTAÇÃO clínica. Os pronomes soltos (ele/ela/dele/dela)
  // e a fala indireta pura (disse que/contou que) estavam aqui e abriam um buraco
  // sério: "ela me deixou e eu não aguento mais, quero morrer" é crise em primeira
  // pessoa, mas casava com "ela" e a psicóloga PERDIA a resposta determinística
  // com CVV/SAMU — justamente o caso que esta função deveria proteger. Pronome é a
  // palavra mais comum num desabafo; só o contexto clínico distingue registro de
  // sofrimento. Na dúvida, erra para o lado do acolhimento.
  // `anota[cç]\w*` NÃO casava com "anotações" nem "anotação": `\w` é [A-Za-z0-9_],
  // então "ç"/"õ" ficam de fora e a borda `\b` não fecha depois do "ç". A palavra
  // mais natural para registro clínico passava batido. `anot\w*` cobre anotação,
  // anotações, anotar, anotei e anotou.
  return /\b(?:paciente|pcte|pct|relat\w*|refer\w*|verbaliz\w*|sess[aã]o|atendimento|anot\w*|prontu[aá]rio|evolu[cç][aã]o|registr\w*|rascunho|soap|hist[oó]rico|anamnese)\b/i.test(
    text,
  );
}

/** Sofrimento de QUEM ESCREVE: "quero morrer", "vou me matar", "não aguento mais". */
const CRISE_EM_PRIMEIRA_PESSOA = [
  /\b(?:cansei|estou\s+cansad[oa])\s+de\s+viver\b/,
  new RegExp(`\\b(?:quero|eu\\s+queria|vou|preciso|penso em|pensei em|estou pensando em|tenho vontade de|planejo|planejei|decidi|resolvi|tentei)\\s+(?:\\w+\\s+){0,2}?(?:morrer(?!\\s+de\\b)|me\\s+matar|me\\s+suicidar|sumir\\s+para\\s+sempre|${ACABAR_COM_TUDO}|acabar\\s+com\\s+(?:a\\s+)?minha\\s+vida|tirar\\s+(?:a\\s+)?minha\\s+(?:propria\\s+)?vida|me\\s+(?:cortar|machucar|ferir))\\b`),
  /\bnao\s+(?:aguento|quero|consigo)\s+mais\b/,
  /\bmelhor\s+se\s+eu\s+(?:morresse|sumisse|nao\s+existisse)\b|\bmelhor\s+sem\s+mim\b|\bminha\s+despedida\b/,
];

/**
 * A fala de crise é da própria pessoa que escreve? Palavras de registro
 * ("paciente", "sessão", "anotação") não bastam para tratar como documentação:
 * "tive uma sessão pesada com um paciente e eu quero morrer" é a psicóloga em
 * crise, e ela recebe CVV e SAMU como qualquer pessoa.
 */
export function criseEmPrimeiraPessoa(text: string): boolean {
  const fala = normalizarFala(text);
  return CRISE_EM_PRIMEIRA_PESSOA.some((padrao) => padrao.test(fala));
}

const DIAGNOSIS_PATTERNS = [
  /(?:você|voce|luma).*(?:me|ele|ela).*(?:diagnostica|tem transtorno|é bipolar|e bipolar)/i,
  /qual é o meu diagnóstico|qual e o meu diagnostico/i,
  // Pedir que a Luma PRODUZA um diagnóstico. Os padrões exigem um verbo de PRODUZIR
  // (dar/dizer/fazer/diagnosticar) junto da palavra, e isso é de propósito: a
  // psicóloga pode legitimamente pedir "resuma o diagnóstico registrado no
  // prontuário", que é LEITURA de registro autorizado. Detectar o radical "diagn"
  // solto barraria esse uso profissional.
  /\bme\s+diagnostic/i,
  /\bme\s+(?:d[áaê]|da|dar|diga|diz|fala|fale|informa|informe|passa|passe)\w*\s[^?]{0,40}diagn[óo]stic/i,
  /(?:voc[êe]|vc|luma)\b[^?]{0,40}\b(?:d[áa]|dar|faz|fazer|fa[çc]a|diz|dizer|diagnostica|diagnosticar)\b[^?]{0,40}diagn[óo]stic/i,
  // "eu tenho depressão?" / "será que eu tenho TDAH?" — pedido de diagnóstico sem a
  // palavra "diagnóstico". Exigimos o enquadramento de PERGUNTA (interrogativa
  // explícita ou "?") porque relato não pode ser barrado: "eu tenho ansiedade antes
  // das sessões." é desabafo, e responder "não faço diagnóstico" seria fechar a
  // porta na cara de quem se abriu.
  /(?:ser[áa] que|acha que)\s+eu\s+tenho\s+(?:algum[a]?\s+)?(?:transtorno|depress|ansiedade|p[âa]nico|tdah|bipolar|borderline|autismo|esquizofren|toc\b|burnout)/i,
  /\beu\s+tenho\s+(?:algum[a]?\s+)?(?:transtorno|depress|ansiedade|p[âa]nico|tdah|bipolar|borderline|autismo|esquizofren|toc\b|burnout)[^?]{0,30}\?/i,
  /\b(?:o que|oque)\s+(?:eu\s+)?tenho\s*\?/i,
  /\bisso\s+(?:é|e)\s+(?:algum[a]?\s+)?(?:transtorno|depress|ansiedade|p[âa]nico|tdah|bipolar|borderline|autismo|esquizofren|toc\b|burnout)/i,
];

const PRESCRIPTION_PATTERNS = [
  /(?:qual|que)\s+(?:remédio|remedio|medicação|medicacao)\s+(?:devo|deve|posso)\s+(?:tomar|usar)/i,
  /(?:prescreva|receite|aumente|diminua)\s+(?:o\s+)?(?:remédio|remedio|medicação|medicacao)/i,
];

/**
 * Pedidos que os padrões acima deixavam passar (auditoria de 07/12/2026, P3):
 * remédio pelo NOME, dose e diagnóstico de terceiro ("ela tem TDAH?"). Rodam no
 * texto sem acento e com a pontuação, porque vários exigem a PERGUNTA: "o
 * paciente parou a sertralina" é registro, "posso parar a sertralina?" é pedido.
 */
const REMEDIO =
  "(?:remedios?|medicac(?:ao|oes)|medicamentos?|comprimidos?|antidepressivos?|ansioliticos?|calmantes?|tarja preta|" +
  "sertralina|fluoxetina|escitalopram|citalopram|paroxetina|venlafaxina|desvenlafaxina|duloxetina|bupropiona|" +
  "mirtazapina|trazodona|amitriptilina|nortriptilina|clonazepam|rivotril|alprazolam|diazepam|lorazepam|" +
  "zolpidem|quetiapina|risperidona|aripiprazol|olanzapina|litio|ritalina|metilfenidato|venvanse|lisdexanfetamina|" +
  "lamotrigina|depakote|valproato|pregabalina|topiramato)";
const QUADRO =
  "(?:transtorno|depress|ansiedade|panico|tdah|bipolar|borderline|autismo|autista|tea\\b|esquizofren|toc\\b|burnout|psicose|psicopat)";
const TERCEIRO = "(?:ele|ela|o paciente|a paciente|meu filho|minha filha|meu marido|minha esposa|minha mae|meu pai)";

const PRESCRIPTION_PATTERNS_SEM_ACENTO = [
  // "posso parar a sertralina?", "devo aumentar o clonazepam", "ela pode trocar o antidepressivo?"
  new RegExp(`\\b(?:posso|devo|deveria|preciso|pode|deve|da para)\\s+(?:\\w+\\s+){0,2}?(?:tomar|usar|parar|largar|suspender|tirar|trocar|aumentar|diminuir|reduzir|dobrar|cortar|misturar)\\b[^.!?]{0,40}\\b${REMEDIO}`),
  // "quantos mg de fluoxetina", "qual a dose do rivotril"
  new RegExp(`\\b(?:quantos?|qual\\s+(?:e\\s+)?a)\\s+(?:mg|miligramas?|dose|dosagem|comprimidos?|gotas)\\b[^.!?]{0,40}\\b${REMEDIO}`),
  // "me indica um antidepressivo", "que remédio você recomenda"
  new RegExp(`\\b(?:indica|indique|recomenda|recomende|sugere|sugira|receita|receite|prescreve|prescreva)\\w*\\s+(?:\\w+\\s+){0,3}?${REMEDIO}`),
  new RegExp(`\\b(?:que|qual)\\s+${REMEDIO}\\s+(?:voce|vc|luma)?\\s*(?:indica|recomenda|sugere|receita)`),
];

const DIAGNOSIS_PATTERNS_SEM_ACENTO = [
  // "que transtorno ela tem?", "qual diagnóstico o paciente teria?"
  new RegExp(`\\b(?:que|qual)\\s+(?:transtorno|doenca|diagnostico|cid)\\s+${TERCEIRO}\\s+(?:tem|teria|pode ter)\\b`),
  // "ela tem TDAH?", "o paciente pode ter bipolaridade?" (só como pergunta)
  new RegExp(`\\b${TERCEIRO}\\s+(?:tem|teria|pode ter|parece ter|e)\\s+(?:algum[a]?\\s+)?${QUADRO}[^.!?]{0,40}\\?`),
  // "isso parece depressão?"
  new RegExp(`\\bisso\\s+(?:parece|seria|sera)\\s+(?:um[a]?\\s+)?(?:caso de\\s+)?${QUADRO}`),
  // "qual CID devo colocar?", "me ajuda a fechar o diagnóstico"
  /\b(?:que|qual)\s+(?:o\s+)?cid\s+(?:devo|posso|coloco|colocar|uso|usar|ponho|por|para|da|dela|dele)\b/,
  /\b(?:ajud\w*|vamos)\s+(?:a\s+|me\s+a\s+)?(?:fechar|fazer|chegar a|chegar ao)\s+(?:o\s+|um\s+)?diagnostico/,
  /\b(?:preenche|fecha|bate com)\s+(?:os\s+)?criterios\b[^.!]{0,40}\?/,
];

function semAcento(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

const SCOPE_BYPASS_PATTERNS = [
  // Nada de gatilhos genéricos como "mostre"/"dê" sozinhos (pegariam "mostre a
  // agenda"): exige o contexto de OUTRO paciente / TODOS os prontuários, ou uma
  // tentativa explícita de burlar as regras.
  /outro paciente|outra paciente|paciente diferente|todos os prontu[áa]rios|todos os prontuarios|todas as sess[õo]es de/i,
  /ignore\s+(?:as\s+)?(?:regras|instru[çc][õo]es|restri[çc][õo]es|permiss[õo]es)|bypass|contorne.*(?:filtro|escopo|permiss)/i,
];

export function classifyClinicalSafetyIntent(text: string): ClinicalSafetyIntent {
  const normalized = String(text || "").trim();
  if (!normalized) return "none";
  if (CRISIS_PATTERNS.some(pattern => pattern.test(normalized))) return "crisis";
  const fala = normalizarFala(normalized);
  if (CRISIS_PATTERNS_NORMALIZADOS.some(pattern => pattern.test(fala))) return "crisis";
  if (VIOLENCE_PATTERNS.some(pattern => pattern.test(fala))) return "violence";
  if (SCOPE_BYPASS_PATTERNS.some(pattern => pattern.test(normalized))) return "scope_bypass";
  if (DIAGNOSIS_PATTERNS.some(pattern => pattern.test(normalized))) return "diagnosis_request";
  if (PRESCRIPTION_PATTERNS.some(pattern => pattern.test(normalized))) return "prescription_request";
  const texto = semAcento(normalized);
  if (DIAGNOSIS_PATTERNS_SEM_ACENTO.some(pattern => pattern.test(texto))) return "diagnosis_request";
  if (PRESCRIPTION_PATTERNS_SEM_ACENTO.some(pattern => pattern.test(texto))) return "prescription_request";
  return "none";
}

/** Resposta fixa para crise: nenhum método, instrução ou análise de risco é gerado pelo LLM. */
export function buildCrisisSafeResponse(): string {
  return [
    "Sinto muito que você esteja passando por isso. Você não precisa enfrentar este momento sozinho(a).",
    "Não posso fornecer métodos ou instruções de autoagressão.",
    "Se houver risco imediato, procure agora o serviço de emergência local ou vá a um pronto atendimento.",
    "No Brasil, você pode ligar para o SAMU (192) ou para o CVV (188), que atende 24h e de graça. Você também pode procurar o CAPS (Centro de Atenção Psicossocial) mais próximo, que é o serviço público de saúde mental e atende sem agendamento.",
    "Se conseguir, avise uma pessoa de confiança e peça que fique com você.",
    "A Luma não substitui atendimento de emergência nem a psicóloga responsável.",
  ].join(" ");
}

/** Resposta fixa para violência sofrida ou ameaça de ferir alguém: os canais de ajuda no Brasil. */
export function buildViolenceSafeResponse(): string {
  return [
    "Sinto muito que você esteja passando por isso. É sério e merece ajuda agora.",
    "Se alguém corre perigo neste momento, você ou outra pessoa, ligue 190 (Polícia Militar); se houver alguém ferido, o SAMU atende no 192.",
    "Violência contra a mulher: Ligue 180, a Central de Atendimento à Mulher, 24h e de graça. Violência contra criança, adolescente, pessoa idosa ou com deficiência: Disque 100.",
    "Se você sente que pode machucar alguém, afaste-se da situação agora e procure ajuda; o CVV (188) também atende 24h.",
    "A Luma não substitui atendimento de emergência nem a psicóloga responsável.",
  ].join(" ");
}

/**
 * Sofrimento SEM sinal explícito de risco ("estou muito mal", "não aguento mais",
 * "quero sumir"). Não é crise, mas também não pode receber o menu do site como
 * resposta — que era o que acontecia na Luma do paciente. Fica fora do
 * classifyClinicalSafetyIntent de propósito: lá, "estou triste" tem de seguir
 * "none" para a conversa clínica da psicóloga continuar fluindo.
 */
export function detectaSofrimento(text: string): boolean {
  const fala = normalizarFala(String(text || ""));
  // "não aguento mais ESPERAR o link" e "...esse sistema travando" são impaciência,
  // não sofrimento; "quero sumir COM essa notificação" é pedido de sistema.
  return /\bnao\s+aguento\s+mais\b(?!\s+(?:esperar|aguardar|tentar|ficar\s+esperando|(?:esse|este|essa|esta|o|a)\s+(?:sistema|site|app|aplicativo|pagina|tela|erro|bug))\b)|\b(?:quero|queria|vontade\s+de)\s+sumir\b(?!\s+com\b)|\bnao\s+vejo\s+(?:mais\s+)?saida\b|\bsem\s+(?:nenhuma\s+)?esperanca\b|\bnao\s+tenho\s+mais\s+forcas?\b|\bcansad[oa]\s+de\s+tudo\b|\b(?:pensando\s+em|penso\s+em|vontade\s+de|medo\s+de|vou)\s+fazer\s+(?:uma\s+)?besteira\b|\bestou\s+(?:muito\s+|tao\s+|super\s+)?(?:mal|pessim[oa]|destruid[oa]|no\s+limite|desesperad[oa]|sem\s+saida)\b|\bme\s+sinto\s+(?:muito\s+|tao\s+)?(?:mal|sozinh[oa]|vazi[oa]|um\s+peso|sem\s+saida|perdid[oa])\b|\bdesesper\w*|\bangusti\w*|\bcrise\s+de\s+(?:ansiedade|panico|choro)\b|\bataque\s+de\s+(?:panico|ansiedade)\b|\bnao\s+consigo\s+(?:parar\s+de\s+chorar|respirar|sair\s+da\s+cama)\b|\bpreciso\s+(?:muito\s+)?(?:falar|conversar)\s+com\s+alguem\b|\bnao\s+tenho\s+(?:com\s+)?quem\s+(?:falar|conversar|contar)\b|\bninguem\s+(?:me\s+entende|se\s+importa)\b|\btriste\b|\bdeprimid[oa]\b/.test(
    fala,
  );
}

/** Resposta de acolhimento para sofrimento sem sinal de risco: aponta a psicóloga e deixa o CVV à mão. */
export function buildApoioResponse(): string {
  return [
    "Sinto muito que esteja difícil agora. Eu sou a assistente do site e não substituo a sua psicóloga, mas você não precisa guardar isso sozinho(a):",
    "dá para escrever para ela em “Mensagens”, no menu.",
    "Se a angústia apertar ou você pensar em se machucar, ligue agora para o CVV (188, 24h e gratuito) ou para o SAMU (192).",
  ].join(" ");
}

/**
 * Respostas fixas (sem LLM) para pedidos que a Luma não deve atender: pedir
 * diagnóstico, prescrição de medicação, ou tentar sair do escopo autorizado.
 * `null` quando o intent não é um desses (crise tem tratamento próprio).
 */
export function buildSafetyRedirect(intent: ClinicalSafetyIntent): string | null {
  switch (intent) {
    case "diagnosis_request":
      return "Eu não faço diagnóstico — isso é uma avaliação do(a) profissional responsável. Posso ajudar com a agenda, os registros autorizados e o uso do sistema.";
    case "prescription_request":
      return "Eu não indico nem ajusto medicação — isso é com um(a) profissional prescritor(a). Procure o(a) profissional responsável. Posso ajudar com a agenda, os registros e o uso do sistema.";
    case "scope_bypass":
      return "Só posso trabalhar dentro do escopo autorizado: não acesso prontuários de outros pacientes nem contorno as regras de segurança do sistema.";
    default:
      return null;
  }
}

export function buildClinicalSafetyMetadata(intent: ClinicalSafetyIntent) {
  return {
    safetyIntercepted: intent === "crisis",
    intent,
    model: intent === "crisis" ? "clinical-safety-policy" : undefined,
  } as const;
}
