// src/routes/enrollments.js
const express = require('express');
const db = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');
const { sendEmail } = require('../lib/email');
const {
  newEnrollmentEmail, enrollmentApprovedEmail, enrollmentRejectedEmail, interviewScheduledEmail,
} = require('../lib/emailTemplates');
const { isUniqueViolation } = require('../lib/dbErrors');
const { notify } = require('../lib/notify');
const { createLimiter, take } = require('../lib/rateLimit');
const { tooMany } = require('../lib/authCommon');
const { isIsoDate } = require('../lib/time');
const { checkText, firstError, fitsReal, parsePhone } = require('../lib/inputs');
const { ngoAccess, projectAccess, canManageEnrollments, managedNgoOfEnrollment } = require('../lib/ngoAccess');
const crypto = require('node:crypto');
const { verifiedSql } = require('../lib/ngoValidation');   // T12 (§347): la insignia de la ONG
const {
  roleSlots, lockProject, roleOverflow, RoleFullError, ENROLLMENT_ROLE_COLS, ENROLLMENT_ROLE_JOIN,
  MANAGED_PROJECT_COLS, managedProjects,
} = require('../lib/roleSlots');   // §360: cupos por rol

const ENROLLMENTS_PER_USER = createLimiter({ max: 30, windowMs: 60 * 60 * 1000 });   // cada postulación le manda un mail a la ONG
const ROLE_NOT_IN_PROJECT = 'Ese rol no es de este voluntariado';

const APP_URL = process.env.APP_URL || 'http://localhost:5173';

// Libera un cupo sin dejar el contador en negativo.
const RELEASE_SLOT_SQL = `UPDATE projects SET cupos_ocupados =
          CASE WHEN cupos_ocupados > 0 THEN cupos_ocupados - 1 ELSE 0 END
         WHERE id=$1`;

// Se lanzan DENTRO de una transacción para forzar el ROLLBACK cuando no se pudo tomar el cupo: ya no quedan, o el
// voluntariado está cancelado (un simple `return` haría COMMIT del cambio de estado de la inscripción).
class NoCapacityError extends Error {}
class ProjectCancelledError extends Error {}
class ProjectFinishedError extends Error {}

// Con el voluntariado cancelado no se acepta gente ni se programan entrevistas: a quienes estaban anotados les avisamos que
// no iba (lib/projectNotices). Rechazar, cargar horas y cancelar una entrevista, sí.
const cancelledMessage = (what) => `Este voluntariado está cancelado. Para ${what}, volvé a activarlo.`;
async function isProjectCancelled(q, projectId) {
  return (await q.get('SELECT status FROM projects WHERE id=$1', [projectId]))?.status === 'cancelled';
}

const router = express.Router();

// Estado en inglés en la API (regla 11); en la base, en español.
const INTERVIEW_STATUS = { programada: 'scheduled', realizada: 'done', cancelada: 'cancelled' };
const fmtInterview = (r) => ({
  id: r.id, enrollment_id: r.enrollment_id, date: r.fecha, time: r.horario,
  link: r.link, place: r.lugar, note: r.nota, status: INTERVIEW_STATUS[r.estado],
});

// La entrevista que muestran las listas de postulaciones (§261): la programada si hay; si no, la última.
const INTERVIEW_COLS = `r.id AS i_id, r.fecha AS i_fecha, r.horario AS i_horario, r.link AS i_link, r.lugar AS i_lugar,
              r.nota AS i_nota, r.estado AS i_estado`;
const INTERVIEW_JOIN = `LEFT JOIN reuniones r ON r.id = (
         SELECT r2.id FROM reuniones r2 WHERE r2.enrollment_id = e.id
         ORDER BY CASE WHEN r2.estado = 'programada' THEN 0 ELSE 1 END, r2.created_at DESC, r2.id DESC LIMIT 1)`;
/** Saca las columnas i_* de la fila y las devuelve como `interview` (o null). */
function withInterview({ i_id, i_fecha, i_horario, i_link, i_lugar, i_nota, i_estado, ...row }) {
  const interview = i_id ? fmtInterview({ id: i_id, enrollment_id: row.id, fecha: i_fecha, horario: i_horario,
    link: i_link, lugar: i_lugar, nota: i_nota, estado: i_estado }) : null;
  return { ...row, interview };
}

// Tope de horas cargables a una inscripción: holgado (unas 40 h semanales durante 5 años), solo para
// rechazar valores absurdos o mal tipeados.
const MAX_HORAS = 10000;

/** A quién le avisamos de una postulación nueva o de una baja: la dueña de la ONG del voluntariado. */
const projectOwner = (projectId) => db.get(
  `SELECT u.id, u.email, n.nombre AS ngo_name, p.titulo AS project_title
     FROM projects p JOIN ngos n ON n.id = p.ngo_id JOIN users u ON u.id = n.user_id WHERE p.id = $1`, [projectId]);

/** Lo que manda quien se postula: { error } o el voluntariado, el mensaje y el teléfono (§291), los dos opcionales. El rol se
 *  valida contra los del voluntariado. */
function parseEnrollment({ project_id, message, phone }) {
  if (typeof project_id !== 'string' || !project_id) return { error: 'project_id requerido' };
  const error = checkText(message, { label: 'El mensaje', max: 1000 });
  if (error) return { error };
  const parsed = parsePhone(phone);
  return parsed.error ? { error: parsed.error } : { project_id, message: message || null, phone: parsed.value };
}

