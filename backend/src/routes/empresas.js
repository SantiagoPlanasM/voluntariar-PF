// src/routes/empresas.js
//
// Agregado 2026-09: hasta ahora el rol `company` existía en `users.role` y
// en la tabla `empresas` (creada en el registro, ver routes/auth.js), pero
// no tenía ningún endpoint propio — un usuario `company` podía loguearse
// pero no había nada de backend que sirviera datos específicos de su rol
// ni que protegiera un recurso con `requireRole('company')`.
// Mismo patrón exacto que routes/ngos.js (fmt(), actualización parcial
// anti-B8, JOIN con categorías) para no introducir una segunda convención.
const express = require('express');
const db = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');
const { checkText, firstError, orKeep } = require('../lib/inputs');
const { isUniqueViolation, isForeignKeyViolation } = require('../lib/dbErrors');
const { waitForDeletions } = require('../lib/deletions');
const { sendEmail } = require('../lib/email');
const { sponsorProposalEmail } = require('../lib/emailTemplates');
const { notify } = require('../lib/notify');
const { createLimiter, take } = require('../lib/rateLimit');
const { tooMany } = require('../lib/authCommon');
// §324: proponer queda registrado como aceptación. §329: y puede llevar puntos.
const {
  recordAcceptance, hasAccepted, proposalPointsError, addProposalPoints, requireActiveProject, AgreementError,
} = require('./patrocinios');

const APP_URL = process.env.APP_URL || 'http://localhost:5173';

const router = express.Router();

// ── Helper para formatear Empresa (mismo criterio que fmtNgo en ngos.js) ──
// Lista blanca (regla 8, REVISION B21): antes empezaba con `...e` y devolvía todas las columnas de empresas.
// Un campo nuevo para el frontend se agrega acá Y en la interface Empresa de frontend/src/lib/api.ts.
function fmtEmpresa(e) {
  return {
    id:          e.id,
    user_id:     e.user_id,   // para "Enviar mensaje" (CompanyPublicProfile)
    followers:   e.followers != null ? Number(e.followers) : 0,
    name:        e.nombre,
    logo:        e.foto_perfil,
    cover_image: e.banner,
    description: e.descripcion,
    mission:     e.mision,
    location:    e.ubicacion,
    industry:    e.industria,
    // categoria_nombre viene del LEFT JOIN con empresa_categorias/categorias
    // cuando la query lo incluye; si no, queda undefined (no rompe nada).
    category:    e.categoria_nombre || undefined,
  };
}

// ── GET /api/empresas ──────────────────────────────────────────────────────
// Público — listado, mismo criterio que GET /api/ngos (para explorar
// empresas patrocinadoras desde el frontend en el futuro).
router.get('/', async (req, res) => {
  try {
    const empresas = await db.all(
      `SELECT e.*, COALESCE(c.nombre, '') AS categoria_nombre
       FROM empresas e
       LEFT JOIN empresa_categorias ec ON ec.empresa_id = e.id
       LEFT JOIN categorias c ON c.id = ec.categoria_id
       ORDER BY e.followers DESC`,
      []
    );
    res.json({ empresas: empresas.map(fmtEmpresa) });
  } catch (err) {
    console.error('GET /empresas error:', err);
    res.status(500).json({ error: 'Error al obtener empresas' });
  }
});

// ── GET /api/empresas/me ───────────────────────────────────────────────────
router.get('/me', requireAuth, requireRole('company'), async (req, res) => {
  try {
    const empresa = await db.get(
      `SELECT e.*, COALESCE(c.nombre, '') AS categoria_nombre
       FROM empresas e
       LEFT JOIN empresa_categorias ec ON ec.empresa_id = e.id
       LEFT JOIN categorias c ON c.id = ec.categoria_id
       WHERE e.user_id=$1`,
      [req.user.id]
    );
    if (!empresa) return res.status(404).json({ error: 'Perfil de empresa no encontrado' });

    res.json({ empresa: fmtEmpresa(empresa) });
  } catch (err) {
    console.error('GET /empresas/me error:', err);
    res.status(500).json({ error: 'Error al obtener perfil' });
  }
});

