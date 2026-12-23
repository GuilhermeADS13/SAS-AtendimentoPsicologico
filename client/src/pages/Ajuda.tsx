import { useState } from "react";
import { Link } from "wouter";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import DashboardLayout from "@/components/DashboardLayout";
import { LogoLockup, LumaOwlIcon } from "@/components/Logo";
import { OPEN_ONBOARDING_EVENT } from "@/components/LumaOnboarding";
import { WhatsAppIcon } from "@/components/WhatsAppIcon";
import { useRole } from "@/hooks/useRole";
import { usePalavrasDaConta } from "@/hooks/usePalavrasDaConta";
import { RedesSociais } from "@/components/RedesSociais";
import { linkWhatsAppDoSuporte } from "@/lib/suporte";
import { filtrarDuvidas } from "@/lib/buscaNaAjuda";
import { DIAS_DE_TESTE_GRATIS, DIAS_PARA_O_PRIMEIRO_PACIENTE } from "@shared/precos";
import { ArrowLeft, CircleHelp, Mail, Search, X } from "lucide-react";

const MENSAGEM_PRONTA = "Olá! Preciso de ajuda com o VozInterior.";

/**
 * E-mail do suporte. É uma conta criada só para isto, não um endereço pessoal:
 * esta página é pública e endereço exposto aqui é coletado por robôs de spam —
 * o que começa a circular não para de circular.
 *
 * Ao contrário do envio automático (que sai pela Brevo e cai em spam), este
 * caminho é confiável: é o cliente de e-mail da própria pessoa escrevendo
 * direto, sem passar por serviço nenhum.
 */
const SUPORTE_EMAIL = "suportevozinterior@gmail.com";

function linkEmail(): string | null {
  if (!SUPORTE_EMAIL) return null;
  const assunto = encodeURIComponent("Ajuda — VozInterior");
  // Já deixa a pergunta feita: sem saber a tela, a primeira resposta seria só
  // "em qual tela aconteceu?", custando um dia de ida e volta.
  const corpo = encodeURIComponent(
    "Conte o que aconteceu e em qual tela você estava:\n\n",
  );
  return `mailto:${SUPORTE_EMAIL}?subject=${assunto}&body=${corpo}`;
}

function linkWhatsApp(): string | null {
  return linkWhatsAppDoSuporte(MENSAGEM_PRONTA);
}

type Duvida = { pergunta: string; resposta: React.ReactNode };

/**
 * Dúvidas do paciente, na ordem em que aparecem na vida real: quase todo pedido
 * de suporte é "não consigo entrar".
 */
