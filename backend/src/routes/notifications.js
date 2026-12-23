// src/routes/notifications.js
const express = require('express');
const db = require('../db');
const { requireAuth } = require('../middleware/auth');
const { verifiedSql } = require('../lib/ngoValidation');   // T12 (§347): la insignia de la ONG

const inList = (ids) => ids.map((_, i) => `$${i + 1}`).join(',');
const textId = (v) => (typeof v === 'string' && v ? v : null);

/** `data` de una notificación: la columna es JSONB, así que llega como objeto; {} si falta. */
const dataOf = (n) => (n.data && typeof n.data === 'object' ? n.data : {});

/**
 * T12 (§347): la ONG de la que habla cada notificación, para dibujar su insignia. Sale de `data.ngo_id` o, si no,
 * de la ONG de `data.project_id`. Se resuelve al leer (dos consultas fijas, sin N+1): vale también para las
 * notificaciones viejas y refleja el estado de hoy. Devuelve (n) => { ngo_name, ngo_verified }, o {} si no hay ONG.
 */
async function ngoResolver(notifications) {
  const refs = notifications.map((n) => {
    const d = dataOf(n);
    return { id: n.id, ngoId: textId(d.ngo_id), projectId: textId(d.project_id) };
  });
  const projectIds = [...new Set(refs.filter((r) => !r.ngoId && r.projectId).map((r) => r.projectId))];
  const projects = projectIds.length
    ? await db.all(`SELECT id, ngo_id FROM projects WHERE id IN (${inList(projectIds)})`, projectIds) : [];
  const ngoOfProject = Object.fromEntries(projects.map((p) => [p.id, p.ngo_id]));
  const ngoIdOf = Object.fromEntries(refs.map((r) => [r.id, r.ngoId || ngoOfProject[r.projectId] || null]));
  const ngoIds = [...new Set(Object.values(ngoIdOf).filter(Boolean))];
  const ngos = ngoIds.length
    ? await db.all(`SELECT n.id, n.nombre, ${verifiedSql('n.id')} AS verified FROM ngos n WHERE n.id IN (${inList(ngoIds)})`, ngoIds) : [];
  const ngoById = Object.fromEntries(ngos.map((n) => [n.id, n]));
  return (n) => {
    const ngo = ngoById[ngoIdOf[n.id]];
    return ngo ? { ngo_name: ngo.nombre, ngo_verified: Boolean(ngo.verified) } : {};
  };
}

/** Cuántas tiene sin leer, sobre TODAS las suyas: la lista trae a lo sumo 50 (§152). `read` es BOOLEAN: se compara con
 *  false, nunca con 0, y NULL cuenta como no leída. COUNT llega como string en Postgres. */
async function countUnread(userId) {
  const row = await db.get(
    'SELECT COUNT(*) AS n FROM notifications WHERE user_id=$1 AND (read = false OR read IS NULL)',
    [userId]
  );
  return Number(row?.n) || 0;
}

const router = express.Router();

// ── GET /api/notifications ────────────────────────────────────────────────
router.get('/', requireAuth, async (req, res) => {
  try {
    // Lista blanca (regla 8, §159): antes `SELECT *` y una columna nueva salía sola. Son las mismas de hoy.
    const notifications = await db.all(
      `SELECT id, user_id, type, title, body, read, data, created_at
       FROM notifications WHERE user_id=$1 ORDER BY created_at DESC LIMIT 50`,
      [req.user.id]
    );
    const unread = await countUnread(req.user.id);
    const ngoOf = await ngoResolver(notifications);
    res.json({ notifications: notifications.map((n) => ({ ...n, ...ngoOf(n) })), unread });
  } catch (err) {
    res.status(500).json({ error: 'Error al obtener notificaciones' });
  }
});

// ── GET /api/notifications/unread-count ───────────────────────────────────
// Solo el número, para el globito de la barra: se pide en cada cambio de pantalla y no hace falta traer la lista.
// Es de quien pregunta: no recibe ids, así que no hay nada ajeno que pedir.
router.get('/unread-count', requireAuth, async (req, res) => {
  try {
    res.json({ unread: await countUnread(req.user.id) });
  } catch (err) {
    console.error('GET /notifications/unread-count error:', err);
    res.status(500).json({ error: 'Error al contar las notificaciones' });
  }
});

// ── PATCH /api/notifications/:id/read ─────────────────────────────────────
router.patch('/:id/read', requireAuth, async (req, res) => {
  try {
    await db.run(
      'UPDATE notifications SET read=true WHERE id=$1 AND user_id=$2',
      [req.params.id, req.user.id]
    );
    res.json({ message: 'Marcada como leída' });
  } catch (err) { res.status(500).json({ error: 'Error' }); }
});

// ── PATCH /api/notifications/read-all ────────────────────────────────────
router.patch('/read-all', requireAuth, async (req, res) => {
  try {
    await db.run('UPDATE notifications SET read=true WHERE user_id=$1', [req.user.id]);
    res.json({ message: 'Todas marcadas como leídas' });
  } catch (err) { res.status(500).json({ error: 'Error' }); }
});

module.exports = router;
