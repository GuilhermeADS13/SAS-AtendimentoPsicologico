/**
 * Avisos periódicos do admin no Telegram (pedido de 17/12/2026), rodados pelo ciclo de
 * 15 minutos (rodarCicloDeNotificacoes):
 * - toda semana, a partir de segunda às 9h de Brasília, o resultado do verificador de
 *   contas (server/verificador.ts), só se ele achou algo;
 * - no dia 5 de cada mês, às 9h, o lembrete de ler os feedbacks das assinantes. Se o
 *   servidor estiver fora do ar no dia 5, sai no primeiro ciclo até o dia 10.
 * A tabela "avisosDoAdmin" guarda o que já saiu: um deploy no meio do dia não repete.
 * O texto passa por um serviço de fora (server/telegram.ts): só números e o link.
 */
import { and, count, eq, gte, isNull, lt } from "drizzle-orm";
import { avisosDoAdmin, feedbacks } from "../drizzle/schema";
import { instanteEmBrasilia, partesEmBrasilia } from "../shared/datas";
import { somarDias } from "../shared/lembretesDoDia";
import type { getDb } from "./db";
import { appUrl } from "./notifications";
import { enviarTelegram } from "./telegram";
import { verificarContas } from "./verificador";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

/** Quais avisos cabem agora, pela hora de Brasília (chave = o que já saiu). */
export function avisosQueCabem(agora: Date): { verificador: string | null; feedbacks: string | null } {
  const { data, hora } = partesEmBrasilia(agora);
  const diaDaSemana = new Date(`${data}T12:00:00Z`).getUTCDay(); // 0 = domingo
  const segunda = somarDias(data, -((diaDaSemana + 6) % 7));
  const dia = Number(data.slice(8, 10));
  return {
    verificador: data === segunda && hora < "09:00" ? null : `verificador:${segunda}`,
    feedbacks: dia >= 5 && dia <= 10 && (dia > 5 || hora >= "09:00") ? `feedbacks:${data.slice(0, 7)}` : null,
  };
}

/** O mês anterior ao de agora, em Brasília: nome e o intervalo [início, fim). */
export function mesAnterior(agora: Date): { nome: string; inicio: Date; fim: Date } {
  const [ano, mes] = partesEmBrasilia(agora).data.split("-").map(Number);
  const anterior = new Date(Date.UTC(ano, mes - 2, 1));
  return {
    nome: new Intl.DateTimeFormat("pt-BR", { month: "long", timeZone: "UTC" }).format(anterior),
    inicio: instanteEmBrasilia(anterior.toISOString().slice(0, 10), "00:00"),
    fim: instanteEmBrasilia(`${ano}-${String(mes).padStart(2, "0")}-01`, "00:00"),
  };
}

export function textoDoVerificador(resolver: number, olhar: number): string | null {
  if (!resolver && !olhar) return null;
  const partes = [resolver && `${resolver} para resolver`, olhar && `${olhar} para olhar`].filter(Boolean).join(" e ");
  return `Verificador semanal do VozInterior: ${partes}. Confira: ${appUrl()}/solicitacoes`;
}

export function textoDosFeedbacks(mes: string, doMes: number, semLer: number): string {
  const link = `${appUrl()}/feedbacks`;
  if (!doMes && !semLer) return `Dia 5 no VozInterior: nenhum feedback das assinantes em ${mes}. ${link}`;
  const chegaram = !doMes ? "não chegou nenhum" : doMes === 1 ? "chegou 1" : `chegaram ${doMes}`;
  const pendentes = !semLer ? "todos já lidos" : semLer === 1 ? "1 ainda sem ler" : `${semLer} ainda sem ler`;
  return `Dia 5: hora de ler os feedbacks das assinantes do VozInterior. Em ${mes} ${chegaram}; ${pendentes}. Abra: ${link}`;
}

async function textoDaSemana(db: Db, agora: Date): Promise<string | null> {
  const { achados } = await verificarContas(db, agora);
  const resolver = achados.filter((a) => a.nivel === "atencao").length;
  return textoDoVerificador(resolver, achados.length - resolver);
}

async function textoDoMes(db: Db, agora: Date): Promise<string> {
  const mes = mesAnterior(agora);
  const [doMes] = await db
    .select({ n: count() })
    .from(feedbacks)
    .where(and(gte(feedbacks.createdAt, mes.inicio), lt(feedbacks.createdAt, mes.fim)));
  const [semLer] = await db.select({ n: count() }).from(feedbacks).where(isNull(feedbacks.lidoEm));
  return textoDosFeedbacks(mes.nome, doMes?.n ?? 0, semLer?.n ?? 0);
}

/** Manda o que cabe agora e ainda não saiu. Devolve as chaves enviadas. Nunca lança. */
export async function rodarAvisosDoAdmin(db: Db, agora: Date = new Date()): Promise<string[]> {
  const enviados: string[] = [];
  const cabem = avisosQueCabem(agora);
  for (const chave of [cabem.verificador, cabem.feedbacks]) {
    if (!chave) continue;
    let reservou = false;
    try {
      // Reserva antes de montar e mandar: dois ciclos ao mesmo tempo não mandam duas vezes.
      reservou = (await db.insert(avisosDoAdmin).values({ chave }).onConflictDoNothing().returning()).length > 0;
      if (!reservou) continue;
      const texto = chave.startsWith("verificador:") ? await textoDaSemana(db, agora) : await textoDoMes(db, agora);
      // Sem Telegram configurado (false), fica como feito: tentar a cada 15 min não adianta.
      if (texto && (await enviarTelegram(texto))) enviados.push(chave);
    } catch (erro) {
      // Falhou no meio: solta a reserva para o próximo ciclo tentar de novo.
      if (reservou) await db.delete(avisosDoAdmin).where(eq(avisosDoAdmin.chave, chave)).catch(() => {});
      console.warn(`[AvisosDoAdmin] ${chave} não saiu:`, erro instanceof Error ? erro.message : erro);
    }
  }
  return enviados;
}