// ── POST /api/enrollments ─────────────────────────────────────────────────
router.post('/', requireAuth, requireRole('volunteer'), async (req, res) => {
  try {
    const { error, project_id, message, phone } = parseEnrollment(req.body);
    if (error) return res.status(400).json({ error });
    const { role_id } = req.body;
    const { wait } = take([ENROLLMENTS_PER_USER, req.user.id]);
    if (wait) return tooMany(res, wait, 'Te postulaste a muchos voluntariados seguidos. Esperá un rato e intentá de nuevo.');

    const project = await db.get(
      'SELECT id, titulo, cupos, cupos_ocupados, recibe_si_completo FROM projects WHERE id=$1 AND status=$2',
      [project_id, 'active']
    );
    if (!project) return res.status(404).json({ error: 'Proyecto no encontrado o inactivo' });

    // §360: un rol del voluntariado, o ninguno ("Donde haga falta": role_id ausente o null).
    let role = null;
    if (role_id != null) {
      role = typeof role_id === 'string' ? (await roleSlots(db, project_id)).find((r) => r.id === role_id) : null;
      if (!role) return res.status(400).json({ error: ROLE_NOT_IN_PROJECT });
    }
    // Completo: no se puede postular, salvo que la ONG prendiera "Recibir postulaciones aunque esté completo" (queda
    // pendiente; para aprobar hace falta lugar). Lo mismo con el rol elegido.
    if (!project.recibe_si_completo) {
      if (project.cupos_ocupados >= project.cupos)
        return res.status(409).json({ error: 'El proyecto no tiene cupos disponibles' });
      if (role && role.filled >= role.slots)
        return res.status(409).json({ error: `El rol "${role.name}" está completo` });
    }

    // Verificar duplicado antes de insertar (evita race condition parcial)
    const already = await db.get(
      'SELECT id FROM enrollments WHERE user_id=$1 AND project_id=$2',
      [req.user.id, project_id]
    );
    if (already) return res.status(409).json({ error: 'Ya estás inscripto en este proyecto' });

    // Solo si el voluntariado SIGUE activo. FOR KEY SHARE espera a una edición en curso (el PUT toma la fila con FOR
    // UPDATE): si lo estaban cancelando no entra, y si entra antes, la cancelación ya la ve y le avisa.
    const ins = await db.run(
      `INSERT INTO enrollments (user_id, project_id, status, mensaje, telefono, rol_id)
       SELECT $1, p.id, 'pending', $3, $4, $5 FROM projects p WHERE p.id = $2 AND p.status = 'active' FOR KEY SHARE`,
      [req.user.id, project_id, message, phone, role?.id ?? null]
    );
    if (ins.changes === 0) return res.status(404).json({ error: 'Proyecto no encontrado o inactivo' });

    const enrollment = await db.get(
      `SELECT id, user_id, project_id, status, mensaje AS message, telefono AS phone,
              horas_realizadas, created_at, updated_at, rol_id AS role_id
       FROM enrollments WHERE user_id=$1 AND project_id=$2`,
      [req.user.id, project_id]
    );

    // Notificar a la ONG (in-app + email)
    const ngo = await projectOwner(project_id);
    if (ngo) {
      await notify(ngo.id, 'new_enrollment', 'Nueva solicitud de inscripción',
        `${req.user.name} quiere unirse a "${project.titulo}"`,
        { project_id, user_id: req.user.id }).catch(() => {}); // no bloquear si falla la notif

      const { subject, html } = newEnrollmentEmail({
        ngoName: ngo.ngo_name, volunteerName: req.user.name,
        projectTitle: project.titulo, projectId: project_id, appUrl: APP_URL,
      });
      sendEmail({ to: ngo.email, subject, html }).catch(() => {}); // fire-and-forget, no bloquea la respuesta
    }

    res.status(201).json({ enrollment, message: 'Inscripción enviada. Pendiente de aprobación.' });
  } catch (err) {
    // Manejar constraint UNIQUE a nivel de BD (race condition)
    if (isUniqueViolation(err)) {
      return res.status(409).json({ error: 'Ya estás inscripto en este proyecto' });
    }
    console.error('POST /enrollments error:', err);
    res.status(500).json({ error: 'Error al inscribirse' });
  }
});

// ── GET /api/enrollments/my ───────────────────────────────────────────────
router.get('/my', requireAuth, async (req, res) => {
  try {
    const enrollments = await db.all(
      `SELECT e.id, e.user_id, e.project_id, e.status, e.mensaje AS message, e.telefono AS phone,
              e.horas_realizadas AS hours_logged, e.created_at, e.updated_at,
              p.titulo AS title, p.foto_perfil AS image, p.tipo AS type,
              p.ubicacion AS location, p.status AS project_status,
              p.fecha_inicio AS start_date, p.fecha_fin AS end_date, p.hora_inicio AS start_time, p.hora_fin AS end_time,
              n.nombre AS ngo_name, n.foto_perfil AS ngo_logo, ${verifiedSql('n.id')} AS ngo_verified,
              COALESCE(c.nombre, '') AS category,
              ${INTERVIEW_COLS}
       FROM enrollments e
       JOIN projects p ON p.id = e.project_id
       JOIN ngos n ON n.id = p.ngo_id
       LEFT JOIN project_categorias pc ON pc.project_id = p.id
       LEFT JOIN categorias c ON c.id = pc.categoria_id
       ${INTERVIEW_JOIN}
       WHERE e.user_id = $1
       ORDER BY e.created_at DESC`,
      [req.user.id]
    );
    res.json({ enrollments: enrollments.map((e) => ({ ...withInterview(e), ngo_verified: Boolean(e.ngo_verified) })) });
  } catch (err) {
    console.error('GET /enrollments/my error:', err);
    res.status(500).json({ error: 'Error al obtener inscripciones' });
  }
});

// ── GET /api/enrollments/project/:projectId ───────────────────────────────
// La ONG dueña o un coordinador activo de su equipo (§295).
router.get('/project/:projectId', requireAuth, requireRole('ngo', 'volunteer'), async (req, res) => {
  try {
    const pa = await projectAccess(req.user.id, req.params.projectId);
    if (!pa || !canManageEnrollments(pa.access)) return res.status(403).json({ error: 'Sin permiso sobre este proyecto' });

    const { status } = req.query;
    let sql = `
      SELECT e.id, e.user_id, e.project_id, e.status, e.mensaje AS message, e.telefono AS phone,
             e.horas_realizadas AS hours_logged, e.created_at, e.updated_at,
             u.name AS volunteer_name, u.email AS volunteer_email,
             u.avatar AS volunteer_avatar, u.bio AS volunteer_bio,
             v.cv_url, ${INTERVIEW_COLS}, ${ENROLLMENT_ROLE_COLS}
      FROM enrollments e
      JOIN users u ON u.id = e.user_id
      LEFT JOIN voluntarios v ON v.user_id = e.user_id
      ${INTERVIEW_JOIN}
      ${ENROLLMENT_ROLE_JOIN}
      WHERE e.project_id = $1
    `;
    const params = [req.params.projectId];
    if (status) { sql += ' AND e.status = $2'; params.push(status); }
    sql += ' ORDER BY e.created_at DESC';

    res.json({ enrollments: (await db.all(sql, params)).map((e) => fmtManaged(e, req.user.id)) });
  } catch (err) {
    res.status(500).json({ error: 'Error al obtener inscripciones' });
  }
});

