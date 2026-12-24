// A dónde lleva cada notificación (lo que guarda el backend en `data` según el tipo).
import { describe, it, expect } from 'vitest';
import { KIND, notificationHref } from './NotificationsScreen';

const n = (type: string, data: Record<string, unknown> | null = null) => ({ type, data });

describe('notificationHref', () => {
  it('una solicitud de inscripción lleva al voluntariado en el panel de la ONG', () => {
    expect(notificationHref(n('new_enrollment', { project_id: 'p1', user_id: 'u1' }))).toBe('/ngo/dashboard/project/p1');
  });
  it('si alguien se da de baja, también: ahí la ONG ve a quiénes puede aceptar', () => {
    expect(notificationHref(n('enrollment_cancelled', { project_id: 'p1', user_id: 'u1' }))).toBe('/ngo/dashboard/project/p1');
    expect(notificationHref(n('enrollment_cancelled', { project_id: 'p1' }))).toBe('/ngo/dashboard/project/p1');   // borró su cuenta
  });
  it('una donación recibida lleva al voluntariado que la recibió', () => {
    expect(notificationHref(n('donation_received', { project_id: 'p2', donation_id: 'd1' }))).toBe('/ngo/dashboard/project/p2');
  });
  it('una donación revertida (devolución o contracargo, §311) lleva al voluntariado; sin proyecto, al panel', () => {
    expect(notificationHref(n('donation_reversed', { project_id: 'p2', donation_id: 'd1' }))).toBe('/ngo/dashboard/project/p2');
    expect(notificationHref(n('donation_reversed', {}))).toBe('/ngo/dashboard');
  });
  it('una propuesta de patrocinio lleva a Patrocinios', () => {
    expect(notificationHref(n('sponsor_proposal', { project_id: 'p1', empresa_id: 'e1' }))).toBe('/ngo/patrocinios');
  });
  it('vincular Mercado Pago de nuevo lleva a esa sección del perfil', () => {
    expect(notificationHref(n('mp_reconnect_needed', { ngo_id: 'n1' }))).toBe('/ngo/profile#mercadopago');
  });
  // "Mis voluntariados" empieza en Próximos, y lo que no te aceptaron, una entrevista o un cancelado están en Postulaciones.
  it('la respuesta a una postulación lleva a Mis voluntariados: si no te eligieron, a Postulaciones', () => {
    expect(notificationHref(n('enrollment_approved', { project_id: 'p1' }))).toBe('/participation');
    expect(notificationHref(n('enrollment_rejected', { project_id: 'p1' }))).toBe('/participation?ver=postulaciones');
  });
  it('un voluntariado cancelado lleva a Postulaciones; si vuelve, al voluntariado', () => {
    expect(notificationHref(n('project_cancelled', { project_id: 'p1', ngo_id: 'n1' }))).toBe('/participation?ver=postulaciones');
    expect(notificationHref(n('project_reactivated', { project_id: 'p1', ngo_id: 'n1' }))).toBe('/project/p1');
    expect(notificationHref(n('project_reactivated', {}))).toBeNull();
  });
  it('si la ONG borró su cuenta no queda ni la postulación: lleva a buscar otro', () => {
    expect(notificationHref(n('project_cancelled', {}))).toBe('/explore');
  });
  it('uno que terminó lleva al certificado de esa postulación', () => {
    expect(notificationHref(n('project_completed', { project_id: 'p1', ngo_id: 'n1', enrollment_id: 'e1' }))).toBe('/certificado/e1');
    expect(notificationHref(n('project_completed', { project_id: 'p1' }))).toBe('/participation');
  });
  it('las horas cargadas se ven en Postulaciones, esté terminado o no', () => {
    expect(notificationHref(n('hours_logged', { project_id: 'p1', ngo_id: 'n1' }))).toBe('/participation?ver=postulaciones');
  });
  it('un seguidor nuevo lleva a su perfil', () => {
    expect(notificationHref(n('new_follower', { follower_id: 'u9' }))).toBe('/volunteer/u9');
  });
  it('un patrocinio aceptado lleva al voluntariado; uno rechazado, al perfil de la empresa', () => {
    expect(notificationHref(n('sponsor_accepted', { project_id: 'p1' }))).toBe('/project/p1');
    expect(notificationHref(n('sponsor_rejected', { project_id: 'p1' }))).toBe('/company/profile');
  });
  it('sin ids o con datos rotos no inventa un destino', () => {
    expect(notificationHref(n('new_follower', {}))).toBeNull();
    expect(notificationHref(n('new_enrollment'))).toBe('/ngo/dashboard');
    expect(notificationHref(n('new_enrollment', { project_id: 5 }))).toBe('/ngo/dashboard');
    expect(notificationHref(n('algo_nuevo', { project_id: 'p1' }))).toBeNull();
    // La invitación al equipo lleva a "Equipos" en el perfil (antes, a Configuración: §296); al dueño, quien se
    // sumó lo lleva a su equipo.
    expect(notificationHref(n('team_invite', { ngo_id: 'ngo-1' }))).toBe('/profile#equipos');
    expect(notificationHref(n('team_joined', { ngo_id: 'ngo-1', user_id: 'u1' }))).toBe('/ngo/equipo');
    // §355: lo mismo con las empresas: al voluntario, "Empresas" en su perfil; a la empresa, sus empleados.
    expect(notificationHref(n('company_invite', { empresa_id: 'c1' }))).toBe('/profile#empresas');
    expect(notificationHref(n('company_joined', { empresa_id: 'c1', user_id: 'u1' }))).toBe('/company/empleados');
    expect(notificationHref({ type: 'new_project', data: undefined })).toBeNull();
  });
  it('escapa el id para que no rompa la ruta', () => {
    expect(notificationHref(n('new_enrollment', { project_id: 'a/b' }))).toBe('/ngo/dashboard/project/a%2Fb');
  });
});

