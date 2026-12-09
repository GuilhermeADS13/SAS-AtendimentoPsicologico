import { sql } from "drizzle-orm";
import type { getDb } from "./db";
import { ESPACO_POR_CONTA_MB, problemaNoArquivo } from "../shared/arquivosPermitidos";
import { removeDocumentFile } from "./storage";
import { uidSupabase } from "./storageKeys";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

const ESPACO_POR_CONTA_BYTES = ESPACO_POR_CONTA_MB * 1024 * 1024;

export type ArquivoGuardado = { bytes: number; tipo: string };

/**
 * O tamanho e o tipo que o Storage GRAVOU do arquivo (`storage.objects`), não os
 * que o navegador declarou. Null se o arquivo não está no bucket.
 */
async function arquivoGuardado(db: Db, fileKey: string): Promise<ArquivoGuardado | null> {
  const [linha] = (await db.execute(sql`
    select coalesce((metadata->>'size')::bigint, 0) as bytes, coalesce(metadata->>'mimetype', '') as tipo
      from storage.objects
     where bucket_id = 'documents' and name = ${fileKey}
     limit 1`)) as unknown as { bytes: string | number; tipo: string }[];
  return linha ? { bytes: Number(linha.bytes), tipo: linha.tipo } : null;
}

/**
 * Quanto a conta guarda no bucket: tudo na pasta `<uid>/`, inclusive arquivo que
 * subiu e nunca foi registrado (o upload vai direto do navegador ao Storage).
 */
export async function bytesGuardadosPelaConta(db: Db, uid: string): Promise<number> {
  const [linha] = (await db.execute(sql`
    select coalesce(sum((metadata->>'size')::bigint), 0) as bytes
      from storage.objects
     where bucket_id = 'documents' and starts_with(name, ${`${uid}/`})`)) as unknown as { bytes: string | number }[];
  return Number(linha?.bytes ?? 0);
}

/**
 * Confere um arquivo que o navegador acabou de subir, antes de registrá-lo:
 * existe, tipo e tamanho aceitos e a conta não passou do espaço. Se não passar,
 * apaga o arquivo e lança a frase para a pessoa. Devolve o tamanho e o tipo reais.
 */
export async function conferirArquivoEnviado(db: Db, fileKey: string, openId: string | null | undefined): Promise<ArquivoGuardado> {
  const arquivo = await arquivoGuardado(db, fileKey);
  if (!arquivo) throw new Error("Não encontrei o arquivo enviado. Envie de novo.");

  const problema = problemaNoArquivo({ type: arquivo.tipo, size: arquivo.bytes });
  if (problema) {
    await removeDocumentFile(fileKey);
    throw new Error(problema);
  }

  const uid = uidSupabase(openId);
  if (uid && (await bytesGuardadosPelaConta(db, uid)) > ESPACO_POR_CONTA_BYTES) {
    await removeDocumentFile(fileKey);
    throw new Error(
      `Seu espaço de arquivos acabou (${ESPACO_POR_CONTA_MB} MB). Apague documentos ou anexos antigos para enviar novos.`,
    );
  }
  return arquivo;
}
