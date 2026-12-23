// src/lib/ngoValidation.js — validación de ONG (PROJECT_ANALYSIS.md §317; DESIGN.md "Validación de ONGs").
//
// Decisiones del usuario (10/11):
//   - Admins: los mails de ADMIN_EMAILS (separados por coma; sin importar mayúsculas ni espacios). No hay un rol
//     'admin' en users.role.
//   - "Validada" es solo la insignia: no habilita ni bloquea nada. Se calcula (verifiedSql), no se guarda en ngos.
// Base en español, API en inglés: los mapas de acá son el puente.

const db = require('../db');

const STATUS_EN = { en_revision: 'pending', aprobada: 'approved', rechazada: 'rejected' };
const LEGAL_TYPES = { civil_association: 'asociacion_civil', foundation: 'fundacion', cooperative: 'cooperativa', mutual: 'mutual', other: 'otra' };
const LEGAL_TYPES_EN = Object.fromEntries(Object.entries(LEGAL_TYPES).map(([en, es]) => [es, en]));

/**
 * La insignia de la ONG cuyo id está en la columna `ngoIdCol` ('n.id', 'p.ngo_id'), como expresión SQL booleana. En una
 * consulta con GROUP BY, pasar una columna agrupada o que dependa de la clave agrupada (p.ngo_id con GROUP BY p.id), o
 * Postgres la rechaza.
 */
const verifiedSql = (ngoIdCol) =>
  `EXISTS (SELECT 1 FROM ngo_validaciones nv WHERE nv.ngo_id = ${ngoIdCol} AND nv.estado = 'aprobada')`;

/** Los mails de los admins, en minúsculas. Se lee en cada llamada: cambiar la variable no necesita reiniciar el código. */
function adminEmails() {
  return (process.env.ADMIN_EMAILS || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
}

/** ¿El mail actual del usuario (en la base, no el del token) está en ADMIN_EMAILS? */
async function hasAdminEmail(userId) {
  const admins = adminEmails();
  if (!userId || admins.length === 0) return false;
  const u = await db.get('SELECT email FROM users WHERE id=$1', [userId]);
  return Boolean(u && admins.includes(String(u.email).toLowerCase()));
}

/**
 * ¿La sesión (el payload del token, req.user) es de un admin? Mail en ADMIN_EMAILS y sesión iniciada con Google.
 * El registro con contraseña no verifica el mail: sin esto, quien registrara primero un mail de la lista sería admin
 * (y seguiría siéndolo con su contraseña aunque el dueño vincule Google después).
 */
async function isAdmin(session) {
  return session?.via === 'google' && hasAdminEmail(session.id);
}

/** Las cuentas de los admins, para avisarles: con el mail en ADMIN_EMAILS y verificado por Google alguna vez. */
const adminAccounts = () =>
  db.all('SELECT id FROM users WHERE LOWER(email) = ANY($1) AND google_sub IS NOT NULL', [adminEmails()]);

/** Middleware, después de requireAuth: 403 si no es admin (regla 15: la autorización vive en el backend). */
async function requireAdmin(req, res, next) {
  try {
    if (!(await isAdmin(req.user))) {
      const error = (await hasAdminEmail(req.user?.id)) ? 'Para administrar, entrá con Google' : 'Solo para administradores';
      return res.status(403).json({ error });
    }
    next();
  } catch (err) {
    console.error('requireAdmin error:', err.message);
    res.status(500).json({ error: 'Error interno' });
  }
}

/** Un admin siempre deja la fecha: 'rechazada' sin ella no es un rechazo, es una ONG que estaba validada y cambió un dato
 *  (dropBadgeIfChanged). */
const lostBadge = (v) => v.estado === 'rechazada' && !v.revisado_at;

/** La validación como la ve la API (sin los ids de los archivos). */
function fmtValidation(v) {
  if (!v) return { status: 'none' };
  return {
    status: lostBadge(v) ? 'outdated' : STATUS_EN[v.estado] ?? v.estado,
    cuit: v.cuit,
    legal_type: LEGAL_TYPES_EN[v.personeria] ?? v.personeria,
    reason: v.motivo ?? null,
    submitted_at: v.updated_at ?? v.created_at,
    reviewed_at: v.revisado_at ?? null,
  };
}

const BADGE_LOSS = 'Si cambiás el nombre o el CUIT, la ONG pierde la insignia hasta que volvamos a revisar la documentación.';

/** Qué deja de ser lo que se revisó si el perfil pasa a tener `next`, dicho para la ONG. Vaciar el CUIT o poner el revisado
 *  no cuenta; tampoco uno que ya era otro: ese guardado no lo cambió. */
function reviewedDataChanges(ngo, next, reviewedCuit) {
  const changes = [];
  if (next.nombre.trim() !== ngo.nombre.trim()) changes.push(`Cambiaste el nombre: antes era «${ngo.nombre.trim()}».`);
  if (next.cuit && next.cuit !== ngo.cuit && next.cuit !== reviewedCuit) changes.push(`Cambiaste el CUIT: el que revisamos era ${reviewedCuit}.`);
  return changes;
}

/**
 * La insignia vale para el nombre y el CUIT que se revisaron: si una ONG validada va a guardar otros (`next`), deja de estarlo
 * hasta que se vuelva a revisar. Va en la transacción que guarda el perfil y con la fila de la ONG ya tomada (`ngo`):
 * aprobar la toma primero también (routes/admin.js), así que ninguno decide con lo que el otro está por cambiar. Devuelve
 * false, sin tocar nada, si hay que preguntarle antes a la ONG.
 */
async function dropBadgeIfChanged(tx, ngo, next, accepted) {
  const v = await tx.get(`SELECT cuit FROM ngo_validaciones WHERE ngo_id=$1 AND estado='aprobada'`, [ngo.id]);
  const changes = v ? reviewedDataChanges(ngo, next, v.cuit) : [];
  if (changes.length === 0) return true;
  if (!accepted) return false;
  await tx.run(
    `UPDATE ngo_validaciones SET estado='rechazada', motivo=$1, revisado_por=NULL, revisado_at=NULL, updated_at=CURRENT_TIMESTAMP
     WHERE ngo_id=$2 AND estado='aprobada'`, [changes.join(' '), ngo.id]);
  return true;
}

module.exports = {
  STATUS_EN, LEGAL_TYPES, LEGAL_TYPES_EN, BADGE_LOSS, verifiedSql, adminEmails, adminAccounts, isAdmin, requireAdmin, fmtValidation,
  dropBadgeIfChanged,
};