// ── GET /api/empresas/:id ──────────────────────────────────────────────────
// Público — perfil de empresa por id (mismo shape que GET /api/ngos/:id).
// Columnas seleccionadas explícitamente (regla 8 de AI_RULES.md: nunca
// SELECT * en un endpoint público, por si en el futuro se agregan columnas
// sensibles a `empresas`).
router.get('/:id', async (req, res) => {
  try {
    const empresa = await db.get(
      `SELECT e.id, e.user_id, e.nombre, e.descripcion, e.mision, e.ubicacion,
              e.foto_perfil, e.banner, e.industria, e.followers, e.created_at,
              COALESCE(c.nombre, '') AS categoria_nombre
       FROM empresas e
       LEFT JOIN empresa_categorias ec ON ec.empresa_id = e.id
       LEFT JOIN categorias c ON c.id = ec.categoria_id
       WHERE e.id=$1`,
      [req.params.id]
    );
    if (!empresa) return res.status(404).json({ error: 'Empresa no encontrada' });

    // "Patrocinado por" en el perfil público (§266): los voluntariados con el acuerdo ACEPTADO, sin puntos ni montos.
    const sponsored = await db.all(
      `SELECT p.id, p.titulo AS title, p.foto_perfil AS image, n.nombre AS ngo_name
       FROM empresa_voluntariados ev
       JOIN projects p ON p.id = ev.project_id
       JOIN ngos n ON n.id = p.ngo_id
       WHERE ev.empresa_id = $1 AND ev.estado = 'aceptado'
       ORDER BY ev.updated_at DESC, p.id`,
      [empresa.id]
    );

    res.json({ empresa: { ...fmtEmpresa(empresa), sponsored_projects: sponsored } });
  } catch (err) {
    console.error('GET /empresas/:id error:', err);
    res.status(500).json({ error: 'Error al obtener empresa' });
  }
});

// ── PUT /api/empresas/me ───────────────────────────────────────────────────
/** Guarda el perfil y la categoría juntos. Toma la fila al leerla: dos guardados a la vez van uno después del otro, y ninguno
 *  pisa lo del otro con lo que había leído antes. Devuelve false si la cuenta no tiene empresa. */
async function saveProfile(tx, userId, changes) {
  const empresa = await tx.get('SELECT * FROM empresas WHERE user_id=$1 FOR UPDATE', [userId]);
  if (!empresa) return false;
  await tx.run(
    `UPDATE empresas SET
       nombre=$1, descripcion=$2, mision=$3, ubicacion=$4,
       foto_perfil=$5, banner=$6, industria=$7,
       updated_at=CURRENT_TIMESTAMP
     WHERE id=$8`,
    [
      orKeep(changes.name?.trim(), empresa.nombre),
      orKeep(changes.description, empresa.descripcion),
      orKeep(changes.mission, empresa.mision),
      orKeep(changes.location, empresa.ubicacion),
      orKeep(changes.logo, empresa.foto_perfil),
      orKeep(changes.cover_image, empresa.banner),
      orKeep(changes.industry, empresa.industria),
      empresa.id,
    ]
  );
  // La categoría viene como nombre (p. ej. "Educación"). Si no es una de las que hay, queda la que tenía.
  const categoria = changes.category && await tx.get('SELECT id FROM categorias WHERE nombre=$1', [changes.category]);
  if (categoria) {
    await tx.run('DELETE FROM empresa_categorias WHERE empresa_id=$1', [empresa.id]);
    await tx.run('INSERT INTO empresa_categorias (empresa_id, categoria_id) VALUES ($1,$2)', [empresa.id, categoria.id]);
  }
  return true;
}

router.put('/me', requireAuth, requireRole('company'), async (req, res) => {
  try {
    const { name, description, mission, location, logo, cover_image, industry, category } = req.body;

    // Tipos y largos (antes `name && name.trim()...`: "" se salteaba y un número daba 500; REVISION B12/B13).
    const textErr = firstError(
      checkText(name, { label: 'El nombre', min: 2, max: 100, nullable: false }),
      checkText(description, { label: 'La descripción', max: 2000 }),
      checkText(mission, { label: 'La misión', max: 1000 }),
      checkText(location, { label: 'La ubicación', max: 150 }),
      checkText(logo, { label: 'El logo', max: 1000 }),
      checkText(cover_image, { label: 'La portada', max: 1000 }),
      checkText(industry, { label: 'La industria', max: 100 }),
      checkText(category, { label: 'La categoría', max: 60 }),
    );
    if (textErr) return res.status(400).json({ error: textErr });

    const saved = await db.transaction((tx) => saveProfile(tx, req.user.id, req.body));
    if (!saved) return res.status(404).json({ error: 'Perfil de empresa no encontrado' });

    const updated = await db.get(
      `SELECT e.*, COALESCE(c.nombre, '') AS categoria_nombre
       FROM empresas e
       LEFT JOIN empresa_categorias ec ON ec.empresa_id = e.id
       LEFT JOIN categorias c ON c.id = ec.categoria_id
       WHERE e.user_id=$1`,
      [req.user.id]
    );
    res.json({ empresa: fmtEmpresa(updated) });
  } catch (err) {
    console.error('PUT /empresas/me error:', err);
    res.status(500).json({ error: 'Error al actualizar empresa' });
  }
});

