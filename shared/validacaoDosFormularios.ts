/**
 * Erros dos formulários "Novo paciente" e "Nova consulta", em linguagem simples,
 * para aparecer junto do campo (QA de 09/12/2026: dava para tentar enviar vazio e
 * o único aviso era um toast genérico, ou nenhum antes do envio). "" = sem erro.
 * O servidor confere o mesmo (patients.create / appointments.create).
 */

export const EMAIL_VALIDO = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function errosDoNovoPaciente(f: { firstName: string; lastName: string; email: string; phone: string }) {
  const email = f.email.trim();
  return {
    firstName: !f.firstName.trim() ? "Informe o nome." : "",
    lastName: !f.lastName.trim() ? "Informe o sobrenome." : "",
    email: !email
      ? "Informe o e-mail."
      : !EMAIL_VALIDO.test(email)
        ? "E-mail inválido. Confira o @ e o final, como nome@gmail.com."
        : "",
    phone: f.phone && f.phone.replace(/\D/g, "").length < 10 ? "Telefone incompleto (DDD + número)." : "",
  };
}

export function errosDaNovaConsulta(f: { patientId: string; date: string; time: string; duration: string }) {
  const duracao = Number.parseInt(f.duration, 10);
  return {
    patientId: !f.patientId ? "Escolha o paciente." : "",
    date: !f.date ? "Escolha a data." : "",
    time: !f.time ? "Escolha a hora." : "",
    duration: !Number.isFinite(duracao) || duracao < 5 || duracao > 480 ? "Informe uma duração entre 5 e 480 minutos." : "",
  };
}

export const temErro = (erros: Record<string, string>) => Object.values(erros).some(Boolean);