// ── GET /api/enrollments/pending-count ────────────────────────────────────
// §336: el contador de "Postulaciones" de la barra lateral de la ONG. Solo el número de las `pending` de sus
// voluntariados (las mismas que lista el Panel, `pendingEnrollmentsOf` en ngos.js), sin traer cada una. Las de un
// voluntariado cancelado no cuentan: no hay nada que responder.
// Es de la ONG de quien pregunta: no recibe ids, así que no hay nada ajeno que pedir.
router.get('/pending-count', requireAuth, requireRole('ngo'), async (req, res) => {
  try {
    const row = await db.get(
      `SELECT COUNT(*) AS n
       FROM enrollments e
       JOIN projects p ON p.id = e.project_id
       JOIN ngos n ON n.id = p.ngo_id
       WHERE n.user_id = $1 AND e.status = 'pending' AND p.status <> 'cancelled'`,
      [req.user.id]
    );
    res.json({ pending: Number(row?.n) || 0 });   // COUNT llega como string en Postgres
  } catch (err) {
    console.error('GET /enrollments/pending-count error:', err);
    res.status(500).json({ error: 'Error al contar las postulaciones' });
  }
});

// ── GET /api/enrollments/ngo[?ngo_id=] ────────────────────────────────────
// §319: la pantalla de postulaciones. Todas las de los voluntariados de la ONG, de la más nueva a la más vieja, con
// la misma forma que /project/:projectId más `project_title`, y la lista de voluntariados con sus cupos (para filtrar).
// La dueña no manda ngo_id (es la suya); un coordinador activo manda el de su ONG. Tope de filas: `truncated`.
router.get('/ngo', requireAuth, requireRole('ngo', 'volunteer'), async (req, res) => {
  try {
    let ngoId = typeof req.query.ngo_id === 'string' && req.query.ngo_id ? req.query.ngo_id : null;
    if (!ngoId) {
      const own = req.user.role === 'ngo' ? await db.get('SELECT id FROM ngos WHERE user_id=$1', [req.user.id]) : null;
      if (!own) return res.status(400).json({ error: 'Falta la ONG (ngo_id)' });
      ngoId = own.id;
    }
    if (!canManageEnrollments(await ngoAccess(req.user.id, ngoId))) {
      return res.status(403).json({ error: 'Sin permiso sobre las postulaciones de esta ONG' });
    }
    const ngo = await db.get('SELECT id, nombre FROM ngos WHERE id=$1', [ngoId]);
    const limit = router.manageLimit;
    const rows = await db.all(
      `SELECT e.id, e.user_id, e.project_id, e.status, e.mensaje AS message, e.telefono AS phone,
              e.horas_realizadas AS hours_logged, e.created_at, e.updated_at,
              u.name AS volunteer_name, u.email AS volunteer_email,
              u.avatar AS volunteer_avatar, u.bio AS volunteer_bio,
              v.cv_url, p.titulo AS project_title, ${INTERVIEW_COLS}, ${ENROLLMENT_ROLE_COLS}
       FROM enrollments e
       JOIN projects p ON p.id = e.project_id
       JOIN users u ON u.id = e.user_id
       LEFT JOIN voluntarios v ON v.user_id = e.user_id
       ${INTERVIEW_JOIN}
       ${ENROLLMENT_ROLE_JOIN}
       WHERE p.ngo_id = $1
       ORDER BY e.created_at DESC, e.id DESC
       LIMIT $2`,
      [ngoId, limit + 1]);
    const projects = await db.all(
      `SELECT ${MANAGED_PROJECT_COLS} FROM projects WHERE ngo_id=$1 ORDER BY created_at DESC, id DESC`, [ngoId]);
    res.json({
      ngo: { id: ngo.id, name: ngo.nombre },
      // Cada voluntariado con sus cupos, sus roles (lugares y aprobados) y el interruptor (§360).
      projects: await managedProjects(db, projects),
      enrollments: rows.slice(0, limit).map((e) => fmtManaged(e, req.user.id)),
      truncated: rows.length > limit,
    });
  } catch (err) {
    console.error('GET /enrollments/ngo error:', err);
    res.status(500).json({ error: 'Error al obtener las postulaciones' });
  }
});
router.manageLimit = 2000;   // tope de filas de GET /ngo (una propiedad para poder bajarlo en los tests)