// ── Sistema de Patrocinio (Empresa ↔ Proyecto) ─────────────────────────────
// Agregado 2026-09 (roadmap punto 5). Usa la tabla `empresa_voluntariados`
// que ya existía sin API (ver docs/API_CONTEXT.md "Endpoints ausentes"),
// ahora con las columnas `estado`/`mensaje`/`updated_at` agregadas en
// scripts/migrate.js. El lado de aceptar/rechazar vive en routes/ngos.js
// (es la ONG quien decide sobre sus propios proyectos).

function fmtPatrocinio(p) {
  return {
    empresa_id: p.empresa_id,
    project_id: p.project_id,
    estado: p.estado,
    version: p.version,
    my_accepted: hasAccepted(p, 'empresa'),
    mensaje: p.mensaje,
    aporte: p.aporte,
    created_at: p.created_at,
    updated_at: p.updated_at,
    project_title: p.project_title,
    project_image: p.project_image,
    project_status: p.project_status,
    ngo_id: p.ngo_id,
    ngo_name: p.ngo_name,
    ngo_logo: p.ngo_logo,
  };
}

// ── GET /api/empresas/me/patrocinios ───────────────────────────────────────
// Todas las propuestas de patrocinio de la empresa logueada (cualquier estado).
router.get('/me/patrocinios', requireAuth, requireRole('company'), async (req, res) => {
  try {
    const empresa = await db.get('SELECT id FROM empresas WHERE user_id=$1', [req.user.id]);
    if (!empresa) return res.status(404).json({ error: 'Perfil de empresa no encontrado' });

    const patrocinios = await db.all(
      `SELECT ev.*, p.titulo AS project_title, p.foto_perfil AS project_image,
              p.status AS project_status, p.ngo_id, n.nombre AS ngo_name, n.foto_perfil AS ngo_logo
       FROM empresa_voluntariados ev
       JOIN projects p ON p.id = ev.project_id
       JOIN ngos n ON n.id = p.ngo_id
       WHERE ev.empresa_id=$1
       ORDER BY ev.updated_at DESC`,
      [empresa.id]
    );
    res.json({ patrocinios: patrocinios.map(fmtPatrocinio) });
  } catch (err) {
    console.error('GET /empresas/me/patrocinios error:', err);
    res.status(500).json({ error: 'Error al obtener patrocinios' });
  }
});

const DUPLICATE = 'Ya existe una propuesta de patrocinio con este proyecto';
const PROPOSALS_PER_USER = createLimiter({ max: 20, windowMs: 60 * 60 * 1000 });   // cada una le manda un mail a la ONG

/** Valida lo que manda la empresa sin mirar la base (REVISION A6; los puntos, como en …/cambios, §329). `{ status, error }` o null. */
function proposalError({ project_id, mensaje, points }) {
  if (!project_id) return { status: 400, error: 'project_id requerido' };
  if (typeof project_id !== 'string') return { status: 400, error: 'project_id inválido' };
  const mensajeErr = checkText(mensaje, { label: 'El mensaje', max: 1000 });
  if (mensajeErr) return { status: 400, error: mensajeErr };
  return proposalPointsError(points);
}

/**
 * Propuesta nueva. Devuelve su versión: la que sigue a la última que la empresa retiró de ese voluntariado (1 si nunca
 * retiró). La fila va primero: si hay un retiro en curso, el INSERT lo espera, y la consulta de después ya lo ve.
 */
