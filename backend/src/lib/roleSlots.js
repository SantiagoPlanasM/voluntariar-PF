// src/lib/roleSlots.js — cupos por rol (§360).
//
// `project_roles.cantidad` son los lugares de cada rol; `enrollments.rol_id`, el rol de una postulación (null = "Donde
// haga falta"). El rol de una postulación cuenta solo si sigue en `project_roles` del voluntariado: si la ONG lo saca al
// editar, la postulación queda sin rol (se lee así; no se reescribe la fila, ver PUT /api/projects/:id).
//
// Invariante por rol: aprobadas con el rol <= cantidad. No hay contador: se cuenta. Para que dos pedidos simultáneos no
// se pasen, todo lo que puede sumar aprobadas a un rol (aprobar, asignar el rol a una aprobada, bajar los lugares) toca
// antes la fila del proyecto dentro de la misma transacción (en Postgres la bloquea hasta el COMMIT) y cuenta después:
// el segundo espera al primero y su COUNT ya lo ve (READ COMMITTED toma una foto nueva por consulta).

/** Los roles de varios voluntariados con sus lugares y aprobados: Map project_id → [{ id, name, slots, filled }]. */
async function roleSlotsOf(q, projectIds) {
  const out = new Map(projectIds.map((id) => [id, []]));
  if (!projectIds.length) return out;
  const rows = await q.all(
    `SELECT pr.project_id, pr.rol_id, ro.nombre, pr.cantidad,
            (SELECT COUNT(*) FROM enrollments e
              WHERE e.project_id = pr.project_id AND e.rol_id = pr.rol_id AND e.status = 'approved') AS ocupados
     FROM project_roles pr JOIN roles ro ON ro.id = pr.rol_id
     WHERE pr.project_id IN (${projectIds.map((_, i) => `$${i + 1}`).join(',')})
     ORDER BY ro.nombre`, projectIds);
  for (const r of rows) {
    // COUNT llega como string en Postgres.
    out.get(r.project_id).push({ id: r.rol_id, name: r.nombre, slots: Number(r.cantidad) || 0, filled: Number(r.ocupados) || 0 });
  }
  return out;
}

/** Los roles de un voluntariado: [{ id, name, slots, filled }]. */
async function roleSlots(q, projectId) {
  return (await roleSlotsOf(q, [projectId])).get(projectId);
}

/** Toca la fila del proyecto sin cambiarla: en Postgres la bloquea hasta el final de la transacción. */
function lockProject(tx, projectId) {
  return tx.run('UPDATE projects SET cupos = cupos WHERE id=$1', [projectId]);
}

/** El nombre del rol de la postulación si tiene más aprobadas que lugares (null si no tiene rol o entra). */
async function roleOverflow(tx, enrollmentId) {
  const r = await tx.get(
    `SELECT ro.nombre, pr.cantidad,
            (SELECT COUNT(*) FROM enrollments x
              WHERE x.project_id = pr.project_id AND x.rol_id = pr.rol_id AND x.status = 'approved') AS ocupados
     FROM enrollments e
     JOIN project_roles pr ON pr.project_id = e.project_id AND pr.rol_id = e.rol_id
     JOIN roles ro ON ro.id = pr.rol_id
     WHERE e.id = $1`, [enrollmentId]);
  return r && Number(r.ocupados) > Number(r.cantidad) ? r.nombre : null;
}

/** El rol de la postulación `e` para las listas: columnas role_id y role_name (null si no tiene o ya no es del
 *  voluntariado). Va con ENROLLMENT_ROLE_JOIN. */
const ENROLLMENT_ROLE_COLS = 'epr.rol_id AS role_id, ero.nombre AS role_name';
const ENROLLMENT_ROLE_JOIN = `LEFT JOIN project_roles epr ON epr.project_id = e.project_id AND epr.rol_id = e.rol_id
       LEFT JOIN roles ero ON ero.id = epr.rol_id`;

/** Un voluntariado para la pantalla de Postulaciones (GET /api/enrollments/ngo y "Sumar un cupo"): `rows` con las
 *  columnas de MANAGED_PROJECT_COLS. */
const MANAGED_PROJECT_COLS = 'id, titulo, status, cupos, cupos_ocupados, recibe_si_completo';
async function managedProjects(q, rows) {
  const roles = await roleSlotsOf(q, rows.map((p) => p.id));
  return rows.map((p) => ({
    id: p.id, title: p.titulo, status: p.status,
    volunteers_needed: Number(p.cupos) || 0, current_volunteers: Number(p.cupos_ocupados) || 0,
    accepts_when_full: Boolean(p.recibe_si_completo), roles: roles.get(p.id),
  }));
}

class RoleFullError extends Error {
  constructor(roleName) { super(`El rol "${roleName}" está completo`); this.roleName = roleName; }
}

module.exports = {
  roleSlotsOf, roleSlots, lockProject, roleOverflow, ENROLLMENT_ROLE_COLS, ENROLLMENT_ROLE_JOIN, RoleFullError,
  MANAGED_PROJECT_COLS, managedProjects,
};
