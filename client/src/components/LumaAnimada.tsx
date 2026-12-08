import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * A Luma que se mexe no chat (pedido do Guilherme em 2026-12-07: "como o avatar
 * do Muse").
 *
 * O Muse não roda 3D no navegador: é um vídeo curto em loop por estado, mudo,
 * recortado e trocado com um esmaecimento de 0,5 s. Aqui é igual:
 * - um MP4 por estado em /luma/<estado>.mp4, gerado no Veo a partir da própria
 *   /luma-3d.webp e emendado para o loop não pular;
 * - a imagem parada fica por baixo: é o que aparece enquanto o vídeo carrega, se
 *   ele falhar, no iPhone em modo de economia (lá o vídeo não toca sozinho) e para
 *   quem pediu "reduzir movimento" ou economia de dados;
 * - cada vídeo só é baixado na primeira vez que o estado aparece e continua
 *   montado, para a volta ser instantânea;
 * - "chegando" (abriu o chat), "comemorando" (ação confirmada) e "erro" tocam
 *   uma vez só e avisam no fim (`onFimDoLance`); "parada", "pensando" e
 *   "ociosa" (ninguém mexe há um tempo) ficam em loop.
 */
export type EstadoDaLuma = "parada" | "pensando" | "ociosa" | "chegando" | "comemorando" | "erro";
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
  const [usados, setUsados] = useState<EstadoDaLuma[]>([estado]);
  useEffect(() => {
    setUsados((atuais) => (atuais.includes(estado) ? atuais : [...atuais, estado]));
  }, [estado]);

  return (
    <span aria-hidden="true" className={cn("relative block shrink-0 overflow-hidden rounded-[28%]", className)}>
      <img src="/luma-3d.webp" alt="" className="absolute inset-0 size-full object-cover" />
      {!soImagem &&
        usados.map((e) => (
          <VideoDaLuma key={e} estado={e} ativo={e === estado} onFim={UMA_VEZ.includes(e) ? onFimDoLance : undefined} />
        ))}
    </span>
  );
}

function VideoDaLuma({ estado, ativo, onFim }: { estado: EstadoDaLuma; ativo: boolean; onFim?: () => void }) {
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
        "absolute inset-0 size-full object-cover transition-opacity duration-500 motion-reduce:transition-none",
        ativo && tocando ? "opacity-100" : "opacity-0",
      )}
    />
  );
}