async function createProposal(tx, empresaId, projectId, mensaje) {
  await tx.run(
    `INSERT INTO empresa_voluntariados (empresa_id, project_id, estado, mensaje) VALUES ($1,$2,'propuesto',$3)`,
    [empresaId, projectId, mensaje || null]
  );
  const withdrawn = await tx.get(
    'SELECT version FROM patrocinio_retiros WHERE empresa_id=$1 AND project_id=$2', [empresaId, projectId]
  );
  const version = (Number(withdrawn?.version) || 0) + 1;
  await tx.run( // proponer es aceptar esa versión (§264)
    'UPDATE empresa_voluntariados SET version=$1, acepta_empresa_version=$1 WHERE empresa_id=$2 AND project_id=$3',
    [version, empresaId, projectId]
  );
  return version;
}

/** Vuelve a proponer una rechazada. Devuelve la versión nueva, aceptada por la empresa (proponer es aceptar) y no por la ONG (§264). */
async function reopenProposal(tx, empresaId, projectId, mensaje) {
  const [row] = await tx.all(
    `UPDATE empresa_voluntariados SET estado='propuesto', mensaje=$1, updated_at=CURRENT_TIMESTAMP,
            version = version + 1, acepta_empresa_version = version + 1, acepta_ong_version = NULL
     WHERE empresa_id=$2 AND project_id=$3 AND estado='rechazado' RETURNING version`,
    [mensaje || null, empresaId, projectId]
  );
  if (!row) throw new AgreementError(409, DUPLICATE);
  return Number(row.version);
}

// ── POST /api/empresas/me/patrocinios ──────────────────────────────────────
// La empresa propone patrocinar un proyecto activo. Queda en estado
// "propuesto" hasta que la ONG dueña del proyecto lo acepte o rechace
// (ver PATCH /api/ngos/me/patrocinios/:empresaId/:projectId).
router.post('/me/patrocinios', requireAuth, requireRole('company'), async (req, res) => {
  try {
    const { project_id, mensaje, points } = req.body;
    const invalid = proposalError(req.body);
    if (invalid) return res.status(invalid.status).json({ error: invalid.error });
    const { wait } = take([PROPOSALS_PER_USER, req.user.id]);
    if (wait) return tooMany(res, wait, 'Enviaste muchas propuestas seguidas. Esperá un rato e intentá de nuevo.');

    const empresa = await db.get(
      'SELECT id, nombre FROM empresas WHERE user_id=$1', [req.user.id]
    );
    if (!empresa) return res.status(404).json({ error: 'Perfil de empresa no encontrado' });

    const project = await db.get(
      `SELECT p.id, p.titulo, p.ngo_id, u.id AS ngo_user_id, u.email AS ngo_email, n.nombre AS ngo_name
       FROM projects p
       JOIN ngos n ON n.id = p.ngo_id
       JOIN users u ON u.id = n.user_id
       WHERE p.id=$1`,
      [project_id]
    );
    if (!project) return res.status(404).json({ error: 'Proyecto no encontrado' });

    // Ya existe una fila para este par (empresa, project) — la PK compuesta
    // de empresa_voluntariados no permite dos propuestas independientes al
    // mismo proyecto; si una anterior fue rechazada, se puede re-proponer
    // reseteando el estado en vez de insertar una fila nueva.
    const existing = await db.get(
      'SELECT estado FROM empresa_voluntariados WHERE empresa_id=$1 AND project_id=$2',
      [empresa.id, project_id]
    );
    if (existing && existing.estado !== 'rechazado') return res.status(409).json({ error: DUPLICATE });

    // Dos propuestas simultáneas pasan las dos el SELECT de arriba (REVISION A6, regla 21). Al re-proponer,
    // compare-and-swap: solo una pasa la fila de 'rechazado' a 'propuesto' (antes las dos respondían 201 y la
    // ONG recibía dos avisos). Al proponer por primera vez, la PK (empresa_id, project_id) deja entrar a una
    // y la otra es un 409, no un 500.
    // §324: la propuesta y la aceptación de la empresa (proponer es aceptar) se registran juntas, en una transacción.
    try {
      await db.transaction(async (tx) => {
        await requireActiveProject(tx, project_id, req.user.id);
        const version = await (existing ? reopenProposal : createProposal)(tx, empresa.id, project_id, mensaje);
        // §329: los puntos van en esa misma versión (una sola), que es la que la empresa acepta.
        await addProposalPoints(tx, empresa.id, project_id, version, points, req.user.id);
        await recordAcceptance(tx, empresa.id, project_id, 'empresa', version, req.user.id);
      });
    } catch (err) {
      if (isUniqueViolation(err)) return res.status(409).json({ error: DUPLICATE });
      if (isForeignKeyViolation(err)) return res.status(404).json({ error: 'Perfil de empresa no encontrado' });   // borró su cuenta en ese momento
      if (err instanceof AgreementError) return res.status(err.status).json({ error: err.message });
      throw err;
    }

    // Notificar a la ONG (in-app + email, fire-and-forget)
    await notify(project.ngo_user_id, 'sponsor_proposal', 'Nueva propuesta de patrocinio',
      `${empresa.nombre} quiere patrocinar "${project.titulo}"`,
      { project_id, empresa_id: empresa.id }).catch(() => {});

    const { subject, html } = sponsorProposalEmail({
      ngoName: project.ngo_name, empresaName: empresa.nombre,
      projectTitle: project.titulo, projectId: project_id, appUrl: APP_URL,
    });
    sendEmail({ to: project.ngo_email, subject, html }).catch(() => {});

    res.status(201).json({ message: 'Propuesta de patrocinio enviada' });
  } catch (err) {
    console.error('POST /empresas/me/patrocinios error:', err);
    res.status(500).json({ error: 'Error al proponer patrocinio' });
  }
});

