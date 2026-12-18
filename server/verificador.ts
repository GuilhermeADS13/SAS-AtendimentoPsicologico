import { eq, sql, type SQL } from "drizzle-orm";
import type { getDb } from "./db";
import { assinaturas, therapists, users } from "../drizzle/schema";
import { formatarData } from "@shared/datas";
import { PRAZO_DO_CONVITE_DIAS, conviteVenceEm } from "@shared/convite";
import { ehCortesia, situacaoDaAssinatura } from "@shared/assinatura";
import { formatarReais, planoEfetivo, planoPorId, valorDoPlano } from "@shared/precos";
import { contarPacientesCobrados } from "./assinaturas";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

export type GrupoDoAchado = "conta" | "agenda" | "emails" | "assinatura";

export type Achado = {
  grupo: GrupoDoAchado;
  /** "atencao": algo a resolver. "aviso": vale olhar, mas pode ser normal (conta de teste, por exemplo). */
  nivel: "atencao" | "aviso";
  quem: string;
  /** E-mail da conta ou da ficha: é por ele que o suporte acha a pessoa. */
  email: string | null;
  problema: string;
  oQueFazer: string;
};

const ORDEM_DOS_GRUPOS: GrupoDoAchado[] = ["conta", "agenda", "emails", "assinatura"];

/** Linhas do SQL direto (postgres.js devolve número como string em count/bigint). */
const linhas = async <T>(db: Db, consulta: SQL) => (await db.execute(consulta)) as unknown as T[];

const nomeDaFicha = (l: { firstName: string | null; lastName: string | null; psicologa: string | null }) =>
  `${[l.firstName, l.lastName].filter(Boolean).join(" ") || "Paciente sem nome"} (paciente de ${l.psicologa || "psicóloga sem nome"})`;

const plural = (n: number, um: string, varios: string) => (n === 1 ? um : varios);

/**
 * Verificador de contas do admin (pedido de 17/12/2026, depois de uma paciente que não entrava no app):
 * confere conta e vínculo, agenda, e-mails e uso, e assinatura, e devolve o que está
 * fora do lugar com o que fazer. Só lê: nada é corrigido aqui.
 */