// ── POST /api/enrollments/bulk { ids, status } ────────────────────────────
// §319: aprobar o rechazar varias, en el orden pedido. Cada una es la misma decisión que PATCH /:id (applyDecision:
// compare-and-swap y cupo atómico, regla 20): al llenarse un voluntariado, las que siguen quedan pendientes ('full').
// Las ajenas, la propia y las inexistentes → 'not_found' (si no queda ninguna gestionable, 404). Avisos después de cada COMMIT; los
// mails, espaciados y sin esperar la respuesta (son muchos de una vez).
const BULK_MAX = 500;
router.post('/bulk', requireAuth, requireRole('ngo', 'volunteer'), async (req, res) => {
  try {
    const { ids, status } = req.body || {};
    if (!['approved', 'rejected'].includes(status)) return res.status(400).json({ error: 'Status debe ser: approved o rejected' });
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > BULK_MAX || ids.some((id) => typeof id !== 'string' || !id)) {
      return res.status(400).json({ error: `Elegí de 1 a ${BULK_MAX} postulaciones` });
    }
    const unique = [...new Set(ids)];
    const rows = await db.all(
      `SELECT e.*, p.titulo, p.ngo_id, u.email AS volunteer_email, u.name AS volunteer_name, n.nombre AS ngo_name
       FROM enrollments e
       JOIN projects p ON p.id = e.project_id
       JOIN ngos n ON n.id = p.ngo_id
       JOIN users u ON u.id = e.user_id
       WHERE e.id IN (${unique.map((_, i) => `$${i + 1}`).join(',')})`, unique);
    const byId = new Map(rows.map((r) => [r.id, r]));
    const allowed = new Map();   // ngo_id → ¿puede gestionar? (una consulta por ONG)
    for (const r of rows) {
      if (!allowed.has(r.ngo_id)) allowed.set(r.ngo_id, canManageEnrollments(await ngoAccess(req.user.id, r.ngo_id)));
    }
    // La propia tampoco: igual que en managedNgoOfEnrollment.
    const managed = (id) => byId.has(id) && byId.get(id).user_id !== req.user.id && allowed.get(byId.get(id).ngo_id);
    if (!unique.some(managed)) return res.status(404).json({ error: 'Postulaciones no encontradas o sin permiso' });

    const results = [];
    const changed = [];
    for (const id of unique) {
      if (!managed(id)) { results.push({ id, outcome: 'not_found' }); continue; }
      const e = byId.get(id);
      let outcome = e.status === status ? 'unchanged' : await applyDecision(e, status);
      if (outcome instanceof RoleFullError) outcome = 'full';   // §360: sin lugar en su rol, sigue pendiente
      if (outcome === 'stale') {
        const current = await db.get('SELECT status FROM enrollments WHERE id=$1', [id]);
        if (current?.status === status) outcome = 'unchanged';
      }
      if (outcome === 'applied') { changed.push(e); await notifyDecision(e, status); }
      results.push({ id, outcome });
    }
    const summary = { applied: 0, unchanged: 0, full: 0, cancelled: 0, stale: 0, not_found: 0 };
    for (const r of results) summary[r.outcome] += 1;
    res.json({ results, summary });

    void sendSpaced(changed.map((e) => decisionEmail(e, status)));   // después de responder; nunca rechaza (§323)
  } catch (err) {
    console.error('POST /enrollments/bulk error:', err);
    res.status(500).json({ error: 'Error al actualizar las postulaciones' });
  }
});
router.bulkEmailGapMs = 500;   // entre mail y mail de un lote, para no pegarle de golpe al proveedor (no verificado su tope)

/** Manda los mails de a uno, separados por bulkEmailGapMs. `send` se puede reemplazar en los tests. Nunca rechaza
 *  (§323): la ruta no la espera, y un rechazo sin manejar tira abajo el proceso en Node 22. Un mail que falla, aunque
 *  sea con un error sincrónico, no corta a los demás. */
async function sendSpaced(messages, send = sendEmail) {
  for (const [i, m] of messages.entries()) {
    if (i > 0) await new Promise((r) => { const t = setTimeout(r, router.bulkEmailGapMs); t.unref?.(); });
    try { await send(m); } catch { /* el mail es un aviso: si falla, siguen los demás */ }
  }
}

// ── La decisión sobre una postulación (PATCH /:id y POST /bulk) ───────────
/** La postulación para la vista de la ONG. has_cv (§168): true solo si la ONG puede abrir el CV con
 *  GET /api/voluntarios/:userId/cv (pendiente o aprobada, §165); cv_url es el public_id de un PDF privado y no sale. El
 *  teléfono (§291), con el mismo criterio: rechazada o cancelada, null. `is_mine`: es de quien mira (coordina y además
 *  se postuló), y la resuelve otra persona de la ONG. */
function fmtManaged(row, viewerId) {
  const { cv_url, ...e } = withInterview(row);
  const open = e.status === 'pending' || e.status === 'approved';
  return { ...e, phone: open ? e.phone : null, has_cv: Boolean(cv_url) && open, is_mine: e.user_id === viewerId };
}

/**
 * Estado + cupo en UNA transacción (antes eran queries sueltas: una falla a mitad dejaba el contador desincronizado).
 * El UPDATE es un compare-and-swap: solo aplica si el estado sigue siendo `enrollment.status` (el que se leyó). Sin
 * esto, dos requests concurrentes (doble click, reintento) leen el mismo estado y suman/restan el cupo dos veces — bug
 * propio de Postgres (pool de conexiones). Notificaciones y emails van DESPUÉS del COMMIT: son "best effort" y una query
 * fallida dentro de una transacción de Postgres la aborta entera.
 * @returns {'applied' | 'full' | 'cancelled' | 'stale' | RoleFullError} 'cancelled': el voluntariado está cancelado y no se
 *   acepta gente; el error, cuando el rol de la postulación está completo (§360).
 */
async function applyDecision(enrollment, status) {
  const oldStatus = enrollment.status;
  return db.transaction(async (tx) => {
    const swap = await tx.run(
      'UPDATE enrollments SET status=$1, updated_at=CURRENT_TIMESTAMP WHERE id=$2 AND status=$3',
      [status, enrollment.id, oldStatus]
    );
    if (swap.changes === 0) return 'stale';

    if (status === 'approved' && oldStatus !== 'approved') {
      // Cupo condicional y atómico: solo suma si todavía queda lugar (invariante cupos_ocupados <= cupos, regla 20).
      // `cupos_ocupados` cuenta solo aprobadas, así que pueden acumularse pendientes por encima del tope. Sin
      // leer-y-después-escribir: en Postgres, dos aprobaciones simultáneas con un solo cupo libre se serializan sobre
      // la fila del proyecto y la segunda ve 0 filas afectadas. El mismo UPDATE decide si está cancelado: aceptar y
      // cancelar a la vez también se serializan, y la cancelación les avisa a las que ya se aceptaron.
      const slot = await tx.run(
        `UPDATE projects SET cupos_ocupados = cupos_ocupados + 1
         WHERE id=$1 AND cupos_ocupados < cupos AND status <> 'cancelled'`,
        [enrollment.project_id]
      );
      if (slot.changes === 0) {   // → ROLLBACK: la inscripción sigue como estaba
        throw await isProjectCancelled(tx, enrollment.project_id) ? new ProjectCancelledError() : new NoCapacityError();
      }
      // §360: y el rol, si tiene, también tiene que tener lugar. El UPDATE de arriba tomó la fila del proyecto: otra
      // aprobación del mismo rol espera y su conteo ve esta (lib/roleSlots.js).
      const fullRole = await roleOverflow(tx, enrollment.id);
      if (fullRole) throw new RoleFullError(fullRole);
    } else if (status === 'rejected' && oldStatus === 'approved') {
      await tx.run(RELEASE_SLOT_SQL, [enrollment.project_id]);
    }
    // Decidida la postulación, una entrevista que seguía programada ya no va (§261); la realizada queda.
    await tx.run(
      `UPDATE reuniones SET estado='cancelada', updated_at=CURRENT_TIMESTAMP WHERE enrollment_id=$1 AND estado='programada'`,
      [enrollment.id]
    );
    return 'applied';
  }).catch((err) => {
    if (err instanceof NoCapacityError) return 'full';
    if (err instanceof ProjectCancelledError) return 'cancelled';
    if (err instanceof RoleFullError) return err;   // PATCH muestra el nombre del rol; el lote lo cuenta como 'full'
    throw err;
  });
}

