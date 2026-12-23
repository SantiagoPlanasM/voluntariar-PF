// Las invitaciones sin aceptar, iguales en el equipo de la ONG (NGOTeam) y en los empleados de la empresa
// (CompanyEmployees): hasta que la persona acepta se sabe solo el mail que se escribió, y sacarla es cancelar la invitación.

/** Cómo nombrar a la persona: por su nombre si aceptó; si no, por el mail. */
export const personLabel = (p: { name?: string; email: string }) => p.name ?? p.email;

export const removeButtonLabel = (p: { status: string; email: string }, active: string) =>
  (p.status === 'invited' ? `Cancelar la invitación a ${p.email}` : active);

export const cancelInviteDialog = (email: string) => ({
  title: `¿Cancelar la invitación a ${email}?`,
  body: 'Ya no va a poder aceptarla. Podés volver a invitarla.',
  confirmLabel: 'Cancelar invitación', cancelLabel: 'Volver', danger: true,
});
