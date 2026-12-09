import { randomBytes } from "node:crypto";

/**
 * Confirmação das ações de ESCRITA da Luma (agendar, remarcar, cancelar, pagamento).
 *
 * Antes, a trava era um booleano no schema da ferramenta (`confirmadoPeloUsuario`):
 * o servidor executava porque o MODELO afirmava que a terapeuta havia confirmado.
 * Um modelo aberto que alucinasse `true` na primeira chamada escrevia na agenda
 * real sem nenhum "sim" humano — prompt não é controle de acesso.
 *
 * A autoridade é do servidor. A ferramenta não executa nada: registra a ação
 * completa (ferramenta + parâmetros + resumo legível) e devolve um código, que a
 * interface mostra num cartão com "Confirmar". Só o clique da terapeuta
 * (`confirmPendingActionByHuman`, numa requisição autenticada dela) executa, e o
 * modelo não participa da decisão.
 *
 * Até 07/12/2026 havia também o caminho por texto: o agente devolvia o código
 * depois de um "sim". A auditoria daquele dia mostrou que o servidor não tinha
 * como saber se a resposta foi mesmo um sim (um "não" passava, se o modelo
 * chamasse a ferramenta), e o Guilherme decidiu: só pelo botão. "Agora não"
 * revoga o código (`revokePendingAction`) e uma proposta nova revoga as anteriores
 * da mesma terapeuta: vale só o cartão que está na tela.
 *
 * O estado vive em memória: o TTL é curto e, no pior caso (restart, segunda
 * instância), o código é recusado e a terapeuta pede de novo — falha fechada,
 * nunca aberta.
 */

const MAX_PENDING_ACTIONS = 500;

export type PendingActionParams = Record<string, string | number | boolean | null | undefined>;

export type PendingAction = {
  therapistId: number;
  toolName: string;
  params: PendingActionParams;
  /** Texto que a terapeuta lê antes de confirmar. */
  resumo: string;
};

type PendingActionRecord = PendingAction & { expiresAt: number };

export type ConfirmationRejection = "missing" | "unknown" | "expired" | "foreign";

export type HumanConfirmationResult =
  | { ok: true; action: PendingAction }
  | { ok: false; reason: ConfirmationRejection; message: string };

const pendingActions = new Map<string, PendingActionRecord>();

export function getConfirmationTtlMs(env: NodeJS.ProcessEnv = process.env): number {
  return Math.max(60, Number(env.AI_ACTION_CONFIRMATION_TTL_SECONDS ?? 900)) * 1_000;
}

function pruneExpired(now: number): void {
  // Array.from em vez de iterar o Map direto: o tsconfig do projeto não define
  // `target`, então for..of sobre iteradores cai no TS2802 (downlevelIteration).
  for (const code of Array.from(pendingActions.keys())) {
    const record = pendingActions.get(code);
    if (record && record.expiresAt <= now) pendingActions.delete(code);
  }
}

export function issuePendingAction(
  action: PendingAction,
  now = Date.now(),
  ttlMs = getConfirmationTtlMs(),
): string {
  pruneExpired(now);
  // Vale só a proposta mais recente: a tela mostra um cartão por vez, e um código
  // antigo esquecido não pode continuar valendo.
  for (const code of Array.from(pendingActions.keys())) {
    if (pendingActions.get(code)?.therapistId === action.therapistId) pendingActions.delete(code);
  }
  // Teto de memória: descarta o mais antigo (Map preserva ordem de inserção).
  while (pendingActions.size >= MAX_PENDING_ACTIONS) {
    const oldest = pendingActions.keys().next().value as string | undefined;
    if (!oldest) break;
    pendingActions.delete(oldest);
  }
  // 9 bytes -> 12 caracteres base64url, ~72 bits: não dá para adivinhar.
  const code = randomBytes(9).toString("base64url");
  pendingActions.set(code, { ...action, expiresAt: now + ttlMs });
  return code;
}

const REFAZER = "Peça de novo à Luma.";

/**
 * Código inexistente, já usado ou de outra terapeuta devolvem a MESMA mensagem de
 * propósito: não vale entregar um oráculo que diferencie "não existe" de "é de
 * outra pessoa".
 */
function lookup(code: string | undefined, therapistId: number, now: number):
  | { ok: true; code: string; record: PendingActionRecord }
  | { ok: false; reason: ConfirmationRejection; message: string } {
  if (!code?.trim()) {
    return { ok: false, reason: "missing", message: `Falta o código de confirmação. ${REFAZER}` };
  }
  const chave = code.trim();
  // O lookup vem ANTES de qualquer limpeza: se pruneExpired rodasse aqui, um
  // código vencido viraria "inexistente" e a mensagem sairia errada. A limpeza
  // por TTL acontece na emissão (issuePendingAction).
  const record = pendingActions.get(chave);
  if (!record || record.therapistId !== therapistId) {
    return {
      ok: false,
      reason: record ? "foreign" : "unknown",
      message: `Esta proposta não vale mais: já foi confirmada, descartada ou trocada por outra. ${REFAZER}`,
    };
  }
  if (record.expiresAt <= now) {
    pendingActions.delete(chave);
    return { ok: false, reason: "expired", message: `A proposta expirou. ${REFAZER}` };
  }
  return { ok: true, code: chave, record };
}

/**
 * A terapeuta clicou em "Confirmar". Não há parâmetros vindos do modelo: a ação
 * executada é exatamente a que foi registrada na proposta, e o clique autenticado
 * é a prova de consentimento.
 */
export function confirmPendingActionByHuman(
  code: string | undefined,
  therapistId: number,
  now = Date.now(),
): HumanConfirmationResult {
  const found = lookup(code, therapistId, now);
  if (!found.ok) return found;
  const { expiresAt: _expiresAt, ...action } = found.record;
  pendingActions.delete(found.code); // uso único
  return { ok: true, action };
}

/** "Agora não": o código deixa de valer. Só a dona revoga; código alheio ou inexistente é ignorado. */
export function revokePendingAction(code: string, therapistId: number): void {
  const chave = code.trim();
  if (pendingActions.get(chave)?.therapistId === therapistId) pendingActions.delete(chave);
}

/** Só para os testes: zera o estado entre casos. */
export function clearPendingActions(): void {
  pendingActions.clear();
}