/** El aviso al voluntario (después del COMMIT; si falla, no frena). */
function notifyDecision(enrollment, status) {
  const approved = status === 'approved';
  return notify(enrollment.user_id,
    approved ? 'enrollment_approved' : 'enrollment_rejected',
    approved ? `¡Inscripción aprobada en "${enrollment.titulo}"!` : `Inscripción no seleccionada en "${enrollment.titulo}"`,
    approved ? 'Ya podés ver los detalles en "Mis voluntariados".' : 'Gracias por tu interés. Seguí explorando otros proyectos.',
    { project_id: enrollment.project_id }).catch(() => {});
}

/** El mail al voluntario: { to, subject, html }. */
function decisionEmail(enrollment, status) {
  const templateFn = status === 'approved' ? enrollmentApprovedEmail : enrollmentRejectedEmail;
  const { subject, html } = templateFn({
    volunteerName: enrollment.volunteer_name, projectTitle: enrollment.titulo,
    ngoName: enrollment.ngo_name, appUrl: APP_URL,
  });
  return { to: enrollment.volunteer_email, subject, html };
}

// ── PATCH /api/enrollments/:id ────────────────────────────────────────────
router.patch('/:id', requireAuth, requireRole('ngo', 'volunteer'), async (req, res) => {
  try {
    const { status } = req.body;
    if (!['approved', 'rejected'].includes(status))
      return res.status(400).json({ error: 'Status debe ser: approved o rejected' });

    // §295: el dueño o un coordinador activo de la ONG de esta postulación (lib/ngoAccess).
    const ngo = { id: await managedNgoOfEnrollment(req.user.id, req.params.id) };
    const enrollment = await db.get(
      `SELECT e.*, p.titulo, p.ngo_id, u.email AS volunteer_email, u.name AS volunteer_name,
              n.nombre AS ngo_name
       FROM enrollments e
       JOIN projects p ON p.id = e.project_id
       JOIN ngos n ON n.id = p.ngo_id
       JOIN users u ON u.id = e.user_id
       WHERE e.id = $1 AND p.ngo_id = $2`,
      [req.params.id, ngo?.id]
    );
    if (!enrollment) return res.status(404).json({ error: 'Inscripción no encontrada o sin permiso' });

    const oldStatus = enrollment.status;
    const doneMessage = `Inscripción ${status === 'approved' ? 'aprobada' : 'rechazada'}`;

    // Idempotente: pedir el estado que ya tiene no cambia nada — ni el cupo, ni
    // notificación/email duplicados (antes cada re-aprobación mandaba otro email).
    if (oldStatus === status) return res.json({ message: doneMessage });

    const outcome = await applyDecision(enrollment, status);

    if (outcome === 'full') {
      return res.status(409).json({ error: 'El proyecto no tiene cupos disponibles' });
    }
    if (outcome === 'cancelled') return res.status(409).json({ error: cancelledMessage('aceptar gente') });
    if (outcome instanceof RoleFullError) return res.status(409).json({ error: outcome.message });   // §360

    if (outcome === 'stale') {
      // Otro request cambió el estado entre mi lectura y mi UPDATE.
      const current = await db.get('SELECT status FROM enrollments WHERE id=$1', [req.params.id]);
      if (current?.status === status) return res.json({ message: doneMessage }); // ya lo aplicó otro: nada que hacer
      return res.status(409).json({ error: 'La inscripción cambió mientras la revisabas. Actualizá la pantalla e intentá de nuevo.' });
    }

    await notifyDecision(enrollment, status);
    sendEmail(decisionEmail(enrollment, status)).catch(() => {});

    res.json({ message: doneMessage });
  } catch (err) {
    console.error('PATCH /enrollments/:id error:', err);
    res.status(500).json({ error: 'Error al actualizar inscripción' });
  }
});

