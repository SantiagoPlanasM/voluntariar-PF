// src/lib/projectNotices.js — a quién avisarle cuando un voluntariado se cancela, vuelve o termina, y cuando borra su cuenta la
// ONG o alguien que iba a ir.
//
// Son dos pasos (regla 21). `statusNotice`, `closingNotices` y `vacatedProjects` van DENTRO de la transacción que hace el cambio,
// con las filas tomadas: ahí se sabe qué cambió de verdad y quién estaba aceptado en ese momento. `notifyPeople`,
// `notifyOwners` y `emailsOf` van después del COMMIT.
const { notify } = require('./notify');
const { projectCancelledEmail, projectReactivatedEmail } = require('./emailTemplates');
const { appUrl } = require('./authCommon');

const TITLE_OF = { project_cancelled: 'Se canceló', project_reactivated: 'Vuelve', project_completed: 'Terminó' };
// Que terminó va solo como aviso: los mails tienen un tope por día.
const EMAIL_OF = { project_cancelled: projectCancelledEmail, project_reactivated: projectReactivatedEmail };

/** El tipo de aviso que corresponde al cambio de estado; null si no hay nada que avisar. */
function noticeType(before, after) {
  if (before !== 'cancelled' && after === 'cancelled') return 'project_cancelled';
  if (before !== 'completed' && after === 'completed') return 'project_completed';
  // Solo desde cancelado: a ellos les habíamos dicho que no iba.
  if (before === 'cancelled' && after === 'active') return 'project_reactivated';
  return null;
}

/** Las personas aceptadas y pendientes de un voluntariado, con lo que hace falta para avisarles. */
const peopleOf = (tx, projectId) => tx.all(
  `SELECT e.id AS enrollment_id, e.user_id, e.status, u.name, u.email,
          EXISTS (SELECT 1 FROM reuniones r WHERE r.enrollment_id = e.id AND r.estado = 'programada') AS had_interview
   FROM enrollments e JOIN users u ON u.id = e.user_id
   WHERE e.project_id = $1 AND e.status IN ('approved', 'pending')`, [projectId]);

/**
 * A quién avisarle, y qué, cuando el voluntariado pasa de `before` a `after`: { type, project, ngo, people }, o null.
 * Al cancelarlo también cancela sus entrevistas programadas.
 * @param {{ id: string, title: string }} project
 * @param {{ id: string, name: string }} ngo
 */
async function statusNotice(tx, { project, ngo, before, after }) {
  const type = noticeType(before, after);
  if (!type) return null;
  const people = await peopleOf(tx, project.id);
  if (type === 'project_cancelled') {
    await tx.run(
      `UPDATE reuniones SET estado='cancelada', updated_at=CURRENT_TIMESTAMP WHERE project_id=$1 AND estado='programada'`,
      [project.id]);
  }
  // Finalizado, solo a las aceptadas: son las que tienen certificado.
  if (type === 'project_completed') return { type, project, ngo, people: people.filter((p) => p.status === 'approved') };
  return { type, project, ngo, people };
}

/**
 * Los avisos por los voluntariados activos de una ONG que borra su cuenta, con la forma de statusNotice y `ngoLeft`: se van con
 * ella. [] si la cuenta no es de una ONG. Va antes de borrar.
 * Toma las filas en el orden de una decisión de la ONG (la postulación y después el voluntariado: applyDecision en
 * routes/enrollments.js): si hay una en curso la espera, y la que llega después espera al borrado. A las personas las lee al
 * final: con los voluntariados tomados ya no entra ninguna postulación.
 */
