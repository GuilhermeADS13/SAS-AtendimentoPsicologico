import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import { contemTodos, recorteDoResultado, termosDaBusca, trechosDestacados } from "@shared/buscaTexto";
import { contarSoEmojis } from "@shared/emoji";
import SeletorDeEmoji from "@/components/SeletorDeEmoji";
import SeletorDeGif from "@/components/SeletorDeGif";
import { idDoGif, marcaDeGif, urlDoGif } from "@shared/gif";
import { podeApagar, podeEditar } from "@shared/chatMensagem";
import { useAuth } from "@/_core/hooks/useAuth";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { uploadChatFile } from "@/lib/supabase";
import { iniciais } from "@/lib/iniciais";
import { FUSO_BR, formatarHora } from "@shared/datas";
import { toast } from "sonner";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { Ban, Check, CheckCheck, ChevronDown, Download, FileText, Loader2, MessageCircle, Paperclip, Pencil, Search, Send, Trash2, X } from "lucide-react";

const MAX_ANEXO_MB = 20;
// Mensagens do mesmo lado com menos que isso de intervalo formam um "bloco" (ficam
// coladas, sem repetir o espaçamento), como em qualquer mensageiro.
const JANELA_DO_BLOCO_MS = 5 * 60 * 1000;

const chaveDoDia = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: FUSO_BR });

