import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { problemaNoArquivo } from "@shared/arquivosPermitidos";
import { AVISO_DA_DEMONSTRACAO, emDemonstracao } from "./demonstracao";

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

// Só cria o cliente se as variáveis estiverem configuradas. Quando ausente,
// `supabase` é null e a UI de login mostra uma mensagem em vez de quebrar.
export const supabase: SupabaseClient | null =
  url && key ? createClient(url, key) : null;

export const isSupabaseConfigured = Boolean(url && key);

/** Retorna o access token da sessão atual (ou null), para as chamadas ao backend. */
export async function getAccessToken(): Promise<string | null> {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

const DOCS_BUCKET = "documents";

/**
 * Na demonstração nada é salvo. Os arquivos vão direto ao Storage, por fora do
 * tRPC que a demonstração intercepta: com uma sessão de verdade aberta no mesmo
 * navegador, subiriam para a conta real (a foto de perfil, por cima da real).
 * Auditoria de 07/12/2026.
 */
function exigirForaDaDemonstracao() {
  if (emDemonstracao()) throw new Error(AVISO_DA_DEMONSTRACAO);
}

/**
 * O Auth da conta (sair, trocar senha/e-mail/telefone, renovar a sessão) também
 * vai direto ao Supabase, por fora do tRPC: na demonstração, a sessão aberta
 * neste navegador pode ser de uma conta REAL, e "Sair" a desconectava
 * (auditoria de 14/12/2026). Tudo que muda a sessão passa por aqui.
 */
export function authDaConta(): SupabaseClient["auth"] | null {
  exigirForaDaDemonstracao();
  return supabase?.auth ?? null;
}

/**
 * Confere tipo e tamanho ANTES de subir (a mesma regra está gravada no bucket),
 * e traduz a recusa do Storage, que vem em inglês.
 */
function exigirArquivoPermitido(file: File) {
  const problema = problemaNoArquivo(file);
  if (problema) throw new Error(problema);
}
function erroDeUpload(error: { message?: string }): Error {
  const m = (error.message ?? "").toLowerCase();
  if (m.includes("mime") || m.includes("not supported")) {
    return new Error(problemaNoArquivo({ type: "x/x", size: 0 }) ?? "Tipo de arquivo não aceito.");
  }
  if (m.includes("size") || m.includes("too large") || m.includes("maximum")) {
    return new Error("Arquivo muito grande (máximo 20 MB).");
  }
  return new Error(error.message || "Não foi possível enviar o arquivo.");
}

/** Faz upload de um documento e devolve o path (fileKey) no Storage. */
export async function uploadDocumentFile(patientId: number, file: File): Promise<string> {
  exigirForaDaDemonstracao();
  if (!supabase) throw new Error("Supabase não configurado.");
  const { data: userData } = await supabase.auth.getUser();
  const uid = userData.user?.id;
  if (!uid) throw new Error("Faça login com Supabase para enviar documentos.");
  // Path namespaced por usuário (a RLS do bucket exige o uid no 1º segmento).
  exigirArquivoPermitido(file);
  const safeName = file.name.replace(/[^\w.\-]+/g, "_");
  const path = `${uid}/${patientId}/${Date.now()}_${safeName}`;
  const { error } = await supabase.storage.from(DOCS_BUCKET).upload(path, file, { upsert: false });
  if (error) throw erroDeUpload(error);
  return path;
}

/**
 * Anexo do chat: sobe para o bucket privado `documents` sob o uid do remetente
 * (a RLS exige o uid no 1º segmento). O download pelo OUTRO lado é feito por URL
 * assinada no servidor (chat.attachmentUrl) — o remetente não consegue liberar
 * cross-uid pelo cliente. Devolve o path (fileKey).
 */
export async function uploadChatFile(file: File): Promise<string> {
  exigirForaDaDemonstracao();
  if (!supabase) throw new Error("Supabase não configurado.");
  const { data: userData } = await supabase.auth.getUser();
  const uid = userData.user?.id;
  if (!uid) throw new Error("Faça login para enviar arquivos.");
  exigirArquivoPermitido(file);
  const safeName = file.name.replace(/[^\w.\-]+/g, "_");
  const path = `${uid}/chat/${Date.now()}_${safeName}`;
  const { error } = await supabase.storage.from(DOCS_BUCKET).upload(path, file, { upsert: false });
  if (error) throw erroDeUpload(error);
  return path;
}

/**
 * Upload do MODELO DE PRONTUÁRIO do profissional (PDF/DOCX). Sobe sob o uid dele;
 * o servidor baixa, extrai o texto e remove o arquivo (só o texto é guardado).
 */
export async function uploadModelFile(file: File): Promise<string> {
  exigirForaDaDemonstracao();
  if (!supabase) throw new Error("Supabase não configurado.");
  const { data: userData } = await supabase.auth.getUser();
  const uid = userData.user?.id;
  if (!uid) throw new Error("Faça login para enviar arquivos.");
  exigirArquivoPermitido(file);
  const safeName = file.name.replace(/[^\w.\-]+/g, "_");
  const path = `${uid}/modelo/${Date.now()}_${safeName}`;
  const { error } = await supabase.storage.from(DOCS_BUCKET).upload(path, file, { upsert: false });
  if (error) throw erroDeUpload(error);
  return path;
}

const AVATARS_BUCKET = "avatars";
export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;
export const AVATAR_MIME = ["image/jpeg", "image/png", "image/webp"];

/**
 * Envia a foto de perfil e devolve o path no Storage.
 *
 * Path fixo por usuário (`<uid>/avatar.<ext>`) com upsert: trocar a foto
 * substitui a anterior em vez de acumular lixo no bucket. O bucket é privado —
 * exibir exige `getAvatarSignedUrl`.
 */
export async function uploadAvatarFile(file: File): Promise<string> {
  exigirForaDaDemonstracao();
  if (!supabase) throw new Error("Supabase não configurado.");

  if (!AVATAR_MIME.includes(file.type)) {
    throw new Error("Formato não aceito. Envie uma imagem JPG, PNG ou WEBP.");
  }
  if (file.size > AVATAR_MAX_BYTES) {
    throw new Error("Imagem muito grande. O limite é 5 MB.");
  }

  const { data: userData } = await supabase.auth.getUser();
  const uid = userData.user?.id;
  if (!uid) throw new Error("Faça login para enviar a foto.");

  const ext = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
  const path = `${uid}/avatar.${ext}`;

  const { error } = await supabase.storage
    .from(AVATARS_BUCKET)
    .upload(path, file, { upsert: true, contentType: file.type });
  if (error) throw error;

  return path;
}

/** URL assinada temporária para exibir a foto de perfil. */
export async function getAvatarSignedUrl(path: string): Promise<string | null> {
  if (!supabase || !path) return null;
  const { data } = await supabase.storage.from(AVATARS_BUCKET).createSignedUrl(path, 60 * 60);
  return data?.signedUrl ?? null;
}

/** Lança se não conseguir apagar — ver removeDocumentFile (o `remove()` não lança sozinho). */
export async function removeAvatarFile(path: string): Promise<void> {
  exigirForaDaDemonstracao();
  if (!supabase || !path) return;
  const { error } = await supabase.storage.from(AVATARS_BUCKET).remove([path]);
  if (error) throw new Error(`Não foi possível apagar a foto: ${error.message}`);
}
