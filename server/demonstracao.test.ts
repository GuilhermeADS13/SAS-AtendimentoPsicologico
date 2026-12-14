/**
 * Demonstração sem cadastro (client/src/lib/demonstracao.ts): as telas da
 * psicóloga leem estas rotas; sem dado, a tela quebra ou aparece vazia.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { respostaDaDemonstracao } from "../client/src/lib/dadosDaDemonstracao";
import { AVISO_DA_DEMONSTRACAO, entrarNaDemonstracao, linkDaDemonstracao, pixPagavel } from "../client/src/lib/demonstracao";
import { PIX_COPIA_E_COLA } from "../client/src/lib/suporte";
import { pixComValor } from "../shared/pix";
import { authDaConta, removeAvatarFile, uploadAvatarFile, uploadChatFile, uploadDocumentFile, uploadModelFile } from "../client/src/lib/supabase";

/** sessionStorage de mentira; `bloqueado` imita a aba privada que recusa gravar. */
function abaCom(marcas: Record<string, string>, bloqueado = false) {
  vi.stubGlobal("sessionStorage", {
    getItem: (k: string) => {
      if (bloqueado) throw new Error("SecurityError");
      return marcas[k] ?? null;
    },
    setItem: (k: string, v: string) => {
      if (bloqueado) throw new Error("SecurityError");
      marcas[k] = v;
    },
  });
}

describe("demonstração não grava na conta de verdade (auditoria de 07/12/2026)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("os arquivos não sobem nem são apagados do Storage", async () => {
    abaCom({ "vozinterior-demonstracao": "1" });
    const foto = new File(["x"], "foto.png", { type: "image/png" });
    for (const tentativa of [
      () => uploadDocumentFile(101, foto),
      () => uploadChatFile(foto),
      () => uploadModelFile(foto),
      () => uploadAvatarFile(foto),
      () => removeAvatarFile("uid/avatar.png"),
    ]) {
      await expect(tentativa()).rejects.toThrow(AVISO_DA_DEMONSTRACAO);
    }
  });

  it("sair, trocar senha ou e-mail não mexem na sessão real (auditoria de 14/12/2026)", () => {
    abaCom({ "vozinterior-demonstracao": "1" });
    expect(() => authDaConta()).toThrow(AVISO_DA_DEMONSTRACAO);
    abaCom({});
    expect(() => authDaConta()).not.toThrow();
  });

  it("todo Auth que muda a sessão passa pela barreira, fora do login e da troca de senha por link", () => {
    const MUDA_A_SESSAO =
      /\.auth\s*\.\s*(signOut|signInWithPassword|signInWithOAuth|signInWithOtp|signInWithIdToken|signUp|updateUser|refreshSession|setSession|resetPasswordForEmail|reauthenticate|verifyOtp|resend|exchangeCodeForSession|linkIdentity|unlinkIdentity)\b/;
    // Antes de entrar não há conta real a proteger; ResetPassword abre pelo link do e-mail.
    const PERMITIDOS = new Set(["pages/Login.tsx", "pages/ResetPassword.tsx"]);
    const raiz = join(__dirname, "../client/src");
    const fora: string[] = [];
    for (const arquivo of readdirSync(raiz, { recursive: true }) as string[]) {
      const rel = arquivo.replaceAll("\\", "/");
      if (!/\.tsx?$/.test(rel) || /\.test\.tsx?$/.test(rel) || PERMITIDOS.has(rel)) continue;
      const texto = readFileSync(join(raiz, arquivo), "utf8");
      if (MUDA_A_SESSAO.test(texto.replace(/authDaConta\(\)\??\.\w+/g, ""))) fora.push(rel);
      if (rel !== "lib/supabase.ts" && /\.storage\s*\./.test(texto)) fora.push(`${rel} (storage)`);
    }
    expect(fora).toEqual([]);
  });

  it("com o armazenamento bloqueado, o botão não abre o painel (seria a conta real)", () => {
    const location = { href: "/" };
    vi.stubGlobal("window", { location });
    abaCom({}, true);
    expect(entrarNaDemonstracao()).toBe(false);
    expect(location.href).toBe("/");

    abaCom({});
    expect(entrarNaDemonstracao()).toBe(true);
    expect(location.href).toBe("/dashboard");
  });
});

