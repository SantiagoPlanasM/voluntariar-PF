// El globito de cada notificación (decisión del 14/11, PLAN_FEBRERO punto 9): el verde es personas, así que solo
// "te aceptaron" lo lleva. "Acuerdo cerrado", "te sumaste al equipo" y "ONG validada" van en el neutro (`bg-ink`).
import { describe, it, expect } from 'vitest';
import { KIND } from './NotificationsScreen';

describe('globito de la notificación', () => {
  it('solo "te aceptaron" va en verde', () => {
    const verdes = Object.entries(KIND).filter(([, k]) => /(?<![\w-])bg-people(?![\w-])/.test(k.badge)).map(([t]) => t);
    expect(verdes).toEqual(['enrollment_approved']);
  });

  it('acuerdo cerrado, te sumaste al equipo, ONG validada, las horas y el certificado van en el neutro', () => {
    for (const t of ['sponsorship_closed', 'team_joined', 'ngo_validation_approved', 'ngo_validation_requested', 'company_invite', 'company_joined', 'project_reactivated', 'hours_logged', 'project_completed', 'team_role_changed']) {
      expect(KIND[t]?.badge, t).toBe('bg-ink text-on-ink');
    }
  });

  it('un voluntariado cancelado y una baja van apagados, como lo que no sigue', () => {
    expect(KIND.project_cancelled.badge).toBe(KIND.interview_cancelled.badge);
    expect(KIND.enrollment_cancelled.badge).toBe(KIND.interview_cancelled.badge);
    for (const t of ['team_removed', 'team_declined', 'team_left', 'company_removed', 'company_declined', 'company_left']) {
      expect(KIND[t]?.badge).toBe(KIND.interview_cancelled.badge);
    }
  });
});
