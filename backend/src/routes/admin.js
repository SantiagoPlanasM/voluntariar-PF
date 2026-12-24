// src/routes/admin.js — panel de administración (PROJECT_ANALYSIS.md §317). Montado en /api/admin. Solo los mails de
// ADMIN_EMAILS (lib/ngoValidation.js, requireAdmin); el resto 403.
//
//   GET  /validaciones?status=pending|all       → { validations: [{ id, ngo_id, ngo_name, profile_cuit, same_cuit, status, cuit, legal_type, reason, submitted_at, reviewed_at }] }
//   GET  /validaciones/:id/documento/:tipo      → { url, expires_at }   (link firmado al PDF privado)
//   POST /validaciones/:id/aprobar  { submitted_at, ngo_name } → { validation }
//   POST /validaciones/:id/rechazar { submitted_at, reason }   → { validation }   (motivo de 10 a 500 caracteres)
//
// Decidir es un compare-and-swap (regla 21) sobre 'en_revision' y sobre el envío que mostraba la pantalla (`submitted_at`,
// como vino en la lista): dos decisiones a la vez → una gana y la otra 409, y nadie decide sobre documentos que no vio.
// Aprobar mira también el perfil: la insignia vale para el nombre que mostraba la pantalla (`ngo_name`) y para el CUIT del
// pedido. La notificación y el mail a la ONG van después (regla 21).

const express = require('express');
const db = require('../db');
const storage = require('../lib/storage');   // por propiedad (storage.pdfDownloadUrl)
const email = require('../lib/email');       // por propiedad (email.sendEmail)
const { requireAuth } = require('../middleware/auth');
const { requireAdmin, fmtValidation } = require('../lib/ngoValidation');
const { ngoValidationEmail } = require('../lib/emailTemplates');
const { checkText, fromTable } = require('../lib/inputs');
const { forLog } = require('../lib/logSafe');
const { toMillis } = require('../lib/time');
const { notify } = require('../lib/notify');
const { DOCS } = require('./ngoValidacion');

const router = express.Router();
router.use(requireAuth, requireAdmin);

const APP_URL = () => process.env.APP_URL || 'http://localhost:5173';
// Las otras ONG ya validadas con el CUIT de este pedido. No impide aprobar: el administrador lo ve y decide.
const SAME_CUIT = `(SELECT COALESCE(json_agg(json_build_object('id', o.id, 'name', o.nombre) ORDER BY o.nombre, o.id), '[]'::json)
  FROM ngo_validaciones ov JOIN ngos o ON o.id = ov.ngo_id
  WHERE ov.cuit = v.cuit AND ov.estado = 'aprobada' AND ov.ngo_id <> v.ngo_id)`;
const COLS = `v.id, v.ngo_id, v.cuit, v.personeria, v.estatuto_id, v.constancia_id, v.estado, v.motivo, v.revisado_at,
  v.created_at, v.updated_at, n.nombre AS ngo_name, n.cuit AS profile_cuit, n.user_id AS ngo_user_id, ${SAME_CUIT} AS same_cuit`;
const load = (id) => db.get(`SELECT ${COLS} FROM ngo_validaciones v JOIN ngos n ON n.id = v.ngo_id WHERE v.id=$1`, [id]);
const listItem = (v) => ({ id: v.id, ngo_id: v.ngo_id, ngo_name: v.ngo_name, profile_cuit: v.profile_cuit, same_cuit: v.same_cuit, ...fmtValidation(v) });

// ── GET /validaciones ────────────────────────────────────────────────────
router.get('/validaciones', async (req, res) => {
  try {
    const all = req.query.status === 'all';
    const rows = await db.all(
      `SELECT ${COLS} FROM ngo_validaciones v JOIN ngos n ON n.id = v.ngo_id
       ${all ? '' : `WHERE v.estado = 'en_revision'`}
       ORDER BY v.updated_at ASC`);
    res.json({ validations: rows.map(listItem) });
  } catch (err) {
    console.error('GET /admin/validaciones error:', err.message);
    res.status(500).json({ error: 'Error al obtener las validaciones' });
  }
});

// ── GET /validaciones/:id/documento/:tipo ────────────────────────────────
router.get('/validaciones/:id/documento/:tipo', async (req, res) => {
  try {
    const doc = fromTable(DOCS, req.params.tipo);
    const v = doc ? await load(req.params.id) : null;
    if (!v) return res.status(404).json({ error: 'Documento no encontrado' });
    const link = storage.pdfDownloadUrl(v[doc.col]);
    res.json({ url: link.url, expires_at: link.expiresAt });
  } catch (err) {
    console.error('GET /admin/validaciones/documento error:', forLog(err.message));
    res.status(500).json({ error: 'No pudimos abrir el documento' });
  }
});

