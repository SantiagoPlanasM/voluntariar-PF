// src/routes/companyEmployees.js — /api/empleados: los empleados de una empresa (§355, docs/PLAN_EQUIPOS.md paso 3).
//
// La empresa invita por email a una cuenta de voluntario que ya existe, con un cargo opcional; la persona acepta o
// rechaza, y puede salir cuando quiera. Una persona puede ser empleada de varias empresas. La empresa ve la
// participación de cada empleado (voluntariados aprobados y horas certificadas por la ONG) solo si aceptó. Mismo
// molde que el equipo de la ONG (routes/ngoTeam.js). En la base, cargo y estado en español; en la API, en inglés
// (regla 11). Todavía no reserva cupos: eso es el paso 4.
const express = require('express');
const { randomUUID } = require('node:crypto');
const db = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');
const { isUniqueViolation } = require('../lib/dbErrors');
const { validateEmail, tooMany } = require('../lib/authCommon');
const { createLimiter, take } = require('../lib/rateLimit');
const { checkText } = require('../lib/inputs');
const { notify: createNotification } = require('../lib/notify');

const router = express.Router();

const STATUS_TO_API = { invitado: 'invited', activo: 'active' };
const NOT_EMPLOYEE = 'Esa persona no es empleada de tu empresa';
const INVITES_PER_ACCOUNT = createLimiter({ max: 20, windowMs: 60 * 60 * 1000 });   // también las que fallan, como en ngoTeam.js
const TOO_MANY_INVITES = 'Mandaste muchas invitaciones seguidas. Esperá un rato e intentá de nuevo.';

/** El cargo: opcional, hasta 100 caracteres; vacío o solo espacios queda sin cargo. Devuelve { error } o { value }. */
function parsePosition(v) {
  const error = checkText(v, { label: 'El cargo', max: 100 });
  if (error) return { error };
  const value = typeof v === 'string' ? v.trim() : null;
  return { value: value || null };
}

// Hasta que la persona acepta, la empresa ve solo el mail que escribió (ídem routes/ngoTeam.js).
const fmtEmployee = (r) => ({
  id: r.id, email: r.email, position: r.cargo || null, status: STATUS_TO_API[r.estado], created_at: r.created_at,
  ...(r.estado === 'activo' && { user_id: r.user_id, name: r.name, avatar: r.avatar || null }),
});
const fmtEmployment = (r) => ({
  company_id: r.empresa_id, company_name: r.company_name, company_logo: r.company_logo || null,
  position: r.cargo || null, status: STATUS_TO_API[r.estado],
});
const EMPLOYEE_COLS = 'ev.id, ev.user_id, ev.cargo, ev.estado, ev.created_at, u.name, u.email, u.avatar';
const ownCompany = (userId) => db.get('SELECT id, nombre FROM empresas WHERE user_id=$1', [userId]);
const employeeRow = (empresaId, id) => db.get(
  `SELECT ${EMPLOYEE_COLS} FROM empresa_voluntarios ev JOIN users u ON u.id = ev.user_id
   WHERE ev.empresa_id=$1 AND ev.id=$2`, [empresaId, id]);
// Sacar, rechazar y salir le avisan a la otra parte, con la fila que devuelve el mismo DELETE (ídem routes/ngoTeam.js).
// Los avisos no frenan la respuesta si fallan (como el resto de las notificaciones).
const notify = (userId, type, title, body, data) => createNotification(userId, type, title, body, data).catch(() => {});

// ── Empresa: GET /api/empleados ──────────────────────────────────────────────
// Los activos traen `participations` (aprobadas, con las horas que certificó la ONG) y `total_hours`; los invitados,
// no: hasta que aceptan, la empresa no ve quiénes son ni nada de su actividad.
router.get('/', requireAuth, requireRole('company'), async (req, res) => {
  try {
    const company = await ownCompany(req.user.id);
    if (!company) return res.status(404).json({ error: 'Perfil de empresa no encontrado' });
    const rows = await db.all(
      `SELECT ${EMPLOYEE_COLS} FROM empresa_voluntarios ev JOIN users u ON u.id = ev.user_id
       WHERE ev.empresa_id=$1 ORDER BY ev.created_at, ev.user_id`, [company.id]);
    const active = rows.filter((r) => r.estado === 'activo').map((r) => r.user_id);
    const byUser = {};
    if (active.length) {
      const ph = active.map((_, i) => `$${i + 1}`).join(',');
      const parts = await db.all(
        `SELECT e.user_id, e.project_id, e.horas_realizadas, p.titulo, n.nombre AS ngo_name
         FROM enrollments e JOIN projects p ON p.id = e.project_id JOIN ngos n ON n.id = p.ngo_id
         WHERE e.status = 'approved' AND e.user_id IN (${ph})
         ORDER BY e.created_at DESC, e.id`, active);
      for (const p of parts) {
        (byUser[p.user_id] ||= []).push({
          project_id: p.project_id, title: p.titulo, ngo_name: p.ngo_name, hours: Number(p.horas_realizadas) || 0,
        });
      }
    }
    res.json({
      employees: rows.map((r) => {
        const e = fmtEmployee(r);
        if (r.estado !== 'activo') return e;
        const participations = byUser[r.user_id] || [];
        return { ...e, participations, total_hours: participations.reduce((s, p) => s + p.hours, 0) };
      }),
    });
  } catch (err) {
    console.error('GET /empleados error:', err);
    res.status(500).json({ error: 'Error al obtener los empleados' });
  }
});