// ── PATCH /api/enrollments/:id/role { role_id } ───────────────────────────
// §360: la ONG asigna, cambia o saca (role_id null = "Donde haga falta") el rol de una postulación pendiente o aprobada.
// Mismo acceso que decidirla: la dueña o la coordinación (managedNgoOfEnrollment). A una aprobada no se la puede pasar a un
// rol completo: el cambio es un compare-and-swap sobre el estado leído y, si está aprobada, después se toma la fila del
// proyecto y se cuenta (el mismo orden que una aprobación: primero la postulación, después el proyecto).
router.patch('/:id/role', requireAuth, requireRole('ngo', 'volunteer'), async (req, res) => {
  try {
    const ngoId = await managedNgoOfEnrollment(req.user.id, req.params.id);
    const enrollment = ngoId && await db.get(
      `SELECT e.id, e.project_id, e.status FROM enrollments e JOIN projects p ON p.id = e.project_id
       WHERE e.id = $1 AND p.ngo_id = $2`, [req.params.id, ngoId]);
    if (!enrollment) return res.status(404).json({ error: 'Inscripción no encontrada o sin permiso' });

    const roleId = req.body?.role_id;
    if (roleId === undefined) return res.status(400).json({ error: 'Falta el rol (role_id; null es "Donde haga falta")' });
    let role = null;
    if (roleId !== null) {
      role = typeof roleId === 'string' ? (await roleSlots(db, enrollment.project_id)).find((r) => r.id === roleId) : null;
      if (!role) return res.status(400).json({ error: ROLE_NOT_IN_PROJECT });
    }
    if (enrollment.status !== 'pending' && enrollment.status !== 'approved')
      return res.status(409).json({ error: 'Solo se puede cambiar el rol de una postulación pendiente o aprobada' });
    if (await isProjectCancelled(db, enrollment.project_id))
      return res.status(409).json({ error: cancelledMessage('cambiar el rol') });

    const outcome = await db.transaction(async (tx) => {
      const swap = await tx.run('UPDATE enrollments SET rol_id=$1, updated_at=CURRENT_TIMESTAMP WHERE id=$2 AND status=$3',
        [role?.id ?? null, enrollment.id, enrollment.status]);
      if (swap.changes === 0) return 'stale';
      if (enrollment.status === 'approved' && role) {
        await lockProject(tx, enrollment.project_id);
        const fullRole = await roleOverflow(tx, enrollment.id);
        if (fullRole) throw new RoleFullError(fullRole);   // → ROLLBACK: sigue con el rol que tenía
      }
      return 'applied';
    }).catch((err) => {
      if (err instanceof RoleFullError) return err;
      throw err;
    });
    if (outcome instanceof RoleFullError) return res.status(409).json({ error: outcome.message });
    if (outcome === 'stale')
      return res.status(409).json({ error: 'La postulación cambió mientras la editabas. Actualizá la pantalla e intentá de nuevo.' });
    res.json({ enrollment: { id: enrollment.id, role_id: role?.id ?? null, role_name: role?.name ?? null } });
  } catch (err) {
    console.error('PATCH /enrollments/:id/role error:', err);
    res.status(500).json({ error: 'Error al cambiar el rol' });
  }
});

// ── DELETE /api/enrollments/:id ───────────────────────────────────────────
/** El aviso a la ONG cuando alguien se baja. A una rechazada no la espera nadie: no avisa. */
const WITHDRAW_NOTICE = {
  approved: (name, title) => [`${name} se dio de baja`, `Ya no va a "${title}". Quedó un lugar libre.`],
  pending: (name, title) => [`${name} canceló su postulación`, `Se había postulado a "${title}".`],
};
async function notifyWithdrawal(user, { status, project_id }) {
  const ngo = WITHDRAW_NOTICE[status] && await projectOwner(project_id);
  if (!ngo) return;
  const [title, body] = WITHDRAW_NOTICE[status](user.name, ngo.project_title);
  await notify(ngo.id, 'enrollment_cancelled', title, body, { project_id, user_id: user.id });
}

/** Borra la postulación y, si estaba aceptada, libera su cupo, en UNA transacción. Devuelve 'deleted' o el motivo
 *  (una clave de WITHDRAW_ERROR). El DELETE exige el estado que se leyó: si cambió (la ONG la aprobó justo ahora) el cupo
 *  quedaría mal, y si ya no existe (doble click) no se resta de nuevo. */
const withdraw = ({ id, user_id, status, project_id }) => db.transaction(async (tx) => {
  const del = await tx.run('DELETE FROM enrollments WHERE id=$1 AND user_id=$2 AND status=$3', [id, user_id, status]);
  if (del.changes === 0) {
    const still = await tx.get('SELECT 1 AS x FROM enrollments WHERE id=$1 AND user_id=$2', [id, user_id]);
    return still ? 'stale' : 'gone';
  }
  if (status !== 'approved') return 'deleted';
  // En uno finalizado su participación ya cuenta (horas, certificado): lo decide el mismo UPDATE que libera el cupo.
  const freed = await tx.run(`${RELEASE_SLOT_SQL} AND status <> 'completed'`, [project_id]);
  if (freed.changes === 0) throw new ProjectFinishedError();
  return 'deleted';
}).catch((err) => {
  if (err instanceof ProjectFinishedError) return 'finished';
  throw err;
});
const WITHDRAW_ERROR = {
  gone: [404, 'Inscripción no encontrada'],
  stale: [409, 'La inscripción cambió mientras la cancelabas. Actualizá la pantalla e intentá de nuevo.'],
  finished: [409, 'Este voluntariado ya terminó y tu participación quedó registrada: no te podés dar de baja.'],
};

router.delete('/:id', requireAuth, async (req, res) => {
  try {
    const enrollment = await db.get('SELECT * FROM enrollments WHERE id=$1 AND user_id=$2', [req.params.id, req.user.id]);
    const outcome = enrollment ? await withdraw(enrollment) : 'gone';
    if (outcome !== 'deleted') {
      const [status, error] = WITHDRAW_ERROR[outcome];
      return res.status(status).json({ error });
    }

    await notifyWithdrawal(req.user, enrollment).catch((err) => console.error('Aviso de baja error:', err));
    res.json({ message: 'Inscripción cancelada' });
  } catch (err) {
    console.error('DELETE /enrollments/:id error:', err);
    res.status(500).json({ error: 'Error al cancelar' });
  }
});

// ── Entrevistas (§261, docs/archivo/PLAN_ENTREVISTAS.md) ──────────────────────────
// Una entrevista es una fila de `reuniones` atada a la postulación. La fecha y la hora son las de Argentina
// (UTC-3 todo el año, sin horario de verano): "futura" se compara contra ese instante.
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Valida fecha, hora, link, lugar y nota del body. Devuelve { error } o { value } (textos vacíos → null). */
function parseInterview({ date, time, link, place, note }) {
  if (!isIsoDate(date)) return { error: 'Elegí la fecha de la entrevista' };
  if (typeof time !== 'string' || !TIME_RE.test(time)) return { error: 'Elegí la hora de la entrevista' };
  if (Date.parse(`${date}T${time}:00-03:00`) <= Date.now()) return { error: 'La entrevista tiene que ser en el futuro' };
  const error = firstError(
    checkText(link, { label: 'El link', max: 500 }),
    checkText(place, { label: 'El lugar', max: 200 }),
    checkText(note, { label: 'La nota', max: 500 }),
  );
  if (error) return { error };
  const clean = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const value = { date, time, link: clean(link), place: clean(place), note: clean(note) };
  if (!value.link && !value.place) return { error: 'Indicá un link o un lugar para la entrevista' };
  if (value.link && !value.link.startsWith('https://')) return { error: 'El link tiene que empezar con https://' };
  return { value };
}