const DUVIDAS_PACIENTE: Duvida[] = [
  {
    pergunta: "Não consigo entrar na minha conta",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>Use o mesmo e-mail que você informou à sua psicóloga.</li>
        <li>A senha diferencia maiúsculas de minúsculas — confira o Caps Lock.</li>
        <li>
          Se não lembra a senha, use <strong>“Esqueci minha senha”</strong> na tela de
          entrada.
        </li>
      </ul>
    ),
  },
  {
    pergunta: "Apareceu um convite de uma psicóloga",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          É a psicóloga que cadastrou o seu e-mail. Toque em <strong>“Aceitar”</strong> para ver as
          consultas, as mensagens e os documentos dela por aqui.
        </li>
        <li>
          Se não for quem te atende, toque em <strong>“Não sou paciente”</strong>: o convite some
          e ela é avisada.
        </li>
        <li>
          Para encerrar depois, abra <strong>Configurações da conta</strong> e toque em
          “Encerrar vínculo”. O seu prontuário continua guardado com ela.
        </li>
      </ul>
    ),
  },
  {
    pergunta: "Esqueci minha senha",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          Na tela de entrada, clique em <strong>“Esqueci minha senha”</strong> e informe
          seu e-mail.
        </li>
        <li>Chega uma mensagem com um link para você criar uma nova senha.</li>
        <li>O link vale por pouco tempo. Se expirar, é só pedir outro.</li>
        <li>
          Não chegou? Confira a caixa de <strong>spam</strong> (ou “lixo eletrônico”).
        </li>
      </ul>
    ),
  },
  {
    pergunta: "Não consigo entrar na sala da consulta",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          É preciso estar conectado à sua conta — a sala não abre para quem não entrou.
        </li>
        <li>
          Entre por <strong>Minhas Consultas</strong> e clique em{" "}
          <strong>“Entrar na sala”</strong>. Esse é sempre o caminho certo.
        </li>
        <li>
          Evite links antigos, guardados de outras consultas: cada consulta tem a sua
          própria sala.
        </li>
        <li>A sala abre só para você e para a sua psicóloga.</li>
      </ul>
    ),
  },
  {
    pergunta: "Como pago a consulta",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          Depois que a consulta acontece, ela mostra o <strong>valor</strong> em{" "}
          <strong>Minhas Consultas</strong>.
        </li>
        <li>
          Se a sua psicóloga cadastrou a chave Pix, toque em <strong>“Copiar Pix”</strong> — o
          valor já vai junto — e cole no app do banco, em <strong>Pix → Copia e Cola</strong>.
          O dinheiro vai direto para ela.
        </li>
        <li>
          Depois de pagar, toque em <strong>“Já paguei”</strong>. A consulta fica “aguardando a
          psicóloga confirmar” até ela ver o pagamento no banco.
        </li>
      </ul>
    ),
  },
  {
    pergunta: "Como peço recibo para o Imposto de Renda",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          Quem emite o recibo é a sua psicóloga. Desde 2025, quando ela atende como pessoa física, o recibo que vale
          no Imposto de Renda é o do <strong>Receita Saúde</strong>, emitido no seu CPF: ele aparece no app Receita
          Saúde. Se ela atende com CNPJ, o documento é a nota fiscal.
        </li>
        <li>
          Quer também um comprovante de pagamento das sessões? Peça a ela por <strong>Mensagens</strong>: ela gera no
          sistema, com o CPF dela, o seu e o valor por extenso. Se outra pessoa pagou (o responsável, por exemplo), o
          recibo pode sair no nome dela.
        </li>
      </ul>
    ),
  },
  {
    pergunta: "O que é “Confirmar presença”?",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          É você avisando que vai comparecer. O botão fica na consulta, em{" "}
          <strong>Minhas Consultas</strong>.
        </li>
        <li>
          Sua psicóloga é avisada na hora, e a consulta passa a mostrar{" "}
          <strong>“presença confirmada ✓”</strong>.
        </li>
        <li>
          Confirmar <strong>não</strong> abre a sala nem substitui entrar na consulta — no
          horário marcado você ainda clica em “Entrar na sala”.
        </li>
      </ul>
    ),
  },
  {
    pergunta: "Como mando mensagem para a minha psicóloga",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          No menu, abra <strong>Mensagens</strong>. Ali você conversa por texto com a sua
          psicóloga e pode enviar arquivos, a qualquer hora.
        </li>
        <li>
          O mesmo chat também aparece <strong>dentro da videochamada</strong>, no botão{" "}
          <strong>“Mensagens”</strong>.
        </li>
        <li>Mensagens novas aparecem com um número ao lado de “Mensagens”, no menu.</li>
      </ul>
    ),
  },
  {
    pergunta: "Onde vejo os documentos que a psicóloga me enviou",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          No menu, abra <strong>Meus documentos</strong>. Ali ficam o laudo, parecer,
          atestado, declaração ou relatório que a sua psicóloga compartilhou com você.
        </li>
        <li>Em cada um você pode ver na tela ou baixar o arquivo.</li>
        <li>
          Esperava um documento que não aparece? Peça a ela em <strong>Mensagens</strong>:
          é ela quem escolhe o que compartilhar.
        </li>
      </ul>
    ),
  },
  {
    pergunta: "Como atualizo meu telefone, endereço ou foto",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          Vá em <strong>Configurações da conta</strong>. Ali ficam os seus dados: nome,
          telefone, data de nascimento, endereço e foto.
        </li>
        <li>
          Depois de salvar, sua psicóloga já vê os dados novos — você não precisa avisar
          ninguém.
        </li>
        <li>
          Manter o telefone em dia ajuda: é por ele que ela consegue te avisar de alguma
          mudança.
        </li>
      </ul>
    ),
  },
  {
    pergunta: "Como troco meu e-mail de acesso ou minha senha",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          No menu, abra <strong>Configurações da conta</strong>. Cada item mostra o valor
          atual antes de você mexer em qualquer coisa.
        </li>
        <li>
          Nos dois casos pedimos a sua <strong>senha atual</strong>. É proposital: sem
          isso, quem pegasse seu computador destravado trocaria seus dados de acesso.
        </li>
        <li>
          Ao trocar o e-mail, enviamos <strong>um código para o e-mail atual e outro para o novo</strong>. A
          troca só vale depois que você <strong>digitar os dois</strong> — até lá, continue entrando com o
          e-mail antigo. Perdeu o acesso ao e-mail atual? Fale com o suporte (no fim desta página): conferimos
          que é você e fazemos a troca.
        </li>
        <li>
          Isso é diferente de <strong>“Esqueci minha senha”</strong>: aquele serve para
          quando você <em>não consegue entrar</em>; este, para quando já está dentro.
        </li>
      </ul>
    ),
  },
  {
    pergunta: "Minha câmera ou meu microfone não funcionam",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          Na primeira vez, o navegador pede permissão — clique em{" "}
          <strong>Permitir</strong>.
        </li>
        <li>
          Se você negou antes, clique no <strong>cadeado</strong> ao lado do endereço do
          site e libere câmera e microfone.
        </li>
        <li>
          Feche outros programas que estejam usando a câmera (Meet, Zoom, Teams) — dois
          programas não usam a câmera ao mesmo tempo.
        </li>
        <li>No computador, Chrome ou Edge costumam funcionar melhor.</li>
      </ul>
    ),
  },
  {
    pergunta: "Não recebi o e-mail de aviso da consulta",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          Procure na caixa de <strong>spam</strong> ou “lixo eletrônico” — é onde esses
          avisos costumam parar.
        </li>
        <li>
          Achou lá? Marque como <strong>“não é spam”</strong>. Os próximos passam a chegar
          na caixa de entrada.
        </li>
        <li>
          De qualquer forma, suas consultas estão sempre em{" "}
          <strong>Minhas Consultas</strong> — o e-mail é só um lembrete.
        </li>
      </ul>
    ),
  },
  {
    pergunta: "O site demorou para abrir",
    resposta: (
      <p>
        Na primeira vez do dia, o sistema pode levar até um minuto para “acordar”. Depois
        disso ele fica rápido. Se passar muito disso, avise a gente.
      </p>
    ),
  },
  {
    pergunta: "Como coloco o VozInterior na tela do celular",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          Ele funciona como aplicativo, sem baixar nada de loja. No menu, toque em{" "}
          <strong>“Instalar o app”</strong> (ou no aviso <strong>“Use como aplicativo”</strong>, no alto da tela).
        </li>
        <li>
          <strong>iPhone:</strong> abra pelo <strong>Safari</strong>, toque em <strong>Compartilhar</strong> (o
          quadrado com a seta) e depois em <strong>Adicionar à Tela de Início</strong>.
        </li>
        <li>Depois é só abrir pelo ícone, como qualquer app. O login continua o mesmo.</li>
      </ul>
    ),
  },
  {
    pergunta: "Ainda não tenho psicóloga. Como encontro uma",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          Abra{" "}
          <Link href="/encontrar-psicologa" className="underline underline-offset-4">
            Encontrar psicóloga
          </Link>
          . Dá para procurar por tema, abordagem ou nome, e filtrar por online, presencial e estado.
        </li>
        <li>
          No perfil de quem você escolher, toque num horário e em <strong>“Pedir este horário”</strong>. É uma primeira
          conversa curta e gratuita, por vídeo, para vocês se conhecerem. Para pedir é preciso ter conta e ter 18 anos ou
          mais.
        </li>
        <li>
          Quando ela confirma, você recebe um e-mail e a conversa aparece em <strong>Minhas Consultas</strong>. Você pode
          ter um pedido esperando resposta por vez e cancelá-lo na mesma página.
        </li>
        <li>
          Na <strong>Rede</strong>, no menu, ligue <strong>“Aparecer para psicólogas”</strong> no seu perfil para que elas
          também te encontrem. Elas veem seu primeiro nome, idade, cidade e o que te traz, e podem te convidar. O convite
          chega por e-mail e no sino, e você aceita ou recusa na Rede.
        </li>
      </ul>
    ),
  },
  {
    pergunta: "Preciso remarcar ou cancelar uma consulta",
    resposta: (
      <p>
        Remarcações e cancelamentos são combinados diretamente com a sua psicóloga — o
        suporte não mexe em agenda. Fale com ela pelo canal que vocês já usam.
      </p>
    ),
  },
];