// ── Empresa: POST /api/empleados { email, position? } ────────────────────────
router.post('/', requireAuth, requireRole('company'), async (req, res) => {
  try {
    const { email, position } = req.body || {};
    if (validateEmail(email)) return res.status(400).json({ error: 'Email inválido' });
    const cargo = parsePosition(position);
    if (cargo.error) return res.status(400).json({ error: cargo.error });
    const { wait } = take([INVITES_PER_ACCOUNT, req.user.id]);
    if (wait) return tooMany(res, wait, TOO_MANY_INVITES);
    const company = await ownCompany(req.user.id);
    if (!company) return res.status(404).json({ error: 'Perfil de empresa no encontrado' });
    const user = await db.get('SELECT id, role FROM users WHERE email=$1', [email.trim().toLowerCase()]);
    if (!user) return res.status(404).json({ error: 'No hay ninguna cuenta con ese email. Pedile que se registre como voluntario.' });
    if (user.role !== 'volunteer') return res.status(400).json({ error: 'Solo se puede sumar como empleado una cuenta de voluntario' });

    const id = randomUUID();
    try {
      await db.run(
        `INSERT INTO empresa_voluntarios (id, empresa_id, user_id, cargo, estado, invitado_por) VALUES ($1,$2,$3,$4,'invitado',$5)`,
        [id, company.id, user.id, cargo.value, req.user.id]);
    } catch (err) {
      if (isUniqueViolation(err)) return res.status(409).json({ error: 'Esa persona ya es empleada de tu empresa o tiene una invitación' });
      throw err;
    }
    await notify(user.id, 'company_invite', `${company.nombre} te sumó como empleado`,
      'Aceptalo o rechazalo desde Empresas en tu perfil. Si aceptás, la empresa ve en qué voluntariados participás y tus horas.',
      { empresa_id: company.id });
    res.status(201).json({ employee: fmtEmployee(await employeeRow(company.id, id)) });
  } catch (err) {
    console.error('POST /empleados error:', err);
    res.status(500).json({ error: 'Error al invitar' });
  }
});

// ── Voluntario: GET /api/empleados/mias ──────────────────────────────────────
// Va antes de /:id para que "mias" no se tome como un id (en los PATCH/DELETE de abajo no choca: son otros métodos).
router.get('/mias', requireAuth, requireRole('volunteer'), async (req, res) => {
  try {
    const rows = await db.all(
      `SELECT ev.empresa_id, ev.cargo, ev.estado, em.nombre AS company_name, em.foto_perfil AS company_logo
       FROM empresa_voluntarios ev JOIN empresas em ON em.id = ev.empresa_id
       WHERE ev.user_id=$1 ORDER BY em.nombre, ev.empresa_id`, [req.user.id]);
    res.json({ employments: rows.map(fmtEmployment) });
  } catch (err) {
    console.error('GET /empleados/mias error:', err);
    res.status(500).json({ error: 'Error al obtener tus empresas' });
  }
});