describe("dados da demonstração", () => {
  it("responde as rotas que o painel, a agenda, os pacientes e o financeiro leem", () => {
    for (const rota of ["auth.me", "therapists.me", "patients.list", "appointments.list", "assinatura.minha", "me.avisosPorEmail", "me.contato", "listaDeEspera.listar", "ferias.listar", "indicacao.minha"]) {
      expect(respostaDaDemonstracao(rota, undefined), rota).not.toBeNull();
    }
    // Financeiro > "Gerar arquivo do mês": as consultas pagas do ano, sem CPF (a tela pede).
    const recibos = respostaDaDemonstracao("appointments.recibosParaReceitaSaude", { ano: new Date().getFullYear() }) as { cpf: string | null }[];
    expect(Array.isArray(recibos)).toBe(true);
    expect(recibos.every((r) => r.cpf === null)).toBe(true);
    expect(respostaDaDemonstracao("patients.get", { id: 101 })).toMatchObject({ id: 101, firstName: "Ana Beatriz" });
    expect(respostaDaDemonstracao("patients.get", { id: 999 })).toBeNull();
  });

  it("a Luma: histórico vazio no formato da API e aviso em vez de falha ao enviar", () => {
    // A tela faz `data.messages.flatMap`: com [] ela quebrava ao escolher o paciente.
    expect(respostaDaDemonstracao("ai.history", { patientId: 101 })).toEqual({ conversationId: undefined, messages: [] });
    const luma = readFileSync(new URL("../client/src/pages/Luma.tsx", import.meta.url), "utf8");
    expect(luma).toMatch(/content: emDemonstracao\(\)\s*\? "Nesta demonstração eu não respondo/);
  });

  it("a conta da demonstração é psicóloga com aparelho liberado", () => {
    expect(respostaDaDemonstracao("auth.me", undefined)).toMatchObject({ role: "therapist", aparelhoVerificado: true, cadastroPendente: false });
  });

  it("a agenda tem consulta hoje, pagamento pendente e Pix avisado, em ordem", () => {
    const agenda = respostaDaDemonstracao("appointments.list", undefined) as { scheduledAt: Date; paid: boolean; pagamentoInformadoEm: Date | null; status: string }[];
    const hoje = new Date().toDateString();
    expect(agenda.some((a) => new Date(a.scheduledAt).toDateString() === hoje)).toBe(true);
    expect(agenda.some((a) => !a.paid && a.status === "completed")).toBe(true);
    expect(agenda.some((a) => a.pagamentoInformadoEm)).toBe(true);
    expect(agenda.map((a) => +new Date(a.scheduledAt))).toEqual([...agenda.map((a) => +new Date(a.scheduledAt))].sort((x, y) => x - y));
  });

  it("o cliente só troca o link HTTP pelo da demonstração quando a aba está marcada", () => {
    const main = readFileSync(new URL("../client/src/main.tsx", import.meta.url), "utf8");
    expect(main).toMatch(/links: emDemonstracao\(\) \? \[linkDaDemonstracao\] : \[/);
    const link = readFileSync(new URL("../client/src/lib/demonstracao.ts", import.meta.url), "utf8");
    // Toda gravação fora da lista silenciosa é recusada.
    expect(link).toContain('op.type === "mutation" && !SILENCIOSAS.has(op.path)');
  });
});

describe("telas da demonstração que quebravam ou ficavam vazias (auditoria de 07/12/2026, item 7)", () => {
  it("Mensagens: conversas com os pacientes e as mensagens de quem já conversou", () => {
    const conversas = respostaDaDemonstracao("chat.threads", undefined) as { patientId: number; preview: string }[];
    expect(conversas.length).toBe(5);
    expect(conversas[0].preview).not.toBe("");
    const ana = respostaDaDemonstracao("chat.messages", { patientId: 101 }) as { role: string; messages: { patientId: number }[] };
    expect(ana.role).toBe("therapist");
    expect(ana.messages.length).toBeGreaterThan(0);
    expect(ana.messages.every((m) => m.patientId === 101)).toBe(true);
    expect((respostaDaDemonstracao("chat.messages", { patientId: 104 }) as { messages: unknown[] }).messages).toEqual([]);
  });

  it("cada paciente tem o próprio prontuário, sessões e documentos", () => {
    const ana = respostaDaDemonstracao("patients.get", { id: 101 }) as { initialDemand: string | null };
    const carlos = respostaDaDemonstracao("patients.get", { id: 102 }) as { initialDemand: string | null };
    expect(carlos.initialDemand).not.toBe(ana.initialDemand);
    const sessoes = (id: number) => respostaDaDemonstracao("sessions.getByPatient", { patientId: id }) as { clinicalNotes: string | null; patientId: number }[];
    expect(sessoes(102)[0].clinicalNotes).not.toBe(sessoes(103)[0].clinicalNotes);
    expect(sessoes(102).every((s) => s.patientId === 102)).toBe(true);
    expect(sessoes(105)).toEqual([]);
    expect(respostaDaDemonstracao("documents.getByPatient", { patientId: 103 })).toEqual([]);
  });

  it("rotas que a tela lê sem esperar null respondem no formato da API", () => {
    expect(respostaDaDemonstracao("noteTemplates.getModelo", undefined)).toEqual({ nome: null, temModelo: false });
    expect(respostaDaDemonstracao("noteTemplates.getContrato", undefined)).toMatchObject({ texto: null });
    expect(respostaDaDemonstracao("chat.limiteDeAnexo", { patientId: 101 })).toMatchObject({ maxMb: expect.any(Number) });
    for (const rota of ["sessionNotes.getByAppointment", "me.appointments", "me.documentos", "me.notifications"]) {
      expect(respostaDaDemonstracao(rota, undefined), rota).toEqual([]);
    }
    expect(respostaDaDemonstracao("me.pixDaPsicologa", undefined)).toEqual({ codigo: null });
  });

  it("abrir arquivo e entrar na videochamada mostram aviso em vez de erro ou 'sem acesso'", () => {
    const link = readFileSync(new URL("../client/src/lib/demonstracao.ts", import.meta.url), "utf8");
    expect(link).toMatch(/ABREM_ARQUIVO = new Set\(\["documents\.urlDoArquivo", "documents\.textoDoArquivo", "chat\.attachmentUrl", "me\.urlDoDocumento"\]\)/);
    const video = readFileSync(new URL("../client/src/pages/VideoCallDynamic.tsx", import.meta.url), "utf8");
    expect(video).toMatch(/if \(emDemonstracao\(\)\) \{[\s\S]{0,400}Na demonstração a videochamada não abre/);
  });

  /**
   * QA de 09/12/2026: a aba Assinatura da demonstração mostrava o Pix DE VERDADE do
   * VozInterior com o valor (QR e "Copiar"), e o perfil fictício montava Pix com uma
   * chave de e-mail que pode existir. Nenhum código Pix sai da tela no demo.
   */
  it("nenhum código Pix pagável sai da tela na demonstração", () => {
    abaCom({});
    expect(pixPagavel(PIX_COPIA_E_COLA)).toBe(PIX_COPIA_E_COLA);
    abaCom({ "vozinterior-demonstracao": "1" });
    expect(pixPagavel(PIX_COPIA_E_COLA)).toBeNull();
    expect(pixPagavel(pixComValor(PIX_COPIA_E_COLA, 8100))).toBeNull();
    // Todo QR e todo "Copiar Pix" passam pelos dois componentes, que usam a trava;
    // o texto de cobrança do WhatsApp também.
    const qr = readFileSync(new URL("../client/src/components/QrDoPix.tsx", import.meta.url), "utf8");
    expect(qr).toMatch(/const pagavel = pixPagavel\(codigo\)/);
    expect(qr).toMatch(/q\.addData\(pagavel/);
    const copiar = readFileSync(new URL("../client/src/components/CopiarPix.tsx", import.meta.url), "utf8");
    expect(copiar).toMatch(/const pagavel = pixPagavel\(codigo\);\s+if \(!pagavel\) return;/);
    expect(copiar).toMatch(/disabled=\{!pixPagavel\(codigo\)\}/);
    const financeiro = readFileSync(new URL("../client/src/pages/Financeiro.tsx", import.meta.url), "utf8");
    expect(financeiro).toMatch(/const pixDoTexto = pixPagavel\(meuPix\)/);
    expect(financeiro).not.toMatch(/pixComValor\(meuPix/);
  });

  it("trocar de plano ou o vencimento na demonstração não chega ao servidor", async () => {
    abaCom({ "vozinterior-demonstracao": "1" });
    for (const path of ["assinatura.mudarPlano", "assinatura.definirVencimento"]) {
      const resultado = await new Promise<{ erro?: string }>((resolve) => {
        const observavel = (linkDaDemonstracao as unknown as (r: unknown) => (o: unknown) => { subscribe: (s: unknown) => unknown })({})({
          op: { path, type: "mutation", input: { plano: "sussurro" }, id: 1, context: {}, signal: null },
          next: () => {
            throw new Error("chegou ao servidor");
          },
        });
        observavel.subscribe({
          next: () => resolve({}),
          error: (e: Error) => resolve({ erro: e.message }),
        });
      });
      expect(resultado.erro, path).toBe(AVISO_DA_DEMONSTRACAO);
    }
  });
});