export async function verificarContas(db: Db, agora: Date = new Date()): Promise<{ geradoEm: Date; achados: Achado[] }> {
  const achados: Achado[] = [];
  const add = (a: Achado) => achados.push(a);

  // ── Conta e vínculo ────────────────────────────────────────────────────────
  for (const u of await linhas<{ name: string | null; email: string | null }>(db, sql`
    select u.name, u.email from users u
     where u.role = 'therapist' and not exists (select 1 from therapists t where t."userId" = u.id)`)) {
    add({
      grupo: "conta", nivel: "atencao", quem: u.name || u.email || "Conta sem nome", email: u.email,
      problema: "A conta está como psicóloga, mas não tem o cadastro profissional (CRP).",
      oQueFazer: "Conferir a solicitação de acesso dela nesta página.",
    });
  }

  for (const u of await linhas<{ name: string | null; email: string | null }>(db, sql`
    select u.name, u.email from therapists t join users u on u.id = t."userId"
     where u.role not in ('therapist', 'admin')`)) {
    add({
      grupo: "conta", nivel: "atencao", quem: u.name || u.email || "Conta sem nome", email: u.email,
      problema: "Tem cadastro profissional, mas a conta está como paciente.",
      oQueFazer: "Conferir a solicitação de acesso dela nesta página.",
    });
  }

  for (const f of await linhas<{ firstName: string | null; lastName: string | null; psicologa: string | null; desde: Date; email: string | null }>(db, sql`
    select p."firstName", p."lastName", tu.name as psicologa, coalesce(p."conviteRenovadoEm", p."createdAt") as desde, p.email
      from patients p
      join therapists t on t.id = p."therapistId"
      join users tu on tu.id = t."userId"
     where p."userId" is null and p."vinculoRecusadoEm" is null and p.status in ('pending', 'active')
       and exists (select 1 from users u where lower(trim(u.email)) = lower(trim(p.email)))
       and coalesce(p."conviteRenovadoEm", p."createdAt") > now() - make_interval(days => ${PRAZO_DO_CONVITE_DIAS}::int)
       and coalesce(p."conviteRenovadoEm", p."createdAt") < now() - interval '3 days'`)) {
    add({
      grupo: "conta", nivel: "atencao", quem: nomeDaFicha(f), email: f.email,
      problema: `Já tem conta com o e-mail da ficha, mas não aceitou o convite (aberto desde ${formatarData(f.desde)}).`,
      oQueFazer: "Peça para entrar e tocar em “Aceitar” no topo da página. Se ainda está ligado a outra psicóloga, o convite só aparece depois que ele encerrar aquele vínculo.",
    });
  }

  for (const f of await linhas<{ firstName: string | null; lastName: string | null; psicologa: string | null; desde: Date; email: string | null }>(db, sql`
    select p."firstName", p."lastName", tu.name as psicologa, coalesce(p."conviteRenovadoEm", p."createdAt") as desde, p.email
      from patients p
      join therapists t on t.id = p."therapistId"
      join users tu on tu.id = t."userId"
     where p."userId" is null and p."vinculoRecusadoEm" is null and p.status in ('pending', 'active')
       and nullif(trim(p.email), '') is not null
       and coalesce(p."conviteRenovadoEm", p."createdAt") <= now() - make_interval(days => ${PRAZO_DO_CONVITE_DIAS}::int)`)) {
    add({
      grupo: "conta", nivel: "aviso", quem: nomeDaFicha(f), email: f.email,
      problema: `O convite venceu em ${formatarData(conviteVenceEm({ conviteRenovadoEm: f.desde, createdAt: f.desde }))} sem o paciente se ligar à ficha.`,
      oQueFazer: "Se ele vai usar o app, a psicóloga reenvia pelo “Enviar convite por e-mail” na ficha (vale mais 30 dias). Paciente só presencial não precisa de conta.",
    });
  }

  for (const u of await linhas<{ name: string | null; email: string | null; createdAt: Date }>(db, sql`
    select u.name, u.email, u."createdAt" from users u
     where u.role in ('user', 'patient') and u."createdAt" < now() - interval '7 days'
       and not exists (select 1 from patients p where p."userId" = u.id)
       and not exists (select 1 from patients p where p."userId" is null and lower(trim(p.email)) = lower(trim(u.email)))
       and not exists (select 1 from "therapistRequests" r where r."userId" = u.id)
       and not exists (select 1 from "pedidosParaConhecer" pc where pc."pacienteUserId" = u.id)`)) {
    add({
      grupo: "conta", nivel: "aviso", quem: u.name || u.email || "Conta sem nome", email: u.email,
      problema: `Conta de paciente criada em ${formatarData(u.createdAt)}, sem nenhuma psicóloga ligada.`,
      oQueFazer: "Pode ser conta de teste, ou a psicóloga cadastrou outro e-mail na ficha. Se souber quem atende, confira o e-mail da ficha.",
    });
  }

  for (const d of await linhas<{ email: string; n: string | number; nomes: string; primeira: Date; ultima: Date }>(db, sql`
    select lower(trim(u.email)) as email, count(*) as n, string_agg(coalesce(u.name, 'sem nome'), ' / ' order by u.id) as nomes,
           min(u."createdAt") as primeira, max(u."createdAt") as ultima
      from users u
     where nullif(trim(u.email), '') is not null
     group by lower(trim(u.email))
    having count(*) > 1`)) {
    const n = Number(d.n);
    add({
      grupo: "conta", nivel: "atencao", quem: d.nomes, email: d.email,
      problema: `${n} contas no sistema com o mesmo e-mail (criadas ${n === 2 ? "em" : "entre"} ${formatarData(d.primeira)} e ${formatarData(d.ultima)}).`,
      oQueFazer: "Acontece quando o login é apagado e criado de novo: a ficha pode ter ficado ligada à conta antiga. Confira qual está em uso antes de mexer.",
    });
  }

  // ── Agenda ─────────────────────────────────────────────────────────────────
  for (const a of await linhas<{ psicologa: string | null; email: string | null; n: string | number; primeira: Date; ultima: Date }>(db, sql`
    select tu.name as psicologa, tu.email, count(*) as n, min(a."scheduledAt") as primeira, max(a."scheduledAt") as ultima
      from appointments a
      join therapists t on t.id = a."therapistId"
      join users tu on tu.id = t."userId"
     where a.status = 'scheduled' and a."scheduledAt" < now() - interval '1 day'
     group by t.id, tu.name, tu.email`)) {
    const n = Number(a.n);
    add({
      grupo: "agenda", nivel: "atencao", quem: a.psicologa || "Psicóloga sem nome", email: a.email,
      problema: n === 1
        ? `A consulta de ${formatarData(a.primeira)} já passou e continua “agendada”.`
        : `${n} consultas que já passaram continuam “agendadas” (de ${formatarData(a.primeira)} a ${formatarData(a.ultima)}).`,
      oQueFazer: "Na Agenda, filtro “Consultas aguardando desfecho”, ela marca o que houve em cada uma.",
    });
  }

  for (const v of await linhas<{ psicologa: string | null; email: string | null; n: string | number; primeira: Date }>(db, sql`
    select tu.name as psicologa, tu.email, count(*) as n, min(v."createdAt") as primeira
      from "videoCalls" v
      join therapists t on t.id = v."therapistId"
      join users tu on tu.id = t."userId"
     where v.status in ('waiting', 'active') and v."createdAt" < now() - interval '1 day'
     group by t.id, tu.name, tu.email`)) {
    const n = Number(v.n);
    add({
      grupo: "agenda", nivel: "aviso", quem: v.psicologa || "Psicóloga sem nome", email: v.email,
      problema: `${n} ${plural(n, "videochamada ficou aberta", "videochamadas ficaram abertas")} desde ${formatarData(v.primeira)}: a janela foi fechada sem “Encerrar”.`,
      oQueFazer: "Não atrapalha as próximas chamadas; no histórico, a chamada aparece sem a duração.",
    });
  }

  // ── E-mails e uso ──────────────────────────────────────────────────────────
  for (const e of await linhas<{ email: string | null; nome: string | null; n: string | number; ultimo: Date; erro: string | null }>(db, sql`
    select n."recipientEmail" as email, max(u.name) as nome, count(*) as n, max(n."createdAt") as ultimo,
           (array_agg(n."errorMessage" order by n."createdAt" desc))[1] as erro
      from notifications n
      left join users u on lower(trim(u.email)) = lower(trim(n."recipientEmail"))
     where n.status = 'failed' and n."createdAt" > now() - interval '30 days'
     group by n."recipientEmail"`)) {
    const n = Number(e.n);
    const erro = e.erro ? ` Erro: ${e.erro.slice(0, 140)}` : "";
    add({
      grupo: "emails", nivel: "atencao", quem: e.nome || e.email || "Sem destinatário", email: e.email,
      problema: `${n} ${plural(n, "aviso por e-mail não saiu", "avisos por e-mail não saíram")} nos últimos 30 dias (o último em ${formatarData(e.ultimo)}).${erro}`,
      oQueFazer: "Confira se o endereço está certo. Se o erro for de limite, a Brevo envia até 300 por dia.",
    });
  }

  const [fila] = await linhas<{ n: string | number; mais_antigo: Date | null }>(db, sql`
    select count(*) as n, min(n."createdAt") as mais_antigo from notifications n
     where n.status = 'pending' and n."createdAt" < now() - interval '1 day'`);
  if (Number(fila?.n ?? 0) > 0) {
    const n = Number(fila.n);
    add({
      grupo: "emails", nivel: "atencao", quem: "Fila de avisos", email: null,
      problema: `${n} ${plural(n, "aviso está parado", "avisos estão parados")} na fila desde ${formatarData(fila.mais_antigo)}.`,
      oQueFazer: "O envio dos avisos pode ter travado: veja os logs do Render ([Notifications]).",
    });
  }

  // Logins ficam no schema auth do Supabase (no Postgres puro de CI, não existem).
  try {
    for (const u of await linhas<{ nome: string | null; email: string | null; created_at: Date }>(db, sql`
      select coalesce(a.raw_user_meta_data->>'name', a.email) as nome, a.email, a.created_at from auth.users a
       where a.email_confirmed_at is null and a.created_at < now() - interval '2 days'`)) {
      add({
        grupo: "conta", nivel: "atencao", quem: u.nome || "Conta sem nome", email: u.email,
        problema: `Criou a conta em ${formatarData(u.created_at)} e não confirmou o e-mail: não consegue entrar.`,
        oQueFazer: "Peça para procurar o e-mail de confirmação, inclusive no spam. Se não chegou, confira com a pessoa se o endereço está certo.",
      });
    }

    for (const p of await linhas<{ firstName: string | null; lastName: string | null; psicologa: string | null; ultimo: Date; email: string | null }>(db, sql`
      select * from (
        select p."firstName", p."lastName", tu.name as psicologa, u.email,
               greatest(a.last_sign_in_at, (select max(coalesce(s.refreshed_at, s.updated_at)) from auth.sessions s where s.user_id = a.id)) as ultimo
          from patients p
          join users u on u.id = p."userId"
          join auth.users a on u."openId" = 'sb:' || a.id::text
          join therapists t on t.id = p."therapistId"
          join users tu on tu.id = t."userId"
         where p.status = 'active'
           and exists (select 1 from appointments ap where ap."patientId" = p.id and ap.status <> 'cancelled'
                         and ap."scheduledAt" between now() - interval '30 days' and now() + interval '30 days')
      ) x where x.ultimo < now() - interval '15 days'`)) {
      add({
        grupo: "emails", nivel: "aviso", quem: nomeDaFicha(p), email: p.email,
        problema: `Não entra no app desde ${formatarData(p.ultimo)}, mas tem consulta neste período e recebe os avisos por e-mail.`,
        oQueFazer: "Se as consultas são por vídeo no VozInterior, vale a psicóloga confirmar que ele consegue entrar.",
      });
    }
  } catch {
    add({
      grupo: "conta", nivel: "aviso", quem: "Verificador", email: null,
      problema: "Não deu para ler os logins agora: ficaram de fora o e-mail não confirmado e quem não entra no app.",
      oQueFazer: "Tente de novo mais tarde.",
    });
  }

  // ── Assinatura ─────────────────────────────────────────────────────────────
  const contas = await db
    .select({
      therapistId: therapists.id,
      nome: users.name,
      email: users.email,
      role: users.role,
      testeAte: assinaturas.testeAte,
      pagoAte: assinaturas.pagoAte,
      testeAguardando: assinaturas.testeAguardando,
      createdAt: assinaturas.createdAt,
      ciclo: assinaturas.ciclo,
      fundador: assinaturas.fundador,
      plano: assinaturas.plano,
      valorCombinado: assinaturas.valorCombinado,
      temAssinatura: assinaturas.id,
    })
    .from(therapists)
    .innerJoin(users, eq(users.id, therapists.userId))
    .leftJoin(assinaturas, eq(assinaturas.therapistId, therapists.id));
  for (const c of contas) {
    if (c.role === "admin" || ehCortesia(c.pagoAte)) continue;
    const quem = c.nome || `Psicóloga ${c.therapistId}`;
    if (!c.temAssinatura) {
      add({
        grupo: "assinatura", nivel: "atencao", quem, email: c.email,
        problema: "Não tem assinatura registrada.",
        oQueFazer: "Conferir em Assinaturas, nesta página.",
      });
      continue;
    }
    const situacao = situacaoDaAssinatura(
      { testeAte: c.testeAte, pagoAte: c.pagoAte, testeAguardando: c.testeAguardando ?? false, createdAt: c.createdAt },
      agora,
    );
    if (situacao.motivo === "vencido") {
      add({
        grupo: "assinatura", nivel: "atencao", quem, email: c.email,
        problema: `Acesso vencido${situacao.ate ? ` desde ${formatarData(situacao.ate)}` : ""}: o uso novo fica bloqueado.`,
        oQueFazer: "Cobrar o Pix e registrar em Assinaturas, ou combinar com ela.",
      });
    }
    const pacientes = await contarPacientesCobrados(db, c.therapistId);
    const escolhido = planoPorId(c.plano);
    const efetivo = planoEfetivo(c.plano, pacientes);
    if (efetivo.id !== escolhido.id) {
      const ciclo = c.ciclo ?? "mensal";
      const valor = valorDoPlano(pacientes, c.plano, { fundador: c.fundador ?? false, ciclo, combinado: c.valorCombinado });
      add({
        grupo: "assinatura", nivel: "aviso", quem, email: c.email,
        problema: `Tem ${pacientes} pacientes: passou do ${escolhido.nome} para o ${efetivo.nome}${
          valor === null ? " (sob medida, ainda sem valor combinado)" : `, ${formatarReais(valor)} por ${ciclo === "anual" ? "ano" : "mês"}`
        }.`,
        oQueFazer: valor === null ? "Combinar o valor em Assinaturas." : "Conferir o valor ao registrar o próximo Pix.",
      });
    }
  }

  achados.sort(
    (a, b) =>
      ORDEM_DOS_GRUPOS.indexOf(a.grupo) - ORDEM_DOS_GRUPOS.indexOf(b.grupo) ||
      (a.nivel === b.nivel ? 0 : a.nivel === "atencao" ? -1 : 1),
  );
  return { geradoEm: agora, achados };
}