// ── Voluntario: POST /api/empleados/mias/:empresaId/aceptar ──────────────────
// Compare-and-swap sobre el estado: aceptar dos veces (o dos pedidos a la vez) avisa a la empresa una sola vez.
router.post('/mias/:empresaId/aceptar', requireAuth, requireRole('volunteer'), async (req, res) => {
  try {
    const { empresaId } = req.params;
    const r = await db.run(
      `UPDATE empresa_voluntarios SET estado='activo', updated_at=CURRENT_TIMESTAMP
       WHERE empresa_id=$1 AND user_id=$2 AND estado='invitado'`, [empresaId, req.user.id]);
    const row = await db.get(
      `SELECT ev.empresa_id, ev.cargo, ev.estado, em.nombre AS company_name, em.foto_perfil AS company_logo, em.user_id AS owner_id
       FROM empresa_voluntarios ev JOIN empresas em ON em.id = ev.empresa_id
       WHERE ev.empresa_id=$1 AND ev.user_id=$2`, [empresaId, req.user.id]);
    if (!row) return res.status(404).json({ error: 'No tenés una invitación de esa empresa' });
    if (r.changes === 1) {
      await notify(row.owner_id, 'company_joined', `${req.user.name} aceptó ser empleado de ${row.company_name}`,
        'Ya podés ver en qué voluntariados participa y sus horas.', { empresa_id: empresaId, user_id: req.user.id });
    }
    res.json({ employment: fmtEmployment(row) });
  } catch (err) {
    console.error('POST /empleados/mias/aceptar error:', err);
    res.status(500).json({ error: 'Error al aceptar la invitación' });
  }
});

// ── Voluntario: DELETE /api/empleados/mias/:empresaId (rechaza la invitación o deja de ser empleado) ──
router.delete('/mias/:empresaId', requireAuth, requireRole('volunteer'), async (req, res) => {
  try {
    const { empresaId } = req.params;
    const [left] = await db.all(
      `DELETE FROM empresa_voluntarios ev USING empresas em WHERE em.id = ev.empresa_id AND ev.empresa_id=$1 AND ev.user_id=$2
       RETURNING ev.estado, em.nombre AS company_name, em.user_id AS owner_id`, [empresaId, req.user.id]);
    if (!left) return res.status(404).json({ error: 'No sos empleado de esa empresa' });
    // Quien rechaza va con el mail que escribió la empresa: su nombre se ve recién al aceptar (fmtEmployee). Quien sale, con su
    // nombre y su id: si borra la cuenta, el aviso se va con ella (lib/deletions).
    const [type, title, body, who] = left.estado === 'activo'
      ? ['company_left', `${req.user.name} salió de tu lista de empleados`, 'Ya no ves en qué voluntariados participa ni sus horas.',
        { user_id: req.user.id }]
      : ['company_declined', `${req.user.email} rechazó la invitación de ${left.company_name}`, 'Ya no aparece en tu lista de empleados.'];
    await notify(left.owner_id, type, title, body, { empresa_id: empresaId, ...who });
    res.json({ removed: true });
  } catch (err) {
    console.error('DELETE /empleados/mias error:', err);
    res.status(500).json({ error: 'Error al salir de la empresa' });
  }
});

// ── Empresa: PATCH /api/empleados/:id { position } ───────────────────────────
router.patch('/:id', requireAuth, requireRole('company'), async (req, res) => {
  try {
    const cargo = parsePosition(req.body?.position);
    if (cargo.error) return res.status(400).json({ error: cargo.error });
    const company = await ownCompany(req.user.id);
    const r = await db.run(
      'UPDATE empresa_voluntarios SET cargo=$1, updated_at=CURRENT_TIMESTAMP WHERE empresa_id=$2 AND id=$3',
      [cargo.value, company?.id, req.params.id]);
    if (r.changes !== 1) return res.status(404).json({ error: NOT_EMPLOYEE });
    res.json({ employee: fmtEmployee(await employeeRow(company.id, req.params.id)) });
  } catch (err) {
    console.error('PATCH /empleados error:', err);
    res.status(500).json({ error: 'Error al cambiar el cargo' });
  }
});

// ── Empresa: DELETE /api/empleados/:id (saca a alguien o cancela la invitación) ──
router.delete('/:id', requireAuth, requireRole('company'), async (req, res) => {
  try {
    const company = await ownCompany(req.user.id);
    const [removed] = await db.all(
      'DELETE FROM empresa_voluntarios WHERE empresa_id=$1 AND id=$2 RETURNING user_id, estado', [company?.id, req.params.id]);
    if (!removed) return res.status(404).json({ error: NOT_EMPLOYEE });
    // Cancelar una invitación no avisa: la persona no llegó a ser empleada.
    if (removed.estado === 'activo') {
      await notify(removed.user_id, 'company_removed', `${company.nombre} te sacó de su lista de empleados`,
        'La empresa ya no ve en qué voluntariados participás ni tus horas.', { empresa_id: company.id });
    }
    res.json({ removed: true });
  } catch (err) {
    console.error('DELETE /empleados error:', err);
    res.status(500).json({ error: 'Error al sacar al empleado' });
  }
});

module.exports = router;