async function closingNotices(tx, userId) {
  await tx.all(
    `SELECT e.id FROM enrollments e JOIN projects p ON p.id = e.project_id JOIN ngos n ON n.id = p.ngo_id
     WHERE n.user_id = $1 FOR UPDATE OF e`, [userId]);
  const ngo = await tx.get('SELECT id, nombre AS name FROM ngos WHERE user_id=$1 FOR UPDATE', [userId]);
  if (!ngo) return [];
  const projects = await tx.all('SELECT id, titulo AS title, status FROM projects WHERE ngo_id=$1 FOR UPDATE', [ngo.id]);
  const notices = [];
  for (const { id, title, status } of projects) {
    if (status === 'active')
      notices.push({ type: 'project_cancelled', ngoLeft: true, project: { id, title }, ngo, people: await peopleOf(tx, id) });
  }
  return notices;
}

/** De los voluntariados donde queda un lugar libre porque la persona aceptada borra su cuenta, los activos, con la dueña de la ONG. */
const vacatedProjects = (tx, projectIds) => tx.all(
  `SELECT p.id, p.titulo AS title, n.user_id AS owner_id FROM projects p JOIN ngos n ON n.id = p.ngo_id
   WHERE p.id = ANY($1) AND p.status = 'active'`, [projectIds]);

function whatNow({ status, had_interview }) {
  if (status === 'approved') return 'ya no hace falta que vayas';
  return had_interview ? 'tu postulación no sigue y la entrevista tampoco' : 'tu postulación no sigue';
}

function textOf({ type, ngo, ngoLeft }, person) {
  if (ngoLeft) return `${ngo.name} ya no está en Sumate: ${whatNow(person)}.`;
  if (type === 'project_completed') return `${ngo.name} lo finalizó. Ya tenés tu certificado.`;
  if (type === 'project_cancelled') return `${ngo.name} canceló el voluntariado: ${whatNow(person)}. Si lo vuelve a activar, te avisamos.`;
  return person.status === 'approved'
    ? `${ngo.name} lo volvió a activar y seguís teniendo tu lugar. Revisá cuándo y dónde es antes de ir.`
    : `${ngo.name} lo volvió a activar. Tu postulación sigue pendiente.`;
}

/** notify() que no rechaza: si un aviso falla, no frena a los demás ni a la respuesta. */
const tell = (userId, type, ...content) => notify(userId, type, ...content)
  .catch((err) => console.error(`${type}: no se pudo avisar:`, err.message));

/** Los ids para el link del aviso; el certificado es de cada postulación. Si la ONG borró su cuenta, ninguno: ya no hay
 *  voluntariado al que llevar. */
function dataOf({ type, project, ngo, ngoLeft }, { enrollment_id }) {
  if (ngoLeft) return {};
  const ids = { project_id: project.id, ngo_id: ngo.id };
  return type === 'project_completed' ? { ...ids, enrollment_id } : ids;
}

/** El aviso en la app para cada persona. */
function notifyPeople(notice) {
  const { type, project, people } = notice;
  const title = `${TITLE_OF[type]} "${project.title}"`;
  return Promise.all(people.map((person) => tell(person.user_id, type, title, textOf(notice, person), dataOf(notice, person))));
}

/** A la dueña de cada ONG: alguien que había aceptado borró su cuenta. No dice quién era: pidió que se borren sus datos. */
const notifyOwners = (projects) => Promise.all(projects.map(({ id, title, owner_id }) => tell(
  owner_id, 'enrollment_cancelled', 'Una persona que habías aceptado borró su cuenta',
  `Ya no va a "${title}". Quedó un lugar libre.`, { project_id: id })));

/** Los mails, { to, subject, html }: solo para las aceptadas, que son las que iban a ir. */
function emailsOf({ type, project, ngo, ngoLeft, people }) {
  if (!EMAIL_OF[type]) return [];
  return people.filter((person) => person.status === 'approved').map((person) => ({
    to: person.email,
    ...EMAIL_OF[type]({
      volunteerName: person.name, projectTitle: project.title, projectId: project.id, ngoName: ngo.name, ngoLeft, appUrl: appUrl(),
    }),
  }));
}

module.exports = { statusNotice, closingNotices, vacatedProjects, notifyPeople, notifyOwners, emailsOf };
