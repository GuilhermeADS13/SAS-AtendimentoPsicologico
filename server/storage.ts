import { createClient } from "@supabase/supabase-js";

/**
 * Assinatura de URLs do Storage privado NO SERVIDOR (service role).
 *
 * O bucket `documents` é privado e a RLS exige o uid do dono no 1º segmento do
 * path — então um lado NÃO consegue assinar (client-side) um arquivo enviado pelo
 * outro. No chat, os dois participantes precisam baixar o anexo do outro, então a
 * assinatura é feita aqui, com o service role, DEPOIS de o tRPC verificar que
 * quem pede é participante daquele thread.
 */
const DOCS_BUCKET = "documents";

function storageClient(env: NodeJS.ProcessEnv = process.env) {
  const url = env.SUPABASE_URL;
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) return null;
  return createClient(url, serviceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } });
}

/** URL assinada temporária para baixar um arquivo do bucket privado, ou null. */
export async function signDocumentUrl(fileKey: string, ttlSeconds = 300, baixarComo?: string): Promise<string | null> {
  const client = storageClient();
  if (!client) return null;
  // `download` faz o navegador salvar o arquivo em vez de abrir na aba.
  const { data, error } = await client.storage
    .from(DOCS_BUCKET)
    .createSignedUrl(fileKey, ttlSeconds, baixarComo ? { download: baixarComo } : undefined);
  if (error) {
    console.error("Falha ao assinar URL do anexo:", error.message);
    return null;
  }
  return data?.signedUrl ?? null;
}

/**
 * URLs assinadas das FOTOS (bucket privado `avatars`), em lote.
 *
 * A regra do bucket só deixa cada pessoa ler a própria pasta (e as fotos de
 * psicólogas): a psicóloga não consegue ver a foto do paciente pelo navegador.
 * Quem chama (patients.fotos) já filtrou os pacientes DELA e conferiu que cada
 * caminho está na pasta da conta daquele paciente. Devolve caminho → URL.
 */
export async function assinarFotos(caminhos: string[], ttlSeconds = 3600): Promise<Record<string, string>> {
  const client = storageClient();
  if (!client || caminhos.length === 0) return {};
  const { data, error } = await client.storage.from("avatars").createSignedUrls(caminhos, ttlSeconds);
  if (error || !data) {
    console.error("Falha ao assinar fotos:", error?.message);
    return {};
  }
  const saida: Record<string, string> = {};
  for (const item of data) if (item.path && item.signedUrl) saida[item.path] = item.signedUrl;
  return saida;
}

/** Baixa um arquivo do bucket privado (service role), como Buffer, ou null. */
export async function downloadDocumentFile(fileKey: string): Promise<Buffer | null> {
  const client = storageClient();
  if (!client) return null;
  const { data, error } = await client.storage.from(DOCS_BUCKET).download(fileKey);
  if (error || !data) {
    console.error("Falha ao baixar arquivo do Storage:", error?.message ?? "vazio");
    return null;
  }
  return Buffer.from(await data.arrayBuffer());
}

/**
 * Apaga um documento do prontuário e LANÇA se não conseguir: excluir é o direito à
 * eliminação da LGPD, e uma falha não pode passar como sucesso.
 */
export async function apagarArquivoDoDocumento(fileKey: string): Promise<void> {
  const client = storageClient();
  if (!client) throw new Error("Armazenamento de arquivos indisponível.");
  const { error } = await client.storage.from(DOCS_BUCKET).remove([fileKey]);
  if (error) throw new Error(`Não foi possível apagar o arquivo: ${error.message}`);
}

/** Remove um arquivo do bucket (best-effort; não lança). */
export async function removeDocumentFile(fileKey: string): Promise<void> {
  const client = storageClient();
  if (!client) return;
  await client.storage.from(DOCS_BUCKET).remove([fileKey]).catch(() => {});
}

/** Remove a foto do bucket `avatars` (best-effort; não lança). */
export async function removeAvatarFile(photoKey: string): Promise<void> {
  const client = storageClient();
  if (!client) return;
  await client.storage.from("avatars").remove([photoKey]).catch(() => {});
}