// ── DELETE /api/empresas/me/patrocinios/:projectId ─────────────────────────
// Retirar una propuesta propia todavía no decidida por la ONG. No se puede
// retirar una ya aceptada por acá (eso es una decisión de negocio más seria,
// fuera de alcance de este MVP).
router.delete('/me/patrocinios/:projectId', requireAuth, requireRole('company'), async (req, res) => {
  try {
    const empresa = await db.get('SELECT id FROM empresas WHERE user_id=$1', [req.user.id]);
    const { projectId } = req.params;
    const result = await db.transaction(async (tx) => {
      await waitForDeletions(tx, { project_id: projectId });
      // En una sola sentencia: se borra el acuerdo y queda hasta qué versión llegó (lo usa createProposal), o ninguna de las dos.
      return tx.run(
        `WITH retirada AS (
           DELETE FROM empresa_voluntariados WHERE empresa_id=$1 AND project_id=$2 AND estado='propuesto'
           RETURNING empresa_id, project_id, version)
         INSERT INTO patrocinio_retiros (empresa_id, project_id, version)
         SELECT empresa_id, project_id, version FROM retirada
         ON CONFLICT (empresa_id, project_id) DO UPDATE SET version = EXCLUDED.version`,
        [empresa.id, projectId]
      );
    });
    if (result.changes === 0) return res.status(404).json({ error: 'Propuesta no encontrada o ya decidida' });
    res.json({ message: 'Propuesta retirada' });
  } catch (err) {
    console.error('DELETE /empresas/me/patrocinios/:projectId error:', err);
    res.status(500).json({ error: 'Error al retirar propuesta' });
  }
});

// ── GET /api/empresas/me/dashboard ─────────────────────────────────────────
// KPIs de patrocinio de la empresa logueada, en una sola llamada (docs/
// BACKEND_ROADMAP_ANALYSIS.md §2.3). Cantidad fija de queries, sin importar
// cuántos proyectos patrocine: 1 (empresa) + 3 en paralelo.
//
// Decisiones que se apartan del diseño original del doc (ver PROJECT_ANALYSIS.md):
//  - Las claves van en inglés (AI_RULES regla 11) y la respuesta se arma a mano
//    en vez de pasar por fmt() de projects.js: fmt() hace `...p`, así que con
//    una fila parcial filtraría columnas crudas en español y fabricaría ceros
//    engañosos (current_funding: 0) para campos que esta query no trae.
//  - NO hay `aporte_total`: `empresa_voluntariados.aporte` no lo escribe ningún
//    endpoint ni pantalla (siempre vale el DEFAULT 0), así que el KPI sería un
//    cero permanente. Cuando exista una forma real de cargarlo (o Pagos), sumarlo.
//  - Todo agregado pasa por num(): SUM/COUNT llegan como string (bigint/numeric) y
//    el adaptador no configura parsers de tipos, así que sin esto el frontend
//    recibiría "3" y no 3.
//  - Solo cuenta como "patrocinado" lo `aceptado`; una propuesta pendiente no
//    infla el KPI.
const num = (v) => Number(v) || 0;

