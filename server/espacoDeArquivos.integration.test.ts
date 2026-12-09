/**
 * Espaço de arquivos por conta (auditoria de 07/12/2026, item 10), contra o
 * Postgres real: o servidor confere no `storage.objects` o arquivo que o navegador
 * diz ter subido (existe, tamanho e tipo reais) e recusa quando a conta passa de
 * 200 MB, contando também arquivo que subiu e nunca foi registrado.
 *
 * O bucket não existe no teste: os objetos são linhas inseridas à mão no
 * `storage.objects` local, e o dublê só anota o que o servidor mandou apagar.
 *
 * Só roda com RUN_INTEGRATION=true e DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import postgres from "postgres";

const storageDuble = vi.hoisted(() => ({ apagados: [] as string[] }));
vi.mock("./storage", async (importOriginal) => {
  const original = await importOriginal<typeof import("./storage")>();
  return {
    ...original,
    removeDocumentFile: vi.fn(async (fileKey: string) => {
      storageDuble.apagados.push(fileKey);
    }),
  };
});

import { appRouter } from "./routers";
import type { TrpcContext } from "./_core/context";
import { getDb } from "./db";
import { criarAssinaturaNaAprovacao } from "./assinaturas";

const RUN = process.env.RUN_INTEGRATION === "true" && Boolean(process.env.DATABASE_URL);
const ID_DA_PSICOLOGA = 990811;
const UID = `espaco-${ID_DA_PSICOLOGA}`;
const MB = 1024 * 1024;

function ctx(): TrpcContext {
  return {
    user: {
      id: ID_DA_PSICOLOGA, openId: `sb:${UID}`, email: `${UID}@teste.local`, name: "Psicóloga Espaço",
      loginMethod: "test", role: "therapist", createdAt: new Date(), updatedAt: new Date(), lastSignedIn: new Date(),
    },
    aparelhoVerificado: true,
    req: { protocol: "https", headers: {}, ip: "127.0.0.1", socket: {} } as unknown as TrpcContext["req"],
    res: { clearCookie: () => {}, cookie: () => {} } as unknown as TrpcContext["res"],
  } as TrpcContext;
}

describe.runIf(RUN)("espaço de arquivos por conta (Postgres real)", () => {
  let sql: ReturnType<typeof postgres>;
  const psicologa = appRouter.createCaller(ctx());
  let therapistId = 0;
  let patientId = 0;

  async function guardar(nome: string, bytes: number, tipo = "application/pdf") {
    await sql`insert into storage.objects (bucket_id, name, metadata)
              values ('documents', ${nome}, ${sql.json({ size: bytes, mimetype: tipo })})`;
  }

  async function limpar() {
    // O Supabase só deixa apagar direto no storage.objects com esta liberação.
    await sql.begin(async (tx) => {
      await tx`select set_config('storage.allow_delete_query', 'true', true)`;
      await tx`delete from storage.objects where bucket_id = 'documents' and starts_with(name, ${`${UID}/`})`;
    });
    const [t] = await sql`select id from therapists where "userId" = ${ID_DA_PSICOLOGA}`;
    if (t) {
      await sql`delete from "chatMessages" where "therapistId" = ${t.id}`;
      await sql`delete from documents where "therapistId" = ${t.id}`;
      await sql`delete from patients where "therapistId" = ${t.id}`;
      await sql`delete from assinaturas where "therapistId" = ${t.id}`;
      await sql`delete from therapists where id = ${t.id}`;
    }
    await sql`delete from assinaturas where crp = 'ESPACO01'`;
    await sql`delete from users where id = ${ID_DA_PSICOLOGA}`;
  }

  beforeAll(async () => {
    sql = postgres(process.env.DATABASE_URL as string, { prepare: false, max: 1 });
    await limpar();
    await sql`insert into users (id, "openId", name, email, role)
              values (${ID_DA_PSICOLOGA}, ${`sb:${UID}`}, 'Psicóloga Espaço', ${`${UID}@teste.local`}, 'therapist')`;
    await psicologa.therapists.upsert({ crp: "ESPACO01" });
    [{ id: therapistId }] = await sql`select id from therapists where "userId" = ${ID_DA_PSICOLOGA}`;
    await criarAssinaturaNaAprovacao((await getDb())!, { therapistId, crp: "ESPACO01", celular: null });
    await psicologa.patients.create({ firstName: "Paciente", lastName: "Espaço", email: `paciente-${UID}@teste.local` });
    [{ id: patientId }] = await sql`select id from patients where "therapistId" = ${therapistId}`;
  });

  beforeEach(() => {
    storageDuble.apagados.length = 0;
  });

  afterAll(async () => {
    if (!sql) return;
    await limpar();
    await sql.end();
  });

  const registrar = (fileKey: string, extra: { fileSize?: number; fileType?: string } = {}) =>
    psicologa.documents.create({ patientId, fileName: "laudo.pdf", fileKey, fileUrl: "qualquer", documentType: "report", ...extra });

  it("grava o tamanho, o tipo e o caminho que o Storage registrou, não os declarados", async () => {
    const fileKey = `${UID}/${patientId}/1_laudo.pdf`;
    await guardar(fileKey, 2048);
    await registrar(fileKey, { fileSize: 1, fileType: "image/png" });
    const [doc] = await sql`select "fileSize", "fileType", "fileUrl" from documents where "fileKey" = ${fileKey}`;
    expect(doc).toEqual({ fileSize: 2048, fileType: "application/pdf", fileUrl: fileKey });
  });

  it("recusa arquivo que não está no Storage", async () => {
    await expect(registrar(`${UID}/${patientId}/2_nunca_subiu.pdf`)).rejects.toThrow(/Não encontrei o arquivo/);
    expect(storageDuble.apagados).toEqual([]);
  });

  it("recusa e apaga arquivo de tipo fora da lista", async () => {
    const fileKey = `${UID}/${patientId}/3_pagina.html`;
    await guardar(fileKey, 100, "text/html");
    await expect(registrar(fileKey)).rejects.toThrow(/Tipo de arquivo não aceito/);
    expect(storageDuble.apagados).toEqual([fileKey]);
  });

  it("conta acima de 200 MB: recusa documento e anexo novos (contando arquivo nunca registrado) e apaga o que subiu", async () => {
    // 199 MB que subiram direto pelo Storage, sem passar pelo registro.
    await guardar(`${UID}/chat/4_esquecido.pdf`, 199 * MB);
    const documento = `${UID}/${patientId}/5_novo.pdf`;
    await guardar(documento, 2 * MB);
    await expect(registrar(documento)).rejects.toThrow(/espaço de arquivos acabou \(200 MB\)/);

    const anexo = `${UID}/chat/6_anexo.pdf`;
    await guardar(anexo, 2 * MB);
    await expect(
      psicologa.chat.send({ patientId, fileKey: anexo, fileName: "anexo.pdf", fileType: "application/pdf", fileSize: 1 }),
    ).rejects.toThrow(/espaço de arquivos acabou/);
    expect(storageDuble.apagados).toEqual([documento, anexo]);
    expect(await sql`select id from documents where "fileKey" = ${documento}`).toHaveLength(0);
    expect(await sql`select id from "chatMessages" where "fileKey" = ${anexo}`).toHaveLength(0);
  });

  it("com espaço livre, o anexo do chat entra com o tamanho real", async () => {
    await sql.begin(async (tx) => {
      await tx`select set_config('storage.allow_delete_query', 'true', true)`;
      await tx`delete from storage.objects where bucket_id = 'documents' and name = ${`${UID}/chat/4_esquecido.pdf`}`;
    });
    const anexo = `${UID}/chat/7_anexo.pdf`;
    await guardar(anexo, 3000);
    await psicologa.chat.send({ patientId, fileKey: anexo, fileName: "anexo.pdf", fileType: "image/png", fileSize: 1 });
    const [msg] = await sql`select "fileSize", "fileType" from "chatMessages" where "fileKey" = ${anexo}`;
    expect(msg).toEqual({ fileSize: 3000, fileType: "application/pdf" });
  });
});
