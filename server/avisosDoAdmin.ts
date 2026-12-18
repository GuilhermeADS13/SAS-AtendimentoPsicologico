/**
 * Avisos periódicos do admin no Telegram (pedido de 17/12/2026), rodados pelo ciclo de
 * 15 minutos (rodarCicloDeNotificacoes):
 * - toda semana, a partir de segunda às 9h de Brasília, o resultado do verificador de
 *   contas (server/verificador.ts), por tipo de problema, sem os itens que o admin
 *   ignorou, e só se sobrou algo;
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
import { verificarContas, type Achado, type RegraDoAchado } from "./verificador";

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

const p = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/** Uma linha por tipo de problema: `q` = consultas, chamadas ou avisos; `n` = quantos itens (contas). */
const RESUMO_DA_REGRA: Record<RegraDoAchado, (q: number, n: number) => string> = {
  psicologa_sem_cadastro: (_q, n) => p(n, "psicóloga sem cadastro profissional", "psicólogas sem cadastro profissional"),
  cadastro_em_conta_de_paciente: (_q, n) => p(n, "cadastro profissional em conta de paciente", "cadastros profissionais em conta de paciente"),
  convite_nao_aceito: (_q, n) => p(n, "conta que não aceitou o convite da ficha", "contas que não aceitaram o convite da ficha"),
  convite_vencido: (_q, n) => p(n, "convite vencido", "convites vencidos"),
  conta_sem_psicologa: (_q, n) => p(n, "conta de paciente sem psicóloga", "contas de paciente sem psicóloga"),
  email_repetido: (_q, n) => p(n, "e-mail repetido em mais de uma conta", "e-mails repetidos em mais de uma conta"),
  email_nao_confirmado: (_q, n) => p(n, "conta sem e-mail confirmado", "contas sem e-mail confirmado"),
  logins_indisponiveis: () => "não deu para ler os logins",
  consultas_sem_desfecho: (q, n) =>
    `${p(q, "consulta passada sem desfecho", "consultas passadas sem desfecho")} (${p(n, "psicóloga", "psicólogas")})`,
  chamadas_abertas: (q) => p(q, "videochamada aberta", "videochamadas abertas"),
  avisos_que_falharam: (q) => p(q, "aviso por e-mail que falhou", "avisos por e-mail que falharam"),
  fila_parada: (q) => p(q, "aviso parado na fila", "avisos parados na fila"),
  paciente_sem_entrar: (_q, n) => p(n, "paciente com consulta sem entrar no app", "pacientes com consulta sem entrar no app"),
  sem_assinatura: (_q, n) => p(n, "psicóloga sem assinatura", "psicólogas sem assinatura"),
  acesso_vencido: (_q, n) => p(n, "acesso vencido", "acessos vencidos"),
  plano_subiu: (_q, n) => p(n, "plano que subiu pelo número de pacientes", "planos que subiram pelo número de pacientes"),
};

/** Resumo da semana por tipo de problema, sem nomes. Sem nada (fora os ignorados), não manda. */
export function textoDoVerificador(achados: Pick<Achado, "regra" | "nivel" | "quantidade" | "ignorado">[]): string | null {
  const linha = (nivel: Achado["nivel"]) => {
    const porRegra = new Map<RegraDoAchado, { q: number; n: number }>();
    for (const a of achados) {
      if (a.ignorado || a.nivel !== nivel) continue;
      const soma = porRegra.get(a.regra) ?? { q: 0, n: 0 };
      porRegra.set(a.regra, { q: soma.q + a.quantidade, n: soma.n + 1 });
    }
    return Array.from(porRegra, ([regra, { q, n }]) => RESUMO_DA_REGRA[regra](q, n)).join("; ");
  };
  const resolver = linha("atencao");
  const olhar = linha("aviso");
  if (!resolver && !olhar) return null;
  return [
    "Verificador semanal do VozInterior",
    resolver && `Para resolver: ${resolver}.`,
    olhar && `Para olhar: ${olhar}.`,
    `Confira: ${appUrl()}/solicitacoes`,
  ].filter(Boolean).join("\n");
}

export function textoDosFeedbacks(mes: string, doMes: number, semLer: number): string {
  const link = `${appUrl()}/feedbacks`;
  if (!doMes && !semLer) return `Dia 5 no VozInterior: nenhum feedback das assinantes em ${mes}. ${link}`;
  const chegaram = !doMes ? "não chegou nenhum" : doMes === 1 ? "chegou 1" : `chegaram ${doMes}`;
  const pendentes = !semLer ? "todos já lidos" : semLer === 1 ? "1 ainda sem ler" : `${semLer} ainda sem ler`;
  return `Dia 5: hora de ler os feedbacks das assinantes do VozInterior. Em ${mes} ${chegaram}; ${pendentes}. Abra: ${link}`;
}

async function textoDaSemana(db: Db, agora: Date): Promise<string | null> {
  return textoDoVerificador((await verificarContas(db, agora)).achados);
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