router.get('/me/dashboard', requireAuth, requireRole('company'), async (req, res) => {
  try {
    const empresa = await db.get('SELECT id FROM empresas WHERE user_id=$1', [req.user.id]);
    if (!empresa) return res.status(404).json({ error: 'Perfil de empresa no encontrado' });

    const [stats, rows, impact] = await Promise.all([
      // COALESCE porque SUM sobre cero filas da NULL, no 0.
      db.get(
        `SELECT
           COALESCE(SUM(CASE WHEN estado='aceptado'  THEN 1 ELSE 0 END), 0) AS sponsored_projects,
           COALESCE(SUM(CASE WHEN estado='propuesto' THEN 1 ELSE 0 END), 0) AS pending_proposals,
           COALESCE(SUM(CASE WHEN estado='rechazado' THEN 1 ELSE 0 END), 0) AS rejected_proposals
         FROM empresa_voluntariados WHERE empresa_id=$1`,
        [empresa.id]
      ),
      // Un proyecto por fila, con sus horas/voluntarios ya agregados (LEFT JOIN a una
      // subquery agrupada, acotada a los proyectos de esta empresa) — sin N+1.
      db.all(
        `SELECT ev.project_id, ev.estado, ev.version, ev.acepta_empresa_version,
                COALESCE(ev.updated_at, ev.created_at) AS decided_at,
                p.titulo, p.foto_perfil, p.status, p.cupos, p.cupos_ocupados,
                p.ngo_id, n.nombre AS ngo_name, n.foto_perfil AS ngo_logo,
                COALESCE(h.horas, 0) AS horas, COALESCE(h.voluntarios, 0) AS voluntarios
         FROM empresa_voluntariados ev
         JOIN projects p ON p.id = ev.project_id
         JOIN ngos n ON n.id = p.ngo_id
         LEFT JOIN (
           SELECT project_id, SUM(horas_realizadas) AS horas, COUNT(*) AS voluntarios
           FROM enrollments
           WHERE status='approved'
             AND project_id IN (SELECT project_id FROM empresa_voluntariados WHERE empresa_id=$1)
           GROUP BY project_id
         ) h ON h.project_id = ev.project_id
         WHERE ev.empresa_id=$1
         ORDER BY COALESCE(ev.updated_at, ev.created_at) DESC`,
        [empresa.id]
      ),
      // Impacto del PROYECTO patrocinado (todas sus horas aprobadas), no de personas de la
      // empresa. Voluntarios distintos: por eso no se calcula sumando las filas de arriba
      // (una misma persona en dos proyectos patrocinados contaría doble).
      db.get(
        `SELECT COALESCE(SUM(e.horas_realizadas), 0) AS total_hours,
                COUNT(DISTINCT e.user_id)            AS volunteers_reached
         FROM enrollments e
         WHERE e.status='approved'
           AND e.project_id IN (
             SELECT project_id FROM empresa_voluntariados WHERE empresa_id=$1 AND estado='aceptado')`,
        [empresa.id]
      ),
    ]);

    res.json({
      stats: {
        sponsored_projects: num(stats?.sponsored_projects),
        pending_proposals:  num(stats?.pending_proposals),
        rejected_proposals: num(stats?.rejected_proposals),
      },
      impact: {
        total_hours:        num(impact?.total_hours),
        volunteers_reached: num(impact?.volunteers_reached),
      },
      projects: rows.map((r) => ({
        company_id:         empresa.id,
        project_id:         r.project_id,
        title:              r.titulo,
        image:              r.foto_perfil || null,
        project_status:     r.status,
        volunteers_needed:  num(r.cupos),
        current_volunteers: num(r.cupos_ocupados),
        ngo_id:             r.ngo_id,
        ngo_name:           r.ngo_name,
        ngo_logo:           r.ngo_logo || null,
        // Mismos valores que Patrocinio.estado ('propuesto' | 'aceptado' | 'rechazado').
        sponsorship_status: r.estado,
        my_accepted:        hasAccepted(r, 'empresa'),
        decided_at:         r.decided_at,
        hours_logged:       num(r.horas),
        volunteers_count:   num(r.voluntarios),
      })),
    });
  } catch (err) {
    console.error('GET /empresas/me/dashboard error:', err);
    res.status(500).json({ error: 'Error al obtener el panel de la empresa' });
  }
});

module.exports = router;
module.exports.proposalLimiter = PROPOSALS_PER_USER;   // los tests proponen más de 20 veces con la misma empresa