/**
 * Dúvidas da psicóloga. Outro público, outras perguntas: aqui ninguém pergunta
 * "como entro na sala", e sim "como cadastro", "como agendo", "onde fica o
 * prontuário". A primeira é a que mais gera confusão — o vínculo entre o
 * cadastro e a conta do paciente é feito pelo e-mail.
 */
const DUVIDAS_PSICOLOGA: Duvida[] = [
  {
    pergunta: "Pediu um código no e-mail para entrar",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          É a confirmação de <strong>aparelho novo</strong>: ela protege o prontuário se a
          sua senha vazar. Digite o código de 6 números que enviamos para o e-mail da conta.
        </li>
        <li>
          Com <strong>“Lembrar deste dispositivo por 30 dias”</strong> marcado, o código não é
          pedido de novo nesse período. Em computador compartilhado, deixe desmarcado: ele volta
          a ser pedido em 12 horas. Limpar os dados do navegador também faz o código ser pedido.
        </li>
        <li>
          <strong>Trocou de celular ou computador:</strong> não precisa fazer nada. Entre
          normalmente e confirme o código uma vez.
        </li>
        <li>
          <strong>Trocou de número:</strong> não muda nada, porque o código vai por e-mail.
        </li>
        <li>
          <strong>Vai trocar de e-mail:</strong> faça a troca em Configurações da conta
          enquanto ainda tem acesso ao antigo.
        </li>
        <li>
          <strong>Perdeu o acesso ao e-mail:</strong> fale com o suporte. Vamos confirmar que
          é você antes de alterar a conta, para ninguém tomar o seu lugar.
        </li>
      </ul>
    ),
  },
  {
    pergunta: "Como cadastro um paciente novo",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          Vá em <strong>Pacientes / Prontuários</strong> e clique em{" "}
          <strong>“Novo Paciente”</strong>.
        </li>
        <li>
          O <strong>e-mail é o dado mais importante</strong>: é ele que liga o cadastro à
          conta do paciente. Use o mesmo e-mail que ele vai usar para entrar (maiúsculas e
          minúsculas não importam). Ao entrar, ele vê o seu convite e clica em{" "}
          <strong>“Aceitar”</strong>; se clicar em “Não sou paciente”, você recebe o aviso no sino.
        </li>
        <li>
          Para avisar o paciente, abra a ficha dele e clique em{" "}
          <strong>“Enviar convite por e-mail”</strong>, no quadro Status: ele recebe o link
          para criar a conta. O convite vale por 30 dias; vencido, envie de novo e ele
          vale mais 30.
        </li>
        <li>
          O telefone vale a pena preencher — sem ele o botão de avisar por WhatsApp fica
          desligado.
        </li>
      </ul>
    ),
  },
  {
    pergunta: "Cadastrei o paciente, mas ele não vê as consultas dele",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          Quase sempre é <strong>e-mail diferente</strong>: o cadastro é ligado à conta
          pelo e-mail, então se ele criou a conta com outro endereço, os dois não se
          encontram.
        </li>
        <li>
          Abra o paciente em <strong>Pacientes / Prontuários</strong> e confira se o e-mail
          é o mesmo que ele usa para entrar. Corrigindo o e-mail, o vínculo acontece sozinho.
        </li>
      </ul>
    ),
  },
  {
    pergunta: "Como trago meus pacientes de uma planilha (Excel)",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          Em <strong>Pacientes / Prontuários</strong>, clique em <strong>“Importar planilha”</strong> e escolha o
          arquivo <strong>.xlsx</strong> ou <strong>.csv</strong>. Se preferir, baixe o modelo ali mesmo.
        </li>
        <li>
          A primeira linha precisa ter os títulos. <strong>Nome</strong> e <strong>E-mail</strong> são obrigatórios;
          Sobrenome, Celular, Data de nascimento, CPF e Endereço entram se tiver. A ordem das colunas não importa.
        </li>
        <li>
          Antes de gravar aparece a prévia, linha a linha: o que entra, o que entra com aviso (um dado opcional
          errado fica em branco) e o que fica de fora, com o motivo. Só grava quando você confirma.
        </li>
        <li>
          Quem já tem ficha com o mesmo e-mail não é cadastrado de novo, e ninguém recebe e-mail. Se os
          pacientes novos passarem do limite do plano, a prévia avisa quantos cabem.
        </li>
      </ul>
    ),
  },
  {
    pergunta: "Como agendo uma consulta",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          Vá em <strong>Agendamentos / Videochamada</strong> e clique em <strong>“Nova Consulta”</strong>
          .
        </li>
        <li>Escolha o paciente, a data, o horário e a duração.</li>
        <li>
          A sala de vídeo é criada junto, sozinha — você não precisa preparar nada antes.
        </li>
        <li>
          Para ver outra semana ou outro mês, use as setas <strong>‹ ›</strong> no alto da
          tela. <strong>“Todas”</strong> mostra todas as consultas de uma vez.
        </li>
      </ul>
    ),
  },
  {
    pergunta: "Como funciona a lista de espera",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          Em <strong>Agendamentos / Videochamada</strong>, clique em <strong>“Lista de espera”</strong> e inclua o
          paciente, com os dias e os períodos que servem para ele (manhã, tarde ou noite) e uma observação.
        </li>
        <li>
          Quando você cancela uma consulta futura, abre a janela <strong>“Horário livre”</strong> com quem da lista
          quer aquele dia e horário. <strong>“Oferecer”</strong> abre o WhatsApp com a mensagem pronta; você lê
          antes de enviar.
        </li>
        <li>
          Na mesma janela vem primeiro o botão para avisar o paciente que teve a consulta cancelada. Ninguém é
          avisado sozinho.
        </li>
      </ul>
    ),
  },
  {
    pergunta: "Como marco férias ou folgas",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          Em <strong>Agendamentos / Videochamada</strong>, toque em <strong>“Férias”</strong>, escolha o primeiro e o último
          dia e toque em <strong>“Marcar férias”</strong>. Vale também para um feriado prolongado ou um dia de folga.
        </li>
        <li>Nesses dias, seus horários de primeira conversa não aparecem na busca de pacientes.</li>
        <li>
          As consultas já marcadas no período continuam na agenda. A janela mostra quantas são, e{" "}
          <strong>“Desmarcar e avisar”</strong> cancela de uma vez as que ainda não aconteceram: cada paciente recebe o aviso por
          e-mail, e a janela mostra o botão para avisar cada um também pelo WhatsApp.
        </li>
        <li>Voltou antes? Apague o período na mesma janela e os horários voltam para a busca.</li>
      </ul>
    ),
  },
  {
    pergunta: "Como apareço na busca para novos pacientes",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          Em <strong>Perfil</strong>, preencha as especialidades e o “Sobre mim” e salve. Depois, no cartão{" "}
          <strong>“Aparecer na busca de pacientes”</strong>, ligue <strong>“Mostrar meu perfil na busca”</strong>, diga
          como você atende e salve.
        </li>
        <li>
          No mesmo cartão, abra horários para uma <strong>primeira conversa</strong> curta e gratuita (15, 20 ou 30
          minutos), por vídeo. Quem ainda não tem psicóloga vê seu perfil em{" "}
          <Link href="/encontrar-psicologa" className="underline underline-offset-4">
            Encontrar psicóloga
          </Link>{" "}
          e pede um desses horários.
        </li>
        <li>
          O pedido chega por e-mail, no sino e no alto de <strong>Agendamentos / Videochamada</strong> (também em{" "}
          <strong>Rede</strong> → <strong>Pedidos recebidos</strong>), com o que a pessoa contou. <strong>“Aceitar”</strong> cadastra o paciente e marca a conversa (ele conta no plano, como qualquer
          paciente novo); <strong>“Recusar”</strong> avisa a pessoa por e-mail, sem motivo.
        </li>
        <li>O valor da sessão nunca aparece no perfil público: vocês combinam na conversa (Código de Ética, art. 20).</li>
      </ul>
    ),
  },
  {
    pergunta: "Como encontro pacientes pela Rede",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          No menu, abra <strong>Rede</strong> → <strong>Pacientes procurando</strong>. Ali estão as pessoas que procuram
          psicóloga e ligaram “Aparecer para psicólogas”, com primeiro nome, idade, cidade e o que contaram.
        </li>
        <li>
          <strong>“Convidar”</strong> manda um convite para a primeira conversa num dos seus horários abertos, com um recado
          se quiser. Para convidar, seu perfil precisa estar ligado na busca.
        </li>
        <li>
          A pessoa recebe o convite por e-mail e no sino, e aceita ou recusa. Se aceitar, ela vira sua paciente e a conversa entra na Agenda. Em{" "}
          <strong>Convites enviados</strong> você acompanha as respostas e cancela um convite.
        </li>
      </ul>
    ),
  },
  {
    pergunta: "Como começo a videochamada",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          Em <strong>Agendamentos / Videochamada</strong>, na consulta, clique em{" "}
          <strong>“Entrar na videochamada”</strong>.
        </li>
        <li>
          Entre sempre pela consulta do dia. Cada consulta tem a sua sala — link antigo
          leva a uma sala vazia.
        </li>
        <li>
          No topo, um <strong>relógio</strong> conta o tempo da consulta a partir da entrada
          do paciente e pisca em vermelho quando chega a zero.
        </li>
      </ul>
    ),
  },
  {
    pergunta: "Como faço uma chamada com mais pessoas (casal, pais e criança)",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          Ao marcar em <strong>“Nova Consulta”</strong>, escolha o paciente e toque nas pessoas em{" "}
          <strong>“Convidar participantes”</strong>. Vale para todas as semanas repetidas.
        </li>
        <li>
          Já na chamada, use o botão <strong>“Convidar participantes”</strong> para incluir alguém na hora.
        </li>
        <li>
          Até <strong>4 pessoas</strong> na chamada, contando você. Cada uma precisa estar cadastrada como
          paciente e entra com a própria conta, pela sala em <strong>“Minhas Consultas”</strong>.
        </li>
        <li>A evolução da sessão fica no prontuário do paciente principal.</li>
      </ul>
    ),
  },
  {
    pergunta: "Como aviso o paciente da consulta",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          Na consulta, o botão verde <strong>“Avisar no WhatsApp”</strong> abre a conversa
          com a mensagem já escrita.
        </li>
        <li>
          <strong>Nada é enviado sozinho</strong>: abre no seu aparelho, você lê, ajusta se
          quiser e envia.
        </li>
        <li>
          Se o botão estiver apagado, é porque o paciente está sem telefone no cadastro.
        </li>
        <li>
          Para avisar todos de uma vez, toque em <strong>“Lembretes de amanhã”</strong>: a lista traz as consultas de hoje ou
          de amanhã, com <strong>“Enviar”</strong> em cada uma, e marca as que já foram.
        </li>
      </ul>
    ),
  },
  {
    pergunta: "Como sei se o paciente confirmou presença",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          Na consulta aparece <strong>“✓ Presença confirmada”</strong>.
        </li>
        <li>
          Você também recebe o aviso na <strong>sineta</strong>, no alto da tela. Clicando
          nele, o sistema leva direto à consulta.
        </li>
      </ul>
    ),
  },
  {
    pergunta: "Como vejo o que recebi e quem não pagou",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          Em <strong>Financeiro</strong> aparecem o recebido, o que falta receber e o total
          previsto. As setas <strong>‹ ›</strong> trocam a semana, o mês ou o ano.
        </li>
        <li>
          Embaixo, <strong>“Quem ainda não pagou”</strong> junta as consultas pendentes de
          cada paciente. <strong>“Cobrar no WhatsApp”</strong> abre o WhatsApp do paciente com a
          mensagem pronta e, se você cadastrou a chave Pix, o código já com o valor para ele pagar;{" "}
          <strong>“Mostrar QR”</strong> é para ele pagar lendo o QR com o celular;{" "}
          <strong>“Marcar pago”</strong> dá baixa.
        </li>
        <li>
          O valor de cada consulta vem do preço padrão do seu <strong>Perfil</strong> e pode
          ser mudado ao agendar.
        </li>
      </ul>
    ),
  },
  {
    pergunta: "Como gero o recibo do paciente (comprovante de pagamento)",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          É o comprovante de pagamento para o paciente. Para o Imposto de Renda, desde 2025 quem atende como pessoa
          física emite no <strong>Receita Saúde</strong> (veja a próxima dúvida, que faz os do mês de uma vez); com CNPJ,
          vale a nota fiscal.
        </li>
        <li>
          No prontuário do paciente, aba <strong>Pagamentos</strong>, clique em <strong>“Gerar recibo”</strong>.
          Escolha o mês e marque as sessões pagas que entram.
        </li>
        <li>
          Para o recibo sair completo, preencha o seu CPF, o seu endereço de atendimento e o CPF do paciente.
          Eles ficam salvos para os próximos recibos. Se quem pagou foi outra pessoa, marque a opção e o recibo
          sai no nome dela.
        </li>
        <li>
          Dá para anexar o print do Pix que o paciente mandou e, em <strong>“Ver e editar”</strong>, mudar o texto
          antes de baixar (por exemplo, “avaliação psicológica” no lugar de “psicoterapia”).
        </li>
        <li>
          Sai em <strong>PDF</strong> ou <strong>Word</strong>. No celular, <strong>“Enviar para…”</strong> manda
          direto pelo WhatsApp ou outro app.
        </li>
      </ul>
    ),
  },
  {
    pergunta: "Como emito todos os recibos do Receita Saúde de uma vez",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          Vale para quem atende como pessoa física (sem CNPJ), que desde 2025 emite cada recibo no Receita Saúde. Em{" "}
          <strong>Financeiro</strong>, escolha o mês nas setas do período e toque em <strong>“Gerar arquivo de…”</strong>, que diz o
          mês e quantas consultas pagas ele tem. Confira as consultas pagas na janela.
        </li>
        <li>
          Complete os CPFs que faltarem (o seu e o de cada paciente ficam salvos). Se quem pagou foi outra pessoa, como o
          responsável de uma criança, marque a opção e informe o CPF dela. Consulta cancelada ou falta que foi paga aparece
          desmarcada: marque só se for emitir o recibo dela.
        </li>
        <li>
          Toque em <strong>“Baixar arquivo”</strong>. No e-CAC, abra o Carnê-Leão, vá em <strong>Escrituração</strong> →{" "}
          <strong>Importar Escrituração</strong>, escolha o arquivo e toque em <strong>Analisar Arquivo</strong> e depois em{" "}
          <strong>Importar</strong>. Os recibos aparecem no app Receita Saúde e na declaração do paciente.
        </li>
        <li>
          Recibo que você já emitiu no app: desmarque antes de baixar, senão sai em dobro. Se errar, no Carnê-Leão,{" "}
          <strong>Histórico da Escrituração</strong> → <strong>Desfazer escrituração</strong>.
        </li>
      </ul>
    ),
  },
  {
    pergunta: "Onde escrevo as anotações da sessão",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          Dentro da sala de vídeo, no painel do lado direito — dá para atender e anotar ao
          mesmo tempo.
        </li>
        <li>
          As anotações <strong>salvam sozinhas</strong> enquanto você digita, e ficam
          guardadas no prontuário daquele paciente.
        </li>
        <li>
          Só você vê esse painel. O paciente, na sala dele, vê apenas o vídeo.
        </li>
      </ul>
    ),
  },
  {
    pergunta: "Como registro uma sessão no prontuário",
    resposta: (
      <p>
        Abra o paciente em <strong>Pacientes / Prontuários</strong> e clique em{" "}
        <strong>“Nova Sessão”</strong>. Ali entram a evolução, o humor e os próximos
        passos — é o registro clínico, diferente das anotações rápidas feitas durante a
        chamada.
      </p>
    ),
  },
  {
    pergunta: "Como baixo o prontuário em PDF ou Word",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          Abra o paciente e clique em <strong>“Baixar prontuário”</strong>, escolhendo PDF
          ou Word.
        </li>
        <li>
          O arquivo é gerado na hora, no seu computador, com os dados, o histórico e todas
          as sessões.
        </li>
        <li>
          Serve como <strong>cópia de segurança e para arquivar</strong>. Vale baixar de
          tempos em tempos.
        </li>
      </ul>
    ),
  },
  {
    pergunta: "Como envio e compartilho documentos do paciente",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          Abra o paciente, vá na aba <strong>Documentos</strong> e clique em{" "}
          <strong>“Enviar documento”</strong>.
        </li>
        <li>
          <strong>“Ver”</strong> abre o arquivo na tela. <strong>“Baixar”</strong> salva o
          original ou, quando dá para converter, em PDF ou Word.
        </li>
        <li>
          Todo documento nasce <strong>privado</strong>. Para o paciente ver, clique em{" "}
          <strong>“Compartilhar”</strong> e escolha o tipo (laudo, parecer, atestado,
          declaração ou relatório). Ele passa a ver e baixar em “Meus documentos”.
        </li>
        <li>
          Mudou de ideia? No mesmo botão, <strong>“Deixar de compartilhar”</strong>.
          Evolução e anotações de sessão não se compartilham.
        </li>
      </ul>
    ),
  },
  {
    pergunta: "Como gero o contrato do paciente",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          O contrato sai do <strong>seu modelo</strong>: o sistema não tem um texto padrão.
          Abra o paciente, vá na aba <strong>TCLE</strong> e clique em{" "}
          <strong>“Meu modelo”</strong>.
        </li>
        <li>
          Envie o seu contrato em PDF ou DOCX, ou escreva direto ali. Os{" "}
          <strong>campos automáticos</strong> (nome do paciente, valor, dia e horário, CRP,
          chave Pix e outros) são preenchidos com os dados de cada paciente.
        </li>
        <li>
          Depois, em cada paciente, clique em <strong>“Gerar contrato (PDF)”</strong>. O
          modelo fica salvo para os próximos.
        </li>
      </ul>
    ),
  },
  {
    pergunta: "Como envio o meu modelo de prontuário (que a Luma segue)",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          Vá em <strong>Pacientes / Prontuários</strong> e clique em{" "}
          <strong>“Meus modelos de prontuário”</strong>.
        </li>
        <li>
          Em <strong>“Enviar modelo (PDF/DOCX)”</strong>, escolha o arquivo do seu modelo. A
          Luma passa a <strong>seguir esse formato</strong> ao montar modelos em branco para você.
          Guardamos apenas o texto do modelo.
        </li>
        <li>
          No mesmo lugar você cria <strong>modelos de anotação</strong> (com nome e conteúdo)
          que viram botões de inserir durante a videochamada e no registro da sessão.
        </li>
      </ul>
    ),
  },
  {
    pergunta: "O nome dos meus pacientes vai para a IA quando uso a Luma",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          O <strong>Vigia</strong> troca por códigos o nome dos pacientes do seu cadastro antes
          de a pergunta sair, e o nome volta na resposta. Está sempre ligado.
        </li>
        <li>
          CPF, CNPJ, cartão, chave Pix, CEP, telefone e e-mail digitados na conversa são
          retirados.
        </li>
        <li>
          Ele reconhece os apelidos mais comuns, como Bia e Gabi. Outro apelido, ou alguém
          que não está no cadastro, pode passar. Na
          conversa, prefira o nome como está na ficha.
        </li>
        <li>
          Em <strong>Configurações da conta</strong>, o cartão <strong>“Vigia da Luma”</strong>{" "}
          mostra o que foi protegido nos últimos 30 dias.
        </li>
      </ul>
    ),
  },
  {
    pergunta: "Como mando mensagem para o paciente",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          No menu, abra <strong>Mensagens</strong>. Ali você conversa por texto com os seus
          pacientes e pode enviar arquivos.
        </li>
        <li>
          O mesmo chat também aparece <strong>dentro da videochamada</strong>, no botão{" "}
          <strong>“Mensagens”</strong>.
        </li>
        <li>Mensagens não lidas aparecem com um número ao lado de “Mensagens”, no menu.</li>
      </ul>
    ),
  },
  {
    pergunta: "Como recebo dos pacientes por Pix",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          Em <strong>Perfil</strong>, no fim da página, cadastre a sua chave Pix em{" "}
          <strong>“Receber dos pacientes por Pix”</strong>.
        </li>
        <li>
          O paciente vê o valor das consultas que já aconteceram e copia um Pix com o valor
          certo. O dinheiro cai <strong>direto na sua conta</strong> — o VozInterior não passa
          por ele e não cobra taxa.
        </li>
        <li>
          Quando ele tocar em “Já paguei”, você recebe um e-mail e um número aparece no menu{" "}
          <strong>Financeiro</strong>. Confira no banco e toque em{" "}
          <strong>“Confirmar recebimento”</strong> (ou “Não recebi”).
        </li>
      </ul>
    ),
  },
  {
    pergunta: "Como indico colegas",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          No menu, abra <strong><RotuloDaIndicacao /></strong>. Lá está o seu link: toque em <strong>“Copiar link”</strong> ou em{" "}
          <strong>“Enviar pelo WhatsApp”</strong>, que abre a mensagem pronta para você escolher o contato.
        </li>
        <li>
          Quando alguém cria a conta por esse link e assina um plano, as duas contas ganham 1 mês grátis. Depois do primeiro
          pagamento da conta nova, o suporte lança o mês nas duas assinaturas.
        </li>
        <li>Na mesma tela você vê quantas pessoas já criaram conta pelo seu link e quantas assinaram.</li>
      </ul>
    ),
  },
  {
    pergunta: "Como mando uma sugestão ou aviso de um problema",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          No menu, abra <strong>Feedback</strong>. Escolha <strong>Sugestão</strong>, <strong>Problema</strong> ou{" "}
          <strong>Elogio</strong>, escreva e toque em <strong>“Enviar feedback”</strong>. A equipe do VozInterior lê cada
          mensagem.
        </li>
        <li>Em um problema, conte em qual tela foi e o que você esperava que acontecesse. Não escreva dados de pacientes.</li>
      </ul>
    ),
  },
  {
    pergunta: "Como troco “psicóloga” por “psicólogo” no sistema",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          Em <strong>Perfil</strong>, no campo <strong>“Como o sistema se refere a você”</strong>, escolha Psicóloga,
          Psicólogo ou Neutro e salve.
        </li>
        <li>
          Muda o nome de itens do seu menu (como a indicação de colegas) e do menu dos seus pacientes: “Minha
          psicóloga”, “Meu psicólogo” ou “Quem me atende”. O convite que o paciente recebe também segue a sua escolha.
        </li>
      </ul>
    ),
  },
  {
    pergunta: "Como funciona o meu plano e o pagamento",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          Cada plano tem um <strong>preço fixo por mês</strong> e um limite de pacientes:
          Sussurro até 11, Voz até 22, Canto até 33 e Coro até 44. Os valores estão em{" "}
          <Link href="/precos" className="text-primary underline underline-offset-4">Preços</Link>.
        </li>
        <li>
          Na aba <strong>Assinatura</strong>, no menu, você vê quantos pacientes do plano
          já usa (ex.: 2 de 11), o valor, até quando está liberada e quantas perguntas à
          Luma já fez hoje.
        </li>
        <li>
          O pagamento é por <strong>Pix</strong>, mensal ou anual (o anual dá 2 meses
          grátis): na aba Assinatura tem o QR code, o “Copiar Pix” e o valor certo. Depois de pagar, toque em
          “Enviar comprovante” — abre o WhatsApp com a mensagem pronta.
        </li>
        <li>
          Em <strong>“Escolha seu plano”</strong> você troca entre Sussurro, Voz, Canto e Coro
          com um clique — os bônus valem na hora e o valor novo entra no próximo Pix. Com
          mais de 44 pacientes, o plano é sob medida: é só conversar pelo WhatsApp.
        </li>
        <li>
          Paciente que encerrou o acompanhamento não precisa contar: abra a ficha dele e
          toque em <strong>“Marcar como inativo”</strong>. Quem só entra nas chamadas em
          grupo também não conta.
        </li>
        <li>
          O <strong>teste grátis de {DIAS_DE_TESTE_GRATIS} dias</strong> começa a contar quando
          você cadastra o primeiro paciente. Para isso, há {DIAS_PARA_O_PRIMEIRO_PACIENTE} dias
          depois da aprovação do seu CRP.
        </li>
        <li>
          Se o teste ou o Pix vencer, agendar, iniciar chamada e a Luma pausam até a
          renovação — seus prontuários continuam abertos para ler e baixar.
        </li>
      </ul>
    ),
  },
  {
    pergunta: "Como instalo o VozInterior no celular ou no computador",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          No menu, clique em <strong>“Instalar o app”</strong> (ou no aviso <strong>“Use como aplicativo”</strong>, no
          alto da tela). Também fica em Configurações da conta, no cartão Aplicativo.
        </li>
        <li>
          <strong>iPhone:</strong> pelo <strong>Safari</strong>, em <strong>Compartilhar</strong> &gt;{" "}
          <strong>Adicionar à Tela de Início</strong>.
        </li>
        <li>
          <strong>Mac com Safari:</strong> menu <strong>Arquivo</strong> &gt; <strong>Adicionar ao Dock</strong>.
        </li>
        <li>Não baixa nada de loja: abre pelo ícone e já com o seu login.</li>
      </ul>
    ),
  },
  {
    pergunta: "Como troco meu e-mail de acesso, minha senha ou meu telefone",
    resposta: (
      <ul className="list-disc pl-5 space-y-1">
        <li>
          No menu, abra <strong>Configurações da conta</strong>. Cada item mostra o valor
          atual antes de você mexer em qualquer coisa.
        </li>
        <li>
          Para trocar e-mail ou senha pedimos a sua <strong>senha atual</strong>. Num
          sistema com prontuário isso importa: sem essa confirmação, quem alcançasse seu
          computador destravado trocaria os dados de acesso e tomaria a conta.
        </li>
        <li>
          Ao trocar o e-mail, enviamos <strong>um código para o e-mail atual e outro para o novo</strong>. A
          troca só vale depois que você <strong>digitar os dois</strong> — até lá, continue entrando com o
          e-mail antigo. Perdeu o acesso ao e-mail atual? Fale com o suporte (no fim desta página): conferimos
          que é você e fazemos a troca.
        </li>
        <li>
          O telefone daqui é o seu contato profissional. Os dados que os pacientes veem
          (bio, formação, valor da consulta) ficam em <strong>Perfil</strong>.
        </li>
      </ul>
    ),
  },
];