/** "Hoje", "Ontem" ou "Quinta, 8 de outubro" — no fuso de Brasília. */
function rotuloDoDia(d: Date, agora: Date): string {
  const chave = chaveDoDia(d);
  if (chave === chaveDoDia(agora)) return "Hoje";
  if (chave === chaveDoDia(new Date(agora.getTime() - 86_400_000))) return "Ontem";
  const texto = d
    .toLocaleDateString("pt-BR", { timeZone: FUSO_BR, weekday: "long", day: "numeric", month: "long" })
    .replace("-feira", "");
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

/** Data na lista de resultados da busca: hora se foi hoje, "Ontem", ou a data. */
function quandoNoResultado(d: Date, agora: Date): string {
  const chave = chaveDoDia(d);
  if (chave === chaveDoDia(agora)) return formatarHora(d);
  if (chave === chaveDoDia(new Date(agora.getTime() - 86_400_000))) return "Ontem";
  return d.toLocaleDateString("pt-BR", { timeZone: FUSO_BR, day: "2-digit", month: "2-digit", year: "numeric" });
}

/** Agrupa as mensagens (já em ordem cronológica) por dia de Brasília. */
function agruparPorDia<T extends { createdAt: Date | string }>(itens: T[]): Array<{ chave: string; itens: T[] }> {
  const dias: Array<{ chave: string; itens: T[] }> = [];
  for (const item of itens) {
    const chave = chaveDoDia(new Date(item.createdAt));
    const ultimo = dias[dias.length - 1];
    if (ultimo && ultimo.chave === chave) ultimo.itens.push(item);
    else dias.push({ chave, itens: [item] });
  }
  return dias;
}

/**
 * Conversa de UM thread do chat. É o mesmo componente usado na página Mensagens e
 * dentro da videochamada (painel estilo Meet) — as duas leem/gravam no mesmo
 * thread (chatMessages), então ficam conectadas. Sem patientId = lado do paciente
 * (o thread é resolvido pela conta). `onClose` mostra o botão de fechar (no painel
 * da chamada).
 */
export default function ChatConversa({
  patientId,
  titulo,
  subtitulo,
  fotoUrl,
  onClose,
  ativo = true,
}: {
  patientId?: number;
  titulo?: string;
  /** Linha abaixo do nome no cabeçalho (ex.: CRP). Some enquanto o outro digita. */
  subtitulo?: string;
  fotoUrl?: string | null;
  onClose?: () => void;
  /**
   * Só faz polling e marca como lido quando está ativo. Na videochamada o painel
   * fica MONTADO (para a animação de deslizar), então sem isso ele marcaria as
   * mensagens como lidas e zeraria o badge de não-lidas mesmo fechado.
   */
  ativo?: boolean;
}) {
  const utils = trpc.useUtils();
  const [texto, setTexto] = useState("");
  const [buscando, setBuscando] = useState(false);
  const [busca, setBusca] = useState("");
  // Busca como no WhatsApp: digitando, aparece a LISTA de resultados; tocar num
  // deles volta para a conversa inteira, rolada até a mensagem, que pisca.
  const [vendoResultados, setVendoResultados] = useState(true);
  const [destacadaId, setDestacadaId] = useState<number | null>(null);
  const listaRef = useRef<HTMLDivElement>(null);
  const [enviando, setEnviando] = useState(false);
  // Editar (como no WhatsApp): o campo de baixo passa a editar a mensagem; o que
  // estava sendo escrito fica guardado e volta ao terminar ou cancelar.
  const [editando, setEditando] = useState<{ id: number; rascunho: string } | null>(null);
  const [apagarId, setApagarId] = useState<number | null>(null);
  const { user } = useAuth();
  const fileRef = useRef<HTMLInputElement>(null);
  const textoRef = useRef<HTMLTextAreaElement>(null);
  const fimRef = useRef<HTMLDivElement>(null);
  const jaRolouRef = useRef(false);

  const q = trpc.chat.messages.useQuery({ patientId }, { refetchInterval: ativo ? 5000 : false, enabled: ativo });
  // Teto do anexo pelo plano da psicóloga (Sussurro 5 MB, Voz 10 MB); 20 enquanto carrega.
  const maxAnexoMb = trpc.chat.limiteDeAnexo.useQuery({ patientId }, { enabled: ativo }).data?.maxMb ?? MAX_ANEXO_MB;
  const role = q.data?.role ?? null;
  const mensagens = q.data?.messages ?? [];

  // Busca a CADA LETRA, como no WhatsApp: procura na conversa já carregada (sem ir
  // ao servidor por tecla), sem diferenciar acento nem maiúscula, e destaca o
  // trecho achado. Antes só buscava no Enter, e "sessao" não achava "sessão".
  const termos = useMemo(() => termosDaBusca(busca), [busca]);
  const buscaAtiva = termos.length > 0;
  // Mais nova primeiro, como na lista do WhatsApp. GIF fica de fora: o texto dele
  // é só a marca `[gif:ID]`, não tem o que achar.
  const resultados = useMemo(
    () =>
      buscaAtiva
        ? mensagens.filter((m) => !!m.content && !idDoGif(m.content) && contemTodos(m.content, termos)).reverse()
        : [],
    [mensagens, termos, buscaAtiva],
  );
  const mostrarResultados = buscaAtiva && vendoResultados;
  const nome = titulo ?? "Conversa";

  // Limpar o campo é do envio de TEXTO (abaixo), não daqui: mandar um GIF ou um
  // arquivo apagava o que a pessoa estava escrevendo.
  const enviar = trpc.chat.send.useMutation({
    onSuccess: () => {
      utils.chat.messages.invalidate();
      utils.chat.threads.invalidate();
    },
    onError: (e) => toast.error(e.message || "Não foi possível enviar."),
  });
  const markRead = trpc.chat.markRead.useMutation();
  const aoMudarMensagem = {
    onSuccess: () => {
      utils.chat.messages.invalidate();
      utils.chat.threads.invalidate();
    },
    onError: (e: { message?: string }) => toast.error(e.message || "Não foi possível alterar a mensagem."),
  };
  const editar = trpc.chat.edit.useMutation(aoMudarMensagem);
  const apagar = trpc.chat.delete.useMutation(aoMudarMensagem);

  const comecarEdicao = (m: { id: number; content: string | null }) => {
    setEditando({ id: m.id, rascunho: editando ? editando.rascunho : texto });
    setTexto(m.content ?? "");
    requestAnimationFrame(() => {
      const el = textoRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
  };
  const cancelarEdicao = () => {
    if (!editando) return;
    setTexto(editando.rascunho);
    setEditando(null);
  };

  // "Está digitando": sinalizo (no máx. 1x a cada 2s enquanto escrevo) e verifico
  // o outro lado por polling curto. É por polling (o chat inteiro é), então tem
  // ~2s de latência — some sozinho pelo TTL do servidor.
  const setTyping = trpc.chat.setTyping.useMutation();
  const ultimoTypingRef = useRef(0);
  const sinalizarDigitando = () => {
    const agora = Date.now();
    if (agora - ultimoTypingRef.current > 2000) {
      ultimoTypingRef.current = agora;
      setTyping.mutate({ patientId });
    }
  };
  const typingQ = trpc.chat.typingStatus.useQuery({ patientId }, { refetchInterval: ativo ? 2000 : false, enabled: ativo });
  const outroDigitando = typingQ.data?.typing ?? false;

  // Marca como lidas as mensagens recebidas quando a conversa está aberta.
  useEffect(() => {
    if (!ativo || !q.data || !role) return;
    const temNaoLida = mensagens.some((m) => m.senderRole !== role && !m.readAt);
    if (!temNaoLida) return;
    markRead.mutate(
      { patientId },
      {
        onSuccess: () => {
          utils.chat.unreadCount.invalidate();
          utils.chat.messages.invalidate();
          utils.chat.threads.invalidate();
        },
      },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data, ativo]);

  // Rola para a última mensagem quando a lista muda (e não estamos buscando). A
  // primeira vez é instantânea — abrir a conversa não deve "rolar" na frente da
  // pessoa; as seguintes (mensagem nova) deslizam.
  useEffect(() => {
    if (buscaAtiva || !mensagens.length) return;
    fimRef.current?.scrollIntoView({ block: "end", behavior: jaRolouRef.current ? "smooth" : "auto" });
    jaRolouRef.current = true;
  }, [mensagens.length, buscaAtiva]);

  // Tocou num resultado: com a conversa inteira já na tela, rola até a mensagem
  // (no meio da área) e tira o destaque depois de um instante.
  useEffect(() => {
    if (vendoResultados || destacadaId == null) return;
    listaRef.current?.querySelector(`[data-msg-id="${destacadaId}"]`)?.scrollIntoView({ block: "center" });
    const t = setTimeout(() => setDestacadaId(null), 2000);
    return () => clearTimeout(t);
  }, [vendoResultados, destacadaId]);

  // O campo cresce com o texto até ~5 linhas (depois rola por dentro).
  useEffect(() => {
    const el = textoRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
  }, [texto]);

  /**
   * Põe o emoji ONDE ESTÁ O CURSOR (não no fim), como no WhatsApp. No celular
   * não devolve o foco ao campo: isso abriria o teclado por cima do seletor.
   */
  const inserirEmoji = (emoji: string) => {
    const el = textoRef.current;
    const ini = el?.selectionStart ?? texto.length;
    const fim = el?.selectionEnd ?? texto.length;
    setTexto(texto.slice(0, ini) + emoji + texto.slice(fim));
    const cursor = ini + emoji.length;
    requestAnimationFrame(() => {
      if (!el) return;
      if (!window.matchMedia("(pointer: coarse)").matches) el.focus();
      el.setSelectionRange(cursor, cursor);
    });
  };

  const handleEnviarTexto = () => {
    const conteudo = texto.trim();
    if (editando) {
      if (!conteudo || editar.isPending) return;
      const original = mensagens.find((m) => m.id === editando.id)?.content;
      if (conteudo === original) return cancelarEdicao(); // nada mudou
      editar.mutate({ messageId: editando.id, patientId, content: conteudo }, { onSuccess: cancelarEdicao });
      return;
    }
    if (!conteudo || enviar.isPending) return;
    enviar.mutate({ patientId, content: conteudo }, { onSuccess: () => setTexto("") });
  };

  const handleAnexo = async (file: File) => {
    if (file.size > maxAnexoMb * 1024 * 1024) {
      toast.error(`Arquivo muito grande (máximo ${maxAnexoMb} MB).`);
      return;
    }
    setEnviando(true);
    try {
      const fileKey = await uploadChatFile(file);
      await enviar.mutateAsync({
        patientId,
        fileKey,
        fileName: file.name,
        fileType: file.type || "application/octet-stream",
        fileSize: file.size,
      });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao enviar o arquivo.");
    } finally {
      setEnviando(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const baixarAnexo = async (messageId: number) => {
    try {
      const r = await utils.chat.attachmentUrl.fetch({ messageId, patientId });
      if (r.url) window.open(r.url, "_blank", "noopener");
      else toast.error("Não foi possível abrir o anexo.");
    } catch {
      toast.error("Não foi possível abrir o anexo.");
    }
  };

  const fecharBusca = () => {
    setBuscando(false);
    setBusca("");
    setVendoResultados(true);
    setDestacadaId(null);
  };

  const agora = new Date();

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Cabeçalho: quem está do outro lado + busca */}
      <div className="flex items-center gap-3 border-b border-border px-3 py-2.5 sm:px-4">
        {onClose && (
          <Button variant="ghost" size="icon" className="size-8 shrink-0" onClick={onClose} title="Fechar chat" aria-label="Fechar chat">
            <X className="size-4" />
          </Button>
        )}
        <Avatar className="size-10 shrink-0">
          {fotoUrl && <AvatarImage src={fotoUrl} alt="" className="object-cover" />}
          <AvatarFallback className="bg-accent text-sm font-semibold text-accent-foreground">
            {iniciais(titulo) || <MessageCircle className="size-4" />}
          </AvatarFallback>
        </Avatar>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold leading-tight text-foreground">{nome}</p>
          <p className={cn("truncate text-xs", outroDigitando ? "font-medium text-primary" : "text-muted-foreground")} aria-live="polite">
            {outroDigitando ? "digitando…" : subtitulo ?? "Conversa privada"}
          </p>
        </div>
        <Button
          variant={buscando ? "secondary" : "ghost"}
          size="icon"
          className="size-9 shrink-0"
          onClick={() => (buscando ? fecharBusca() : setBuscando(true))}
          title={buscando ? "Fechar busca" : "Buscar na conversa"}
          aria-label={buscando ? "Fechar busca" : "Buscar na conversa"}
          aria-pressed={buscando}
        >
          {buscando ? <X className="size-4" /> : <Search className="size-4" />}
        </Button>
      </div>

      {buscando && (
        <div className="space-y-2 border-b border-border bg-muted/30 px-3 py-2.5 sm:px-4">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              autoFocus
              value={busca}
              onChange={(e) => {
                setBusca(e.target.value);
                setVendoResultados(true);
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  // Marca como tratado: na chamada, o Esc também fecha a gaveta do chat.
                  e.preventDefault();
                  fecharBusca();
                }
              }}
              placeholder="Buscar nas mensagens"
              className="h-9 bg-card pl-9"
              aria-label="Buscar nas mensagens"
            />
          </div>
          {buscaAtiva && (
            <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <p aria-live="polite">
                {resultados.length === 0
                  ? `Nada encontrado para “${busca.trim()}”.`
                  : `${resultados.length} ${resultados.length === 1 ? "mensagem encontrada" : "mensagens encontradas"} para “${busca.trim()}”.`}
              </p>
              {!vendoResultados && resultados.length > 0 && (
                <button
                  type="button"
                  onClick={() => setVendoResultados(true)}
                  className="shrink-0 font-medium text-primary hover:underline focus-visible:underline focus-visible:outline-none"
                >
                  Ver resultados
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Mensagens */}
      <div ref={listaRef} className="min-h-0 flex-1 overflow-y-auto bg-muted/30 px-3 py-4 sm:px-4">
        {q.isLoading ? (
          <div className="space-y-3" aria-label="Carregando mensagens">
            <Skeleton className="h-10 w-2/3 rounded-2xl" />
            <Skeleton className="ml-auto h-10 w-1/2 rounded-2xl" />
            <Skeleton className="h-14 w-3/5 rounded-2xl" />
          </div>
        ) : mostrarResultados && resultados.length > 0 ? (
          <ul className="overflow-hidden rounded-xl border bg-card" aria-label="Resultados da busca">
            {resultados.map((m) => {
              const minha = m.senderRole === role;
              return (
                <li key={m.id} className="border-b border-border/60 last:border-b-0">
                  <button
                    type="button"
                    onClick={() => {
                      setDestacadaId(m.id);
                      setVendoResultados(false);
                    }}
                    className="w-full px-4 py-2.5 text-left transition-colors hover:bg-accent/60 focus-visible:bg-accent focus-visible:outline-none"
                  >
                    <span className="block text-[11px] tabular-nums text-muted-foreground">
                      {quandoNoResultado(new Date(m.createdAt), agora)}
                    </span>
                    <span className="mt-0.5 flex min-w-0 items-center gap-1 text-sm text-foreground">
                      {minha &&
                        (m.readAt ? (
                          <CheckCheck className="size-3.5 shrink-0 text-muted-foreground" aria-label="Lida" />
                        ) : (
                          <Check className="size-3.5 shrink-0 text-muted-foreground" aria-label="Enviada" />
                        ))}
                      <span className="truncate">
                        {trechosDestacados(recorteDoResultado(m.content ?? "", termos), termos).map((t, k) =>
                          t.destaque ? (
                            <strong key={k} className="font-semibold text-primary">
                              {t.texto}
                            </strong>
                          ) : (
                            <Fragment key={k}>{t.texto}</Fragment>
                          ),
                        )}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (mostrarResultados ? resultados.length : mensagens.length) === 0 ? (
          <div className="flex h-full flex-col items-center justify-center px-6 py-10 text-center">
            <span className="flex size-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
              {buscaAtiva ? <Search className="size-6" /> : <MessageCircle className="size-6" />}
            </span>
            <p className="mt-4 font-medium text-foreground">
              {buscaAtiva ? "Nenhuma mensagem encontrada" : "Nenhuma mensagem ainda"}
            </p>
            <p className="mt-1 max-w-xs text-sm text-muted-foreground">
              {buscaAtiva
                ? "Tente outra palavra ou feche a busca para ver a conversa inteira."
                : `Escreva abaixo para começar. Você também pode enviar arquivos de até ${maxAnexoMb} MB.`}
            </p>
          </div>
        ) : (
          <div className="flex flex-col">
            {/* Um bloco por dia: o rótulo gruda no topo só enquanto o SEU dia está
                visível e é empurrado pelo do dia seguinte. Numa lista única, todos
                grudavam no mesmo lugar e ficavam empilhados um sobre o outro. */}
            {agruparPorDia(mensagens).map(({ chave, itens }) => (
              <section key={chave} className="pb-2">
                <div className="sticky top-0 z-10 flex justify-center py-1.5" aria-hidden>
                  <span className="rounded-full border bg-card/95 px-3 py-0.5 text-[11px] font-medium text-muted-foreground shadow-sm backdrop-blur">
                    {rotuloDoDia(new Date(itens[0].createdAt), agora)}
                  </span>
                </div>
                <ol className="flex flex-col">
            {itens.map((m, i) => {
              const minha = m.senderRole === role;
              const quando = new Date(m.createdAt);
              const anterior = itens[i - 1];
              const mesmoBloco =
                !!anterior &&
                anterior.senderRole === m.senderRole &&
                quando.getTime() - new Date(anterior.createdAt).getTime() < JANELA_DO_BLOCO_MS;
              // Só emojis (até 3) aparecem grandes e sem balão, como no WhatsApp.
              const qtdEmojis = m.content && !m.fileKey ? contarSoEmojis(m.content) : 0;
              const gifId = m.fileKey ? null : idDoGif(m.content);
              const emojiGrande = !gifId && qtdEmojis > 0 && qtdEmojis <= 3;
              // GIF e emoji grande vão sem balão, direto sobre o fundo da conversa.
              const semBalao = emojiGrande || !!gifId;
              const meuId = user?.id ?? -1;
              const daPraEditar = podeEditar(m, meuId, agora);
              const daPraApagar = podeApagar(m, meuId, agora);
              return (
                <Fragment key={m.id}>
                  <li
                    data-msg-id={m.id}
                    className={cn(
                      "group flex items-center rounded-xl transition-colors duration-700",
                      minha ? "justify-end" : "justify-start",
                      mesmoBloco ? "mt-0.5" : i === 0 ? "mt-1" : "mt-3",
                      // A mensagem aberta pela busca pisca, para o olho achá-la.
                      destacadaId === m.id && "bg-amber-300/40 dark:bg-amber-400/25",
                    )}
                  >
                    {/* Opções da PRÓPRIA mensagem, enquanto o prazo vale. No mouse,
                        aparecem ao passar por cima (como a setinha do WhatsApp Web);
                        no toque, ficam sempre visíveis, discretas. */}
                    {(daPraEditar || daPraApagar) && (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <button
                            type="button"
                            aria-label="Opções da mensagem"
                            className="mr-1 flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-opacity hover:bg-accent hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100"
                          >
                            <ChevronDown className="size-4" />
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          {daPraEditar && (
                            <DropdownMenuItem onSelect={() => comecarEdicao(m)}>
                              <Pencil /> Editar
                            </DropdownMenuItem>
                          )}
                          {daPraApagar && (
                            <DropdownMenuItem variant="destructive" onSelect={() => setApagarId(m.id)}>
                              <Trash2 /> Apagar para todos
                            </DropdownMenuItem>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                    <div
                      className={cn(
                        "max-w-[85%] rounded-2xl text-sm sm:max-w-[75%]",
                        semBalao
                          ? "px-1 text-foreground"
                          : [
                              "px-3.5 py-2 shadow-[0_1px_2px_rgb(0_0_0/0.06)]",
                              minha ? "bg-primary text-primary-foreground" : "border bg-card text-foreground",
                              minha && !mesmoBloco && "rounded-tr-md",
                              !minha && !mesmoBloco && "rounded-tl-md",
                            ],
                      )}
                    >
                      {m.deletedAt ? (
                        <p className="flex items-center gap-1.5 italic opacity-80">
                          <Ban className="size-3.5 shrink-0" aria-hidden />
                          {minha ? "Você apagou esta mensagem" : "Esta mensagem foi apagada"}
                        </p>
                      ) : gifId ? (
                        <img
                          src={urlDoGif(gifId)}
                          alt="GIF"
                          loading="lazy"
                          className={cn("block w-[200px] max-w-full rounded-xl bg-muted", minha && "ml-auto")}
                        />
                      ) : m.content && (
                        <p
                          className={cn(
                            "whitespace-pre-wrap break-words",
                            emojiGrande
                              ? cn("leading-tight", qtdEmojis === 1 ? "text-5xl" : qtdEmojis === 2 ? "text-4xl" : "text-3xl", minha && "text-right")
                              : "leading-relaxed",
                          )}
                        >
                          {buscaAtiva
                            ? trechosDestacados(m.content, termos).map((t, k) =>
                                t.destaque ? (
                                  <mark
                                    key={k}
                                    className={cn(
                                      "rounded-sm",
                                      minha ? "bg-white/35 text-primary-foreground" : "bg-amber-200 text-foreground dark:bg-amber-400/40",
                                    )}
                                  >
                                    {t.texto}
                                  </mark>
                                ) : (
                                  <Fragment key={k}>{t.texto}</Fragment>
                                ),
                              )
                            : m.content}
                        </p>
                      )}
                      {m.fileKey && (
                        <button
                          type="button"
                          onClick={() => baixarAnexo(m.id)}
                          className={cn(
                            "group my-1 flex w-full min-w-[12rem] items-center gap-3 rounded-xl p-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2",
                            minha
                              ? "bg-white/15 hover:bg-white/25 focus-visible:ring-white/70"
                              : "bg-muted hover:bg-accent focus-visible:ring-ring",
                          )}
                          aria-label={`Abrir o anexo ${m.fileName || ""}`}
                        >
                          <span
                            className={cn(
                              "flex size-9 shrink-0 items-center justify-center rounded-lg",
                              minha ? "bg-white/20" : "bg-primary/10 text-primary",
                            )}
                          >
                            <FileText className="size-4" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium">{m.fileName || "Anexo"}</span>
                            <span className={cn("text-xs", minha ? "text-primary-foreground/75" : "text-muted-foreground")}>
                              Toque para abrir
                            </span>
                          </span>
                          <Download className="size-4 shrink-0 opacity-70 transition-opacity group-hover:opacity-100" />
                        </button>
                      )}
                      <p
                        className={cn(
                          "mt-0.5 flex items-center justify-end gap-1 text-[10px] tabular-nums",
                          // Sem balão, a hora fica sobre o fundo da conversa: cor neutra.
                          minha && !semBalao ? "text-primary-foreground/75" : "text-muted-foreground",
                        )}
                      >
                        {m.editedAt && !m.deletedAt && <span className="italic">Editada</span>}
                        {formatarHora(quando)}
                        {minha &&
                          (m.readAt ? (
                            <CheckCheck className="size-3.5" aria-label="Lida" />
                          ) : (
                            <Check className="size-3.5" aria-label="Enviada" />
                          ))}
                      </p>
                    </div>
                  </li>
                </Fragment>
              );
            })}
                </ol>
              </section>
            ))}
            {outroDigitando && !buscaAtiva && (
              <div className="mt-1 flex justify-start" aria-label={`${nome} está digitando`}>
                <span className="flex items-center gap-1 rounded-2xl rounded-tl-md border bg-card px-3.5 py-3 shadow-[0_1px_2px_rgb(0_0_0/0.06)]">
                  {[0, 150, 300].map((atraso) => (
                    <span
                      key={atraso}
                      className="size-1.5 animate-bounce rounded-full bg-muted-foreground/60 motion-reduce:animate-none"
                      style={{ animationDelay: `${atraso}ms` }}
                    />
                  ))}
                </span>
              </div>
            )}
          </div>
        )}
        <div ref={fimRef} />
      </div>

      {/* Composer (alvo do passo "Mensagens" do tour do paciente: o card inteiro
          do chat é mais alto que a tela e o destaque não mostrava nada útil). */}
      <div data-tour="chat-composer" className="border-t border-border bg-card p-2.5 sm:p-3">
        <input
          ref={fileRef}
          type="file"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) handleAnexo(f);
          }}
        />
        {editando && (
          <div className="mb-2 flex items-center gap-2 rounded-xl border-l-4 border-primary bg-primary/5 px-3 py-1.5">
            <Pencil className="size-3.5 shrink-0 text-primary" aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-primary">Editando mensagem</p>
              <p className="truncate text-xs text-muted-foreground">
                {mensagens.find((m) => m.id === editando.id)?.content}
              </p>
            </div>
            <Button
              variant="ghost"
              size="icon"
              className="size-7 shrink-0"
              onClick={cancelarEdicao}
              title="Cancelar edição (Esc)"
              aria-label="Cancelar edição"
            >
              <X className="size-4" />
            </Button>
          </div>
        )}
        <div className="flex items-end gap-0.5 rounded-2xl sm:gap-1.5 border bg-background p-1.5 transition-colors focus-within:border-primary/50 focus-within:ring-2 focus-within:ring-primary/15">
          {/* Editando, só o texto muda: anexo e GIF não fazem sentido aqui. */}
          {!editando && (
            <Button
              variant="ghost"
              size="icon"
              className="size-8 shrink-0 rounded-xl text-muted-foreground hover:text-foreground sm:size-9"
              disabled={enviando}
              onClick={() => fileRef.current?.click()}
              title={`Anexar arquivo (até ${maxAnexoMb} MB)`}
              aria-label="Anexar arquivo"
            >
              {enviando ? <Loader2 className="size-5 animate-spin" /> : <Paperclip className="size-5" />}
            </Button>
          )}
          <SeletorDeEmoji aoEscolher={inserirEmoji} disabled={enviando} />
          {!editando && (
            <SeletorDeGif aoEscolher={(id) => enviar.mutate({ patientId, content: marcaDeGif(id) })} disabled={enviando} />
          )}
          <Textarea
            ref={textoRef}
            value={texto}
            onChange={(e) => {
              setTexto(e.target.value);
              sinalizarDigitando();
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleEnviarTexto();
              }
              if (e.key === "Escape" && editando) {
                e.preventDefault();
                cancelarEdicao();
              }
            }}
            placeholder={enviando ? "Enviando o arquivo…" : "Escreva uma mensagem"}
            aria-label={editando ? "Editar mensagem" : `Mensagem para ${nome}`}
            rows={1}
            className="max-h-32 min-h-9 flex-1 resize-none border-0 bg-transparent px-1.5 py-2 shadow-none focus-visible:ring-0 dark:bg-transparent"
          />
          <Button
            size="icon"
            className="size-9 shrink-0 rounded-xl"
            disabled={!texto.trim() || enviar.isPending || editar.isPending}
            onClick={handleEnviarTexto}
            title={editando ? "Salvar edição (Enter)" : "Enviar (Enter)"}
            aria-label={editando ? "Salvar edição" : "Enviar mensagem"}
          >
            {(enviar.isPending && !enviando) || editar.isPending ? (
              <Loader2 className="size-4 animate-spin" />
            ) : editando ? (
              <Check className="size-4" />
            ) : (
              <Send className="size-4" />
            )}
          </Button>
        </div>
        <p className="mt-1.5 hidden px-1 text-[11px] text-muted-foreground sm:block">
          {editando ? "Enter salva · Esc cancela" : "Enter envia · Shift + Enter quebra a linha"}
        </p>
      </div>

      <AlertDialog open={apagarId != null} onOpenChange={(aberto) => !aberto && setApagarId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Apagar para todos?</AlertDialogTitle>
            <AlertDialogDescription>
              A mensagem some para você e para {titulo ?? "a outra pessoa"}. No lugar dela fica “Mensagem apagada”. Não dá
              para desfazer.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                if (apagarId != null) {
                  if (editando?.id === apagarId) cancelarEdicao();
                  apagar.mutate({ messageId: apagarId, patientId });
                }
                setApagarId(null);
              }}
              className="bg-destructive text-white hover:bg-destructive/90"
            >
              Apagar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