describe('notificationHref: cambios en el equipo y en los empleados', () => {
  it('si te sacaron, al perfil de la ONG o de la empresa (ahí está "Mensaje")', () => {
    expect(notificationHref(n('team_removed', { ngo_id: 'n/1' }))).toBe('/ngo/n%2F1');
    expect(notificationHref(n('company_removed', { empresa_id: 'c1' }))).toBe('/company/c1');
  });
  it('si te cambiaron el rol, al panel de esa ONG', () => {
    expect(notificationHref(n('team_role_changed', { ngo_id: 'n1' }))).toBe('/equipo/n1');
  });
  it('si alguien rechazó o se fue, a la lista del equipo o de los empleados', () => {
    for (const t of ['team_declined', 'team_left']) expect(notificationHref(n(t, { ngo_id: 'n1' }))).toBe('/ngo/equipo');
    for (const t of ['company_declined', 'company_left']) expect(notificationHref(n(t, { empresa_id: 'c1' }))).toBe('/company/empleados');
  });
  it('sin el id, a ningún lado', () => {
    for (const t of ['team_removed', 'team_role_changed', 'company_removed']) expect(notificationHref(n(t))).toBeNull();
  });
});

// §317: la respuesta a la validación de la ONG lleva a su pantalla (aprobada o rechazada, con el motivo).
describe('notificationHref: validación de la ONG', () => {
  it('aprobada o rechazada → /ngo/validacion', () => {
    expect(notificationHref(n('ngo_validation_approved', { ngo_id: 'n1' }))).toBe('/ngo/validacion');
    expect(notificationHref(n('ngo_validation_rejected', { ngo_id: 'n1' }))).toBe('/ngo/validacion');
  });
  it('a los administradores, que hay una para revisar → el panel de administración', () => {
    expect(notificationHref(n('ngo_validation_requested', { ngo_id: 'n1' }))).toBe('/admin/validaciones');
  });
});

// §270: los avisos de entrevistas (§261) y del acuerdo de patrocinio (§264) no llevaban a ningún lado.
describe('notificationHref: entrevistas y acuerdo de patrocinio', () => {
  it('las entrevistas llevan a Postulaciones, que es donde se ven', () => {
    for (const t of ['interview_scheduled', 'interview_rescheduled', 'interview_cancelled'])
      expect(notificationHref(n(t, { project_id: 'p1', enrollment_id: 'e1' }))).toBe('/participation?ver=postulaciones');
  });
  it('los del acuerdo llevan a la pantalla del acuerdo, la de la ONG o la de la empresa según quién lo recibe', () => {
    for (const t of ['sponsorship_message', 'sponsorship_changed', 'sponsorship_accepted_by_other', 'sponsorship_closed', 'sponsorship_rejected']) {
      const data = { project_id: 'p1', empresa_id: 'e/1' };
      expect(KIND[t], t).toBeDefined();   // con su ícono, no la campanita de los que no conoce
      expect(notificationHref(n(t, data), 'ngo')).toBe('/ngo/patrocinios/e%2F1/p1');
      expect(notificationHref(n(t, data), 'company')).toBe('/company/patrocinios/e%2F1/p1');
    }
  });
  it('sin los ids o sin el rol, a la lista de patrocinios de cada uno (o a ningún lado)', () => {
    expect(notificationHref(n('sponsorship_message', { project_id: 'p1' }), 'ngo')).toBe('/ngo/patrocinios');
    expect(notificationHref(n('sponsorship_message', { project_id: 'p1' }), 'company')).toBe('/company/profile');
    expect(notificationHref(n('sponsorship_message', { project_id: 'p1', empresa_id: 'e1' }))).toBeNull();
  });
});
