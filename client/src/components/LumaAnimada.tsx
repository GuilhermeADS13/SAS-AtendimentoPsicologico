import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * A Luma que se mexe no chat (pedido do Guilherme em 2026-12-07: "como o avatar
 * do Muse").
 *
 * O Muse não roda 3D no navegador: é um vídeo curto em loop por estado, mudo,
 * recortado e trocado com um esmaecimento. Aqui é igual:
 * - um MP4 por estado em /luma/<estado>.mp4, gerado no Veo a partir da própria
 *   /luma-3d.webp (256 px, H.264 4:2:0 para tocar também no Safari e no Firefox);
 * - a imagem parada fica por baixo: é o que aparece enquanto o vídeo carrega, se
 *   ele falhar, no iPhone em modo de economia (lá o vídeo não toca sozinho) e para
 *   quem pediu "reduzir movimento" ou economia de dados. Antes dela carregar, o
 *   quadrado já tem a cor do fundo da Luma: nada de caixa vazia ou clara;
 * - o 1º quadro do vídeo é a própria imagem parada. Se a imagem ainda não chegou,
 *   o vídeo entra de uma vez (esmaecer por cima do nada deixava a Luma desbotada
 *   por um instante, QA de 10/12/2026); depois, a troca de estado esmaece em 200 ms;
 * - cada vídeo só é baixado na primeira vez que o estado aparece e continua
 *   montado, para a volta ser instantânea. O "parada" já vem montado junto com o
 *   "chegando", que sempre termina nele;
 * - "chegando" (abriu o chat), "comemorando" (ação confirmada) e "erro" tocam
 *   uma vez só e avisam no fim (`onFimDoLance`); "parada" fica em loop: olhos
 *   abertos ~3,8 s e uma piscada de 167 ms.
 *
 * Saíram em 10/12/2026 (QA): "pensando" (a 28 px a expressão não se lia; o balão
 * mostra três pontos e a Luma pequena fica parada) e "ociosa" (cochilava de olhos
 * em fenda por segundos e parecia travada ou com sono). Os vídeos estão no commit
 * f70fddaa, se um dia voltarem.
 */
export type EstadoDaLuma = "parada" | "chegando" | "comemorando" | "erro";
const UMA_VEZ: EstadoDaLuma[] = ["chegando", "comemorando", "erro"];

function semMovimento(): boolean {
  if (typeof window === "undefined") return true;
  const economia = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
  return Boolean(economia) || Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}

export function LumaAnimada({
  estado = "parada",
  className,
  onFimDoLance,
}: {
  estado?: EstadoDaLuma;
  className?: string;
  onFimDoLance?: () => void;
}) {
  const [soImagem] = useState(semMovimento);
  const [usados, setUsados] = useState<EstadoDaLuma[]>(() => (estado === "chegando" ? ["chegando", "parada"] : [estado]));
  useEffect(() => {
    setUsados((atuais) => (atuais.includes(estado) ? atuais : [...atuais, estado]));
  }, [estado]);

  const imagemRef = useRef<HTMLImageElement>(null);
  const [imagemPronta, setImagemPronta] = useState(false);
  useEffect(() => {
    if (imagemRef.current?.complete) setImagemPronta(true);
  }, []);

  return (
    <span aria-hidden="true" className={cn("relative block shrink-0 overflow-hidden rounded-[28%] bg-[#153f42]", className)}>
      <img
        ref={imagemRef}
        src="/luma-3d.webp"
        alt=""
        onLoad={() => setImagemPronta(true)}
        className="absolute inset-0 size-full object-cover"
      />
      {!soImagem &&
        usados.map((e) => (
          <VideoDaLuma
            key={e}
            estado={e}
            ativo={e === estado}
            suave={imagemPronta}
            onFim={UMA_VEZ.includes(e) ? onFimDoLance : undefined}
          />
        ))}
    </span>
  );
}

function VideoDaLuma({
  estado,
  ativo,
  suave,
  onFim,
}: {
  estado: EstadoDaLuma;
  ativo: boolean;
  suave: boolean;
  onFim?: () => void;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [tocando, setTocando] = useState(false);
  const umaVez = UMA_VEZ.includes(estado);

  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    if (!ativo) {
      video.pause();
      return;
    }
    if (umaVez) video.currentTime = 0;
    // Recusa de autoplay (modo de economia do iPhone): fica a imagem parada.
    video.play().catch(() => {});
    // Aba em segundo plano: pausa para não gastar bateria e segue ao voltar
    // (o lance que já terminou não recomeça).
    const aoTrocarDeAba = () => {
      if (document.hidden) video.pause();
      else if (!video.ended) video.play().catch(() => {});
    };
    document.addEventListener("visibilitychange", aoTrocarDeAba);
    return () => document.removeEventListener("visibilitychange", aoTrocarDeAba);
  }, [ativo, umaVez]);

  return (
    <video
      ref={ref}
      src={`/luma/${estado}.mp4`}
      muted
      playsInline
      loop={!umaVez}
      preload="auto"
      onPlaying={() => setTocando(true)}
      onError={() => setTocando(false)}
      onEnded={onFim}
      className={cn(
        "absolute inset-0 size-full object-cover",
        suave && "transition-opacity duration-200 motion-reduce:transition-none",
        ativo && tocando ? "opacity-100" : "opacity-0",
      )}
    />
  );
}