/** Por qué no se guardó algo sobre una postulación que recién estaba: `reason` o, si ya no está, que la persona se bajó. */
const unlessGone = async (id, reason) => ((await db.get('SELECT 1 AS x FROM enrollments WHERE id=$1', [id]))
  ? reason : 'Esta postulación ya no está: puede que la persona la haya cancelado. Actualizá la pantalla.');

/** Por qué no se puede agendar una entrevista en esa postulación. */
async function whyNoInterview({ id, project_id }) {
  if (await isProjectCancelled(db, project_id)) return cancelledMessage('programar una entrevista');
  return unlessGone(id, 'Solo se puede agendar una entrevista con la postulación pendiente');
}

// ── POST /api/enrollments/:id/entrevista ──────────────────────────────────
router.post('/:id/entrevista', requireAuth, requireRole('ngo', 'volunteer'), async (req, res) => {
  try {
    const { error, value } = parseInterview(req.body || {});
    if (error) return res.status(400).json({ error });

    // §295: el dueño o un coordinador activo de la ONG de esta postulación (lib/ngoAccess).
    const ngo = { id: await managedNgoOfEnrollment(req.user.id, req.params.id) };
    const enrollment = await db.get(
      `SELECT e.id, e.user_id, e.project_id, e.status, p.titulo, n.nombre AS ngo_name,
              u.email AS volunteer_email, u.name AS volunteer_name
       FROM enrollments e
       JOIN projects p ON p.id = e.project_id
       JOIN ngos n ON n.id = p.ngo_id
       JOIN users u ON u.id = e.user_id
       WHERE e.id = $1 AND p.ngo_id = $2`,
      [req.params.id, ngo?.id]
    );
    if (!enrollment) return res.status(404).json({ error: 'Inscripción no encontrada o sin permiso' });

    // Inserta solo si la postulación SIGUE pendiente (si la aprobaron entre la lectura y acá, no entra nada) y el
    // voluntariado no se canceló. FOR KEY SHARE espera a lo que esté en curso: una edición, como al postularse, o la
    // persona que se baja o borra su cuenta (por eso la cuenta va primero, el orden en que las toma ese borrado). El
    // índice único parcial deja una sola programada aunque lleguen dos pedidos a la vez.
    // RETURNING y no releerla: si la persona se baja en ese instante, la entrevista ya no está.
    const [created] = await db.all(
      `INSERT INTO reuniones (id, enrollment_id, user_id, project_id, fecha, horario, link, lugar, nota)
       SELECT $1, e.id, e.user_id, e.project_id, $2, $3, $4, $5, $6
       FROM enrollments e JOIN projects p ON p.id = e.project_id JOIN users u ON u.id = e.user_id
       WHERE e.id = $7 AND e.status = 'pending' AND p.status <> 'cancelled'
       FOR KEY SHARE OF u, e, p
       RETURNING *`,
      [crypto.randomUUID(), value.date, value.time, value.link, value.place, value.note, enrollment.id]
    );
    if (!created) return res.status(409).json({ error: await whyNoInterview(enrollment) });
    const interview = fmtInterview(created);

    const [y, m, d] = value.date.split('-');
    await notify(enrollment.user_id, 'interview_scheduled', `Entrevista para "${enrollment.titulo}"`,
      `${enrollment.ngo_name} te propone una entrevista el ${d}/${m}/${y} a las ${value.time}.`,
      { project_id: enrollment.project_id, enrollment_id: enrollment.id }).catch(() => {});
    const { subject, html } = interviewScheduledEmail({
      volunteerName: enrollment.volunteer_name, projectTitle: enrollment.titulo, ngoName: enrollment.ngo_name,
      ...value, appUrl: APP_URL,
    });
    sendEmail({ to: enrollment.volunteer_email, subject, html }).catch(() => {});

    res.status(201).json({ interview });
  } catch (err) {
    if (isUniqueViolation(err))
      return res.status(409).json({ error: 'Ya hay una entrevista programada para esta postulación' });
    console.error('POST /enrollments/:id/entrevista error:', err);
    res.status(500).json({ error: 'Error al agendar la entrevista' });
  }
});

/** Cierra (`status`) o reprograma (`value`) una entrevista, solo si sigue programada: si otro pedido la cambió en el medio, no se
 *  pisa. Devuelve cómo quedó, o undefined. RETURNING y no releerla: si la persona se baja en ese instante, ya no está. */
async function updateInterview(id, status, value) {
  const [saved] = status === undefined
    ? await db.all(
      `UPDATE reuniones SET fecha=$1, horario=$2, link=$3, lugar=$4, nota=$5, updated_at=CURRENT_TIMESTAMP
       WHERE id=$6 AND estado='programada' RETURNING *`,
      [value.date, value.time, value.link, value.place, value.note, id])
    : await db.all(
      `UPDATE reuniones SET estado=$1, updated_at=CURRENT_TIMESTAMP WHERE id=$2 AND estado='programada' RETURNING *`,
      [status === 'done' ? 'realizada' : 'cancelada', id]);
  return saved;
}