/** Lo que manda la pantalla: cuándo se envió lo que está decidiendo y, si rechaza, el motivo; si aprueba, el nombre que
 *  mostraba. `{ reason, seen, ngoName }` o `{ error }`. */
function readDecision({ reason, submitted_at: submittedAt, ngo_name: ngoName }, approved) {
  if (!approved && (typeof reason !== 'string' || checkText(reason, { label: 'El motivo', min: 10, max: 500, required: true })))
    return { error: 'Escribí el motivo del rechazo (de 10 a 500 caracteres)' };
  const seen = typeof submittedAt === 'string' ? Date.parse(submittedAt) : Number.NaN;
  if (Number.isNaN(seen) || (approved && typeof ngoName !== 'string')) {
    return { error: 'Recargá la página para ver lo último que envió la ONG y volvé a decidir' };
  }
  return { reason: approved ? null : reason.trim(), seen, ngoName: approved ? ngoName : null };
}

/**
 * Guarda la decisión, si lo que se decide sigue siendo lo que mostraba la pantalla. Toma primero la fila de la ONG, como
 * PUT /ngos/me: un cambio de nombre a medio guardar se espera, y el que llega después ya la encuentra validada.
 */
const save = (v, adminId, { approved, reason, seen, ngoName }) => db.transaction(async (tx) => {
  await tx.get('SELECT id FROM ngos WHERE id=$1 FOR UPDATE', [v.ngo_id]);
  // La base guarda microsegundos; la lista, milisegundos.
  const { changes } = await tx.run(
    `UPDATE ngo_validaciones v SET estado=$1, motivo=$2, revisado_por=$3, revisado_at=$4, updated_at=CURRENT_TIMESTAMP
     FROM ngos n
     WHERE v.id=$5 AND n.id = v.ngo_id AND v.estado='en_revision' AND floor(extract(epoch FROM v.updated_at) * 1000) = $6
       AND ($1 = 'rechazada' OR (n.nombre = $7 AND COALESCE(n.cuit, '') IN ('', v.cuit)))`,
    [approved ? 'aprobada' : 'rechazada', reason, adminId, new Date().toISOString(), v.id, seen, ngoName]);
  return changes === 1;
});

async function whyNot(id, seen) {
  const now = await load(id);
  if (now?.estado !== 'en_revision') return 'Esa validación ya no está en revisión';
  return toMillis(now.updated_at) === seen
    ? 'La ONG cambió sus datos mientras la revisabas. Actualizá la lista.'
    : 'La ONG volvió a enviar los documentos. Revisá los nuevos antes de decidir.';
}

// Aprobar o rechazar: compare-and-swap, y después del cambio, el aviso.
async function decide(req, res, approved) {
  const where = `POST /admin/validaciones/${approved ? 'aprobar' : 'rechazar'}`;
  try {
    const decision = readDecision(req.body, approved);
    const { reason, error } = decision;
    if (error) return res.status(400).json({ error });
    const v = await load(req.params.id);
    if (!v) return res.status(404).json({ error: 'Validación no encontrada' });
    if (!(await save(v, req.user.id, { approved, ...decision }))) return res.status(409).json({ error: await whyNot(v.id, decision.seen) });

    // Después del cambio (regla 21): notificación y mail. Si fallan, la decisión ya quedó.
    try {
      await notify(v.ngo_user_id, approved ? 'ngo_validation_approved' : 'ngo_validation_rejected',
        approved ? 'Tu ONG está validada' : 'Revisamos la validación de tu ONG',
        approved ? 'Ya aparece con la insignia azul.' : `No pudimos validarla: ${reason}`,
        { ngo_id: v.ngo_id });
      const owner = await db.get('SELECT email FROM users WHERE id=$1', [v.ngo_user_id]);
      if (owner?.email) {
        await email.sendEmail({ to: owner.email, ...ngoValidationEmail({ ngoName: v.ngo_name, approved, reason, appUrl: APP_URL() }) });
      }
    } catch (err) {
      console.error(`${where}: no se pudo avisar a la ONG:`, forLog(err.message));
    }
    const saved = await load(v.id);
    res.json({ validation: listItem(saved) });
  } catch (err) {
    console.error(`${where} error:`, err);
    res.status(500).json({ error: 'Error al guardar la decisión' });
  }
}
router.post('/validaciones/:id/aprobar', (req, res) => decide(req, res, true));
router.post('/validaciones/:id/rechazar', (req, res) => decide(req, res, false));

module.exports = router;
