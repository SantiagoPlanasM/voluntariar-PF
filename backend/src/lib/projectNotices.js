// src/lib/projectNotices.js — cancelar un voluntariado, o volver a activarlo, les avisa a quienes estaban anotados.
//
// Son dos pasos (regla 21). `statusNotice` va DENTRO de la transacción que cambia el estado, con la fila del proyecto
// tomada: ahí se sabe si el estado cambió de verdad y quién estaba aceptado en ese momento. `notifyPeople` y `emailsOf`
// van después del COMMIT.
const { notify } = require('./notify');
const { projectCancelledEmail, projectReactivatedEmail } = require('./emailTemplates');
const { appUrl } = require('./authCommon');

const EMAIL_OF = { project_cancelled: projectCancelledEmail, project_reactivated: projectReactivatedEmail };

/** El tipo de aviso que corresponde al cambio de estado; null si no hay nada que avisar. */
function noticeType(before, after) {
  if (before !== 'cancelled' && after === 'cancelled') return 'project_cancelled';
  // Solo desde cancelado: a ellos les habíamos dicho que no iba.
  if (before === 'cancelled' && after === 'active') return 'project_reactivated';
  return null;
}

/**
 * A quién avisarle, y qué, cuando el voluntariado pasa de `before` a `after`: { type, project, ngo, people }, o null.
 * Al cancelarlo también cancela sus entrevistas programadas.
 * @param {{ id: string, title: string }} project
 * @param {{ id: string, name: string }} ngo
 */
async function statusNotice(tx, { project, ngo, before, after }) {
  const type = noticeType(before, after);
  if (!type) return null;
  const people = await tx.all(
    `SELECT e.user_id, e.status, u.name, u.email,
            EXISTS (SELECT 1 FROM reuniones r WHERE r.enrollment_id = e.id AND r.estado = 'programada') AS had_interview
     FROM enrollments e JOIN users u ON u.id = e.user_id
     WHERE e.project_id = $1 AND e.status IN ('approved', 'pending')`, [project.id]);
  if (type === 'project_cancelled') {
    await tx.run(
      `UPDATE reuniones SET estado='cancelada', updated_at=CURRENT_TIMESTAMP WHERE project_id=$1 AND estado='programada'`,
      [project.id]);
  }
  return { type, project, ngo, people };
}

function whatNow({ status, had_interview }) {
  if (status === 'approved') return 'ya no hace falta que vayas';
  return had_interview ? 'tu postulación no sigue y la entrevista tampoco' : 'tu postulación no sigue';
}

function textOf(type, person, ngo) {
  if (type === 'project_cancelled') return `${ngo.name} canceló el voluntariado: ${whatNow(person)}. Si lo vuelve a activar, te avisamos.`;
  return person.status === 'approved'
    ? `${ngo.name} lo volvió a activar y seguís teniendo tu lugar. Revisá cuándo y dónde es antes de ir.`
    : `${ngo.name} lo volvió a activar. Tu postulación sigue pendiente.`;
}

/** El aviso en la app para cada persona. Si alguno falla, no frena a los demás ni a la respuesta. */
function notifyPeople({ type, project, ngo, people }) {
  const title = type === 'project_cancelled' ? `Se canceló "${project.title}"` : `Vuelve "${project.title}"`;
  return Promise.all(people.map((person) =>
    notify(person.user_id, type, title, textOf(type, person, ngo), { project_id: project.id, ngo_id: ngo.id })
      .catch((err) => console.error(`${type}: no se pudo avisar:`, err.message))));
}

/** Los mails, { to, subject, html }: solo para las aceptadas, que son las que iban a ir. */
function emailsOf({ type, project, ngo, people }) {
  return people.filter((person) => person.status === 'approved').map((person) => ({
    to: person.email,
    ...EMAIL_OF[type]({
      volunteerName: person.name, projectTitle: project.title, projectId: project.id, ngoName: ngo.name, appUrl: appUrl(),
    }),
  }));
}

module.exports = { statusNotice, notifyPeople, emailsOf };
