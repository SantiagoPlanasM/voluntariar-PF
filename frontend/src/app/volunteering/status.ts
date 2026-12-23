// src/app/volunteering/status.ts — cómo se nombra un voluntariado que ya no está activo. Lo usan el panel de la ONG
// y el de la empresa (antes cada uno tenía lo suyo, y el de la ONG decía "Completado" también para un cancelado; §256).
export const PROJECT_STATUS_LABEL: Record<string, string> = { completed: 'Finalizado', cancelled: 'Cancelado' };

/** El aviso cuando la ONG decide sobre una postulación, igual en el panel y en el detalle del voluntariado. */
export const decisionText = (status: 'approved' | 'rejected', name: string): string =>
  `${status === 'approved' ? 'Aceptaste' : 'Rechazaste'} a ${name}`;

const REJECT = { confirmLabel: 'Rechazar', cancelLabel: 'Volver', danger: true };
/** La pregunta antes de rechazar a una persona, la misma en todas las pantallas: el aviso y el mail salen en el momento. */
export const rejectQuestion = (name: string, project: string, status = 'pending') => ({
  ...REJECT, title: `¿Rechazar a ${name}?`,
  body: `Le llega un aviso y un email de que no quedó en "${project}".${status === 'approved' ? ' Su cupo queda libre.' : ''}`,
});
/** La de varias juntas. `what`: "3 postulaciones". */
export const rejectManyQuestion = (what: string) => ({
  ...REJECT, title: `¿Rechazar ${what}?`,
  body: 'A cada persona le llega un aviso y un email. Si alguna estaba aprobada, su cupo queda libre.',
});