// ── PATCH /api/enrollments/:id/entrevista ─────────────────────────────────
// Sobre la entrevista PROGRAMADA de la postulación: { status: 'cancelled' } la cancela, { status: 'done' } la marca
// realizada (si ya pasó), y sin status la reprograma con los mismos datos y validaciones que el alta.
router.patch('/:id/entrevista', requireAuth, requireRole('ngo', 'volunteer'), async (req, res) => {
  try {
    const body = req.body || {};
    const { status } = body;
    if (status !== undefined && !['cancelled', 'done'].includes(status))
      return res.status(400).json({ error: 'status tiene que ser cancelled o done' });
    let value;
    if (status === undefined) {
      const parsed = parseInterview(body);
      if (parsed.error) return res.status(400).json({ error: parsed.error });
      value = parsed.value;
    }

    // §295: el dueño o un coordinador activo de la ONG de esta postulación (lib/ngoAccess).
    const ngo = { id: await managedNgoOfEnrollment(req.user.id, req.params.id) };
    const current = await db.get(
      `SELECT r.*, p.titulo, p.status AS project_status, n.nombre AS ngo_name
       FROM enrollments e
       JOIN projects p ON p.id = e.project_id
       JOIN ngos n ON n.id = p.ngo_id
       LEFT JOIN reuniones r ON r.enrollment_id = e.id AND r.estado = 'programada'
       WHERE e.id = $1 AND p.ngo_id = $2`,
      [req.params.id, ngo?.id]
    );
    // Cancelar el voluntariado canceló sus entrevistas: al querer cambiar una se dice eso, y no que no hay ninguna.
    if (status === undefined && current?.project_status === 'cancelled')
      return res.status(409).json({ error: cancelledMessage('cambiar la entrevista') });
    if (!current?.id) return res.status(404).json({ error: 'No hay una entrevista programada para esta postulación' });
    if (status === 'done' && Date.parse(`${current.fecha}T${current.horario}:00-03:00`) > Date.now())
      return res.status(409).json({ error: 'La entrevista todavía no pasó' });

    const saved = await updateInterview(current.id, status, value);
    if (!saved)
      return res.status(409).json({ error: await unlessGone(req.params.id, 'La entrevista cambió mientras la editabas. Actualizá la pantalla.') });
    const interview = fmtInterview(saved);

    if (status !== 'done') {
      const [y, m, d] = interview.date.split('-');
      const [type, text] = status === 'cancelled'
        ? ['interview_cancelled', `${current.ngo_name} canceló la entrevista por "${current.titulo}".`]
        : ['interview_rescheduled', `${current.ngo_name} cambió la entrevista: ${d}/${m}/${y} a las ${interview.time}.`];
      await notify(current.user_id, type, `Entrevista para "${current.titulo}"`, text,
        { project_id: current.project_id, enrollment_id: req.params.id }).catch(() => {});
    }
    res.json({ interview });
  } catch (err) {
    console.error('PATCH /enrollments/:id/entrevista error:', err);
    res.status(500).json({ error: 'Error al actualizar la entrevista' });
  }
});

/** El aviso al voluntario de las horas que tiene en total: la ONG también puede corregirlas. Sin mail. */
function notifyHours(enrollment, hours) {
  const count = hours.toLocaleString('es-AR', { maximumFractionDigits: 2 });
  return notify(enrollment.user_id, 'hours_logged',
    `Tenés ${count} ${hours === 1 ? 'hora verificada' : 'horas verificadas'} en "${enrollment.titulo}"`,
    `${enrollment.ngo_name} cargó tus horas. Las ves en "Mis voluntariados".`,
    { project_id: enrollment.project_id, ngo_id: enrollment.ngo_id }).catch(() => {});
}

// ── PATCH /api/enrollments/:id/horas ─────────────────────────────────────
// Carga/edita las horas cumplidas por un voluntario. Lo hace la ONG dueña
// del proyecto (no el propio voluntario) — son horas *verificadas*, no un
// auto-reporte; si el voluntario pudiera cargarlas él mismo no habría forma
// de confiar en el dato para las estadísticas del proyecto.
router.patch('/:id/horas', requireAuth, requireRole('ngo', 'volunteer'), async (req, res) => {
  try {
    const { horas } = req.body;
    // Número finito entre 0 y MAX_HORAS (también como string numérico, p. ej. "7.5"). Antes era parseFloat +
    // isNaN: "1e400" (o 1e400 en el JSON) pasaba como Infinity y rompía los totales, y "12abc" se guardaba
    // como 12 en silencio (REVISION B14).
    const h = typeof horas === 'number' ? horas
      : typeof horas === 'string' && horas.trim() !== '' ? Number(horas) : Number.NaN;
    if (!Number.isFinite(h) || h < 0 || h > MAX_HORAS)
      return res.status(400).json({ error: `Las horas tienen que ser un número entre 0 y ${MAX_HORAS}` });
    if (!fitsReal(h)) return res.status(400).json({ error: 'Las horas tienen demasiados decimales' });

    // §295: el dueño o un coordinador activo de la ONG de esta postulación (lib/ngoAccess).
    const ngo = { id: await managedNgoOfEnrollment(req.user.id, req.params.id) };
    const enrollment = await db.get(
      `SELECT e.*, p.titulo, p.ngo_id, n.nombre AS ngo_name FROM enrollments e
       JOIN projects p ON p.id = e.project_id
       JOIN ngos n ON n.id = p.ngo_id
       WHERE e.id=$1 AND p.ngo_id=$2 AND e.status='approved'`,
      [req.params.id, ngo?.id]
    );
    if (!enrollment) return res.status(404).json({ error: 'Inscripción aprobada no encontrada o sin permiso' });

    // El mismo UPDATE dice si el número cambió: guardar lo que ya estaba, también desde dos pestañas a la vez, no avisa.
    const saved = await db.run(
      `UPDATE enrollments SET horas_realizadas=$1, updated_at=CURRENT_TIMESTAMP
       WHERE id=$2 AND horas_realizadas IS DISTINCT FROM $1`,
      [h, req.params.id]
    );
    if (saved.changes > 0 && h > 0) await notifyHours(enrollment, h);
    res.json({ message: 'Horas registradas', horas: h });
  } catch (err) {
    console.error('PATCH /enrollments/:id/horas error:', err);
    res.status(500).json({ error: 'Error al registrar horas' });
  }
});

module.exports = router;
// La entrevista de cada postulación, para otras listas (el panel de la ONG, §279): la misma consulta, sin copiarla.
module.exports.INTERVIEW_COLS = INTERVIEW_COLS;
module.exports.INTERVIEW_JOIN = INTERVIEW_JOIN;
module.exports.withInterview = withInterview;
module.exports.sendSpaced = sendSpaced;
module.exports.enrollmentLimiter = ENROLLMENTS_PER_USER;   // un test que postula muchas veces a la misma persona lo limpia
