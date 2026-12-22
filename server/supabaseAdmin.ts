import { createClient } from "@supabase/supabase-js";

/**
 * Cliente ADMIN do Supabase (service role) para operações de conta no servidor.
 *
 * Usado pela troca de e-mail por código: depois que o NOSSO fluxo confirma o
 * código (enviado aos dois e-mails), trocamos o e-mail direto por aqui, já
 * confirmado (`email_confirm: true`), sem depender do e-mail de confirmação do
 * Supabase (que exige SMTP customizado para editar o template).
 */
function adminClient(env: NodeJS.ProcessEnv = process.env) {
  const url = env.SUPABASE_URL;
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) return null;
  return createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

/**
 * Link de recuperação de senha, gerado aqui para o e-mail sair pela NOSSA conta
 * (Brevo), com a marca e o nome da pessoa — e não pelo e-mail padrão do Supabase.
 * O link é o mesmo de antes: abre /redefinir-senha já com a sessão de recuperação.
 * Devolve null se o e-mail não tem conta (quem chama não revela isso).
 */
export async function gerarLinkDeRecuperacao(email: string, redirectTo: string): Promise<string | null> {
  const client = adminClient();
  if (!client) throw new Error("Serviço de conta indisponível.");
  const { data, error } = await client.auth.admin.generateLink({ type: "recovery", email, options: { redirectTo } });
  if (error) return null;
  return data.properties?.action_link ?? null;
}

/**
 * Cria a conta (ainda NÃO confirmada) e devolve o link de confirmação, para o
 * e-mail sair pela NOSSA conta (Brevo), com a marca — o e-mail padrão do Supabase,
 * no plano grátis, só chega a quem é da equipe do projeto.
 *
 * Só protege com "Confirm email" LIGADO no painel do Supabase: com ele desligado,
 * a conta já nasce confirmada e qualquer um entraria com o e-mail de outra pessoa.
 * Devolve null se o e-mail já tem conta (quem chama não revela isso).
 */
export async function gerarLinkDeCadastro(
  email: string,
  senha: string,
  dados: Record<string, string>,
  redirectTo: string,
): Promise<string | null> {
  const client = adminClient();
  if (!client) throw new Error("Serviço de conta indisponível.");
  const { data, error } = await client.auth.admin.generateLink({
    type: "signup",
    email,
    password: senha,
    options: { data: dados, redirectTo },
  });
  if (error) return null;
  return data.properties?.action_link ?? null;
}

/**
 * Celular que a pessoa informou no cadastro (user_metadata.telefone). Usado na
 * aprovação da psicóloga para dar UM teste grátis por celular. Null se não houver.
 */
export async function celularDaConta(authUid: string): Promise<string | null> {
  const client = adminClient();
  if (!client) return null;
  const { data, error } = await client.auth.admin.getUserById(authUid);
  if (error) return null;
  const telefone = (data.user?.user_metadata as Record<string, unknown> | undefined)?.telefone;
  return typeof telefone === "string" ? telefone : null;
}

/** "uid:e-mail" já conferidos como confirmados, até quando (a conta pode trocar de e-mail). */
const emailsConfirmados = new Map<string, number>();
const CONFIRMACAO_VALE_MS = 10 * 60_000;

/**
 * A conta tem ESTE e-mail, e confirmado? O convite do paciente é casado pelo e-mail, e o
 * token não diz se ele foi confirmado (o user_metadata a própria pessoa edita). "Confirm
 * email" está ligado no painel, mas o convite não depende só dele (auditoria de
 * 14/12/2026). Desde 15/12 o e-mail confirmado precisa ser o do convite: antes bastava
 * a conta ter algum e-mail confirmado, e a resposta ficava guardada para sempre. Sem o
 * serviço de conta responde não: melhor o convite esperar do que ligar a ficha de
 * outra pessoa.
 */
export async function emailConfirmado(openId: string, emailEsperado: string): Promise<boolean> {
  const esperado = emailEsperado.trim().toLowerCase();
  if (!openId.startsWith("sb:") || !esperado) return false;
  const uid = openId.slice(3);
  const chave = `${uid}:${esperado}`;
  if ((emailsConfirmados.get(chave) ?? 0) > Date.now()) return true;
  const client = adminClient();
  if (!client) return false;
  const { data, error } = await client.auth.admin.getUserById(uid);
  const conta = data?.user;
  if (error || !conta?.email_confirmed_at || (conta.email ?? "").trim().toLowerCase() !== esperado) return false;
  if (emailsConfirmados.size > 5000) emailsConfirmados.clear();
  emailsConfirmados.set(chave, Date.now() + CONFIRMACAO_VALE_MS);
  return true;
}

/** Troca o e-mail de um usuário do Supabase (pelo uid), já marcado como confirmado. */
export async function trocarEmailSupabase(authUid: string, novoEmail: string): Promise<void> {
  const client = adminClient();
  if (!client) throw new Error("Serviço de conta indisponível.");
  const { error } = await client.auth.admin.updateUserById(authUid, {
    email: novoEmail,
    email_confirm: true,
  });
  if (error) throw error;
}

/**
 * Grava nos dados da conta (user_metadata) o que o cadastro por e-mail já pedia e
 * o login pelo Google não traz: aceite, celular, CRP e origem. Junta com o que já
 * existe (nome e foto do Google ficam), porque a atualização substitui o objeto.
 */
export async function completarCadastroNaConta(authUid: string, dados: Record<string, string>): Promise<void> {
  const client = adminClient();
  if (!client) throw new Error("Serviço de conta indisponível.");
  const { data, error: erroAoLer } = await client.auth.admin.getUserById(authUid);
  if (erroAoLer || !data.user) throw new Error("Conta não encontrada.");
  const { error } = await client.auth.admin.updateUserById(authUid, {
    user_metadata: { ...(data.user.user_metadata ?? {}), ...dados },
  });
  if (error) throw error;
}

/** Bloqueia o login da conta (cerca de 100 anos). Dá para desbloquear no painel do Supabase. */
export async function bloquearLogin(authUid: string): Promise<void> {
  const client = adminClient();
  if (!client) throw new Error("Serviço de conta indisponível.");
  const { error } = await client.auth.admin.updateUserById(authUid, { ban_duration: "876000h" });
  if (error) throw error;
}

/** Apaga a conta de login. Não tem volta. */
export async function apagarConta(authUid: string): Promise<void> {
  const client = adminClient();
  if (!client) throw new Error("Serviço de conta indisponível.");
  const { error } = await client.auth.admin.deleteUser(authUid);
  if (error) throw error;
}