/**
 * Página de ajuda — pública, de propósito.
 *
 * A maior parte dos pedidos de suporte é "não consigo entrar". Se esta página
 * exigisse login, ela falharia justamente quando é necessária. Por isso fica
 * fora do DashboardLayout e é acessível deslogado.
 *
 * Duas abas porque são dois públicos com dúvidas que não se cruzam: o paciente
 * nunca vai perguntar como baixar um prontuário, e a psicóloga não precisa
 * caçar a resposta dela no meio das dúvidas de acesso do paciente.
 */
/** O nome do item do menu, como a conta logada o vê ("Indique uma colega", "… um colega" ou "… colegas"). */
function RotuloDaIndicacao() {
  return <>{usePalavrasDaConta().indique}</>;
}

export default function Ajuda() {
  const whats = linkWhatsApp();
  const email = linkEmail();
  const { user, loading, isTherapist } = useRole();

  // Enquanto ninguém escolheu uma aba, ela segue o papel de quem está logado —
  // assim a psicóloga cai direto na parte dela. Deslogado (ou paciente), abre na
  // aba do paciente, que é a maioria. Depois do primeiro clique, manda a escolha.
  const [abaEscolhida, setAbaEscolhida] = useState<string | null>(null);
  const aba = abaEscolhida ?? (isTherapist ? "psicologa" : "paciente");
  // Busca nas perguntas e respostas das duas abas (QA de 09/12/2026).
  const [busca, setBusca] = useState("");
  const achadas = {
    paciente: filtrarDuvidas(DUVIDAS_PACIENTE, busca),
    psicologa: filtrarDuvidas(DUVIDAS_PSICOLOGA, busca),
  };
  // A aba de quem atende segue o gênero escolhido no Perfil (shared/genero.ts); para
  // paciente e visitante, neutra.
  const palavras = usePalavrasDaConta();
  const ROTULO_DA_ABA = { paciente: "Sou paciente", psicologa: isTherapist ? palavras.souProfissional : "Sou profissional" };

  const listaDeDuvidas = (qual: "paciente" | "psicologa", prefixo: string) => {
    const duvidas = achadas[qual];
    const outra = qual === "paciente" ? "psicologa" : "paciente";
    if (busca.trim() && duvidas.length === 0) {
      return (
        <div className="space-y-3 rounded-lg border p-4 text-sm">
          <p className="text-muted-foreground">Nenhuma pergunta sobre “{busca.trim()}” em “{ROTULO_DA_ABA[qual]}”.</p>
          <div className="flex flex-wrap gap-2">
            {achadas[outra].length > 0 && (
              <Button size="sm" onClick={() => setAbaEscolhida(outra)}>
                Ver {achadas[outra].length} em “{ROTULO_DA_ABA[outra]}”
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={() => setBusca("")}>
              Limpar busca
            </Button>
          </div>
        </div>
      );
    }
    return (
      <Accordion type="single" collapsible className="w-full">
        {duvidas.map((d, i) => (
          <AccordionItem key={d.pergunta} value={`${prefixo}-${i}`}>
            <AccordionTrigger className="text-left">{d.pergunta}</AccordionTrigger>
            <AccordionContent className="text-muted-foreground text-sm leading-relaxed">
              {d.resposta}
            </AccordionContent>
          </AccordionItem>
        ))}
      </Accordion>
    );
  };

  const conteudo = (
    <div className="max-w-2xl mx-auto space-y-10">
        <div className="space-y-2">
          <h1 className="text-3xl font-bold text-foreground flex items-center gap-3" data-tour="ajuda">
            <CircleHelp className="w-7 h-7 text-primary" />
            Como podemos ajudar?
          </h1>
          <p className="text-muted-foreground">
            Escolha o seu caso e veja se a dúvida já está respondida. Se não estiver, é só
            chamar a gente.
          </p>
          <Button
            variant="outline"
            size="sm"
            className="mt-1"
            onClick={() => window.dispatchEvent(new Event(OPEN_ONBOARDING_EVENT))}
          >
            <LumaOwlIcon className="w-4 h-4 mr-2" />
            Rever o tour da Luma
          </Button>
        </div>

        <Tabs value={aba} onValueChange={setAbaEscolhida} className="w-full space-y-4">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              placeholder="Buscar na ajuda (ex.: recibo, senha, Pix)"
              aria-label="Buscar na ajuda"
              className="bg-card pl-9 pr-9 [&::-webkit-search-cancel-button]:hidden"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
            />
            {busca && (
              <button
                type="button"
                onClick={() => setBusca("")}
                aria-label="Limpar busca"
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="size-4" />
              </button>
            )}
          </div>
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="paciente">
              {ROTULO_DA_ABA.paciente}
              {busca.trim() ? ` (${achadas.paciente.length})` : ""}
            </TabsTrigger>
            <TabsTrigger value="psicologa">
              {ROTULO_DA_ABA.psicologa}
              {busca.trim() ? ` (${achadas.psicologa.length})` : ""}
            </TabsTrigger>
          </TabsList>
          <p className="sr-only" aria-live="polite">
            {busca.trim() ? `${achadas[aba as "paciente" | "psicologa"].length} perguntas encontradas` : ""}
          </p>
          <TabsContent value="paciente">{listaDeDuvidas("paciente", "pac")}</TabsContent>
          <TabsContent value="psicologa">{listaDeDuvidas("psicologa", "psi")}</TabsContent>
        </Tabs>

        {/* Um cartão por canal, cada um com o seu botão. Antes era um cartão só,
            de fundo quase branco, com o e-mail reduzido a um link miúdo no pé —
            o bloco inteiro sumia na página. Aqui cada canal tem peso próprio, e
            a diferença entre eles fica na frase, não em apagar um dos dois. */}
        <div className="space-y-4">
          <div className="space-y-1">
            <h2 className="text-xl font-semibold text-foreground">
              Ainda precisa de ajuda?
            </h2>
            <p className="text-sm text-muted-foreground">
              Conte o que aconteceu e, se puder, diga em qual tela você estava — isso
              resolve bem mais rápido.
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            {whats && (
              <Card className="border-primary/40">
                <CardContent className="space-y-3">
                  <div className="flex items-center gap-2">
                    <WhatsAppIcon className="w-5 h-5 text-primary" />
                    <span className="font-semibold text-foreground">WhatsApp</span>
                  </div>
                  <p className="text-sm text-muted-foreground">
                    O jeito mais rápido — costumamos responder no mesmo dia.
                  </p>
                  <Button asChild className="w-full">
                    <a href={whats} target="_blank" rel="noreferrer">
                      Chamar no WhatsApp
                    </a>
                  </Button>
                </CardContent>
              </Card>
            )}

            {email && (
              <Card className="border-primary/40">
                <CardContent className="space-y-3">
                  <div className="flex items-center gap-2">
                    <Mail className="w-5 h-5 text-primary" />
                    <span className="font-semibold text-foreground">E-mail</span>
                  </div>
                  <p className="text-sm text-muted-foreground">
                    Para escrever com calma ou mandar uma foto da tela.
                  </p>
                  <Button asChild variant="outline" className="w-full text-foreground">
                    <a href={email}>Enviar e-mail</a>
                  </Button>
                </CardContent>
              </Card>
            )}
          </div>

          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">Também estamos nas redes</p>
            <RedesSociais cartoes />
          </div>
        </div>
    </div>
  );

  // Enquanto o papel não chegou, não escolhe layout: renderizar um e trocar para
  // o outro faria a tela piscar.
  if (loading) return <div className="min-h-screen bg-background" />;

  // Logada, a ajuda é mais uma página do app e mantém o menu lateral. Sem isso,
  // clicar em "Ajuda" no menu jogaria a pessoa numa tela sem navegação nenhuma.
  if (user) return <DashboardLayout>{conteudo}</DashboardLayout>;

  // Deslogada, precisa de layout próprio: o DashboardLayout exige login, e é
  // justamente quem não conseguiu entrar que mais precisa desta página.
  return (
    <div className="min-h-screen bg-background">
      <header className="border-b bg-card/60">
        <div className="max-w-2xl mx-auto px-4 h-16 flex items-center justify-between gap-4">
          <LogoLockup />
          <Button variant="ghost" size="sm" asChild>
            <Link href="/login">
              <ArrowLeft className="w-4 h-4 mr-2" />
              Voltar
            </Link>
          </Button>
        </div>
      </header>
      <main className="px-4 py-10">{conteudo}</main>
    </div>
  );
}
