// src/routes/donaciones.js
//
// Donaciones a proyectos con Mercado Pago, Checkout Pro en modo prueba (PROJECT_ANALYSIS.md §170;
// BACKEND_ROADMAP_ANALYSIS.md §1.4; lib/payments.js en §169).
//
//   POST /api/donaciones  { project_id, amount }  → { donation_id, checkout_url }
//   applyPayment(paymentId, { expectDonationId? }) — la ÚNICA transición de una donación (la usan el webhook y la
//                                                    conciliación de la Etapa 8)
//
// Reglas:
//   - Montos en PESOS ENTEROS (100 a 500.000): `donaciones.monto` y `projects.recaudado` son REAL, que en Postgres es
//     float4 (~7 dígitos): con centavos, "lo pagado coincide con lo donado" fallaría por redondeo.
//   - La donación se inserta 'pendiente' EXPLÍCITO: el DEFAULT de la tabla es 'completada'.
//   - El estado SOLO cambia después de consultar el pago a Mercado Pago (payments.getPayment), nunca por el cuerpo de
//     un aviso ni por la URL de vuelta. Y solo `approved` lo cambia: un rechazo deja la donación pendiente, porque
//     Mercado Pago permite reintentar el pago con la misma preferencia.
//   - Acreditar = compare-and-swap 'pendiente' → 'completada' + `recaudado = recaudado + monto`, en UNA transacción
//     (regla 21). La notificación a la ONG va después del COMMIT.
//   - Cada pago aprobado tiene su fila: si la persona paga dos veces la misma donación, el segundo se registra en otra
//     (`donacion_original_id`), también suma y le avisa a la ONG de un posible pago doble.
//   - Devolución o contracargo perdido de un pago (§311): SU fila pasa de 'completada' a 'reembolsada' y `recaudado`
//     baja, también en una transacción. Un pago revertido no se vuelve a acreditar.
//
// `payments.*` se llama por propiedad (no desestructurado) para poder reemplazarlo en los tests.

const express = require('express');
const { randomUUID } = require('node:crypto');
const db = require('../db');
const payments = require('../lib/payments');
const sellerAccounts = require('../lib/sellerAccounts');
const { createLimiter, take } = require('../lib/rateLimit');
const { tooMany } = require('../lib/authCommon');
const { checkText } = require('../lib/inputs');
const { isUniqueViolation } = require('../lib/dbErrors');
const { waitForDeletions } = require('../lib/deletions');
const { requireAuth, requireRole } = require('../middleware/auth');
const { forLog } = require('../lib/logSafe');   // S5145: nada externo entra crudo a un log (§202)
const { notify } = require('../lib/notify');

const router = express.Router();

const MIN_AMOUNT = 100;
const MAX_AMOUNT = 500000;
const DONATIONS_PER_USER = createLimiter({ max: 10, windowMs: 60 * 60 * 1000 });   // sin límite, se llenaría de pendientes
const appUrl = () => process.env.APP_URL || 'http://localhost:5173';
const NGO_UNAVAILABLE = 'Esta ONG no puede recibir donaciones en este momento';
// Sin notification_url en la preferencia (§175): en producción, los avisos que disparaba no pasaban la firma y llegaban
// junto con IPN que no se pueden validar (§174). El aviso que vale es el del webhook configurado en el panel de Mercado
// Pago (Tus integraciones → Webhooks), y la conciliación de GET /:id cubre lo demás.

function amountError(amount) {
  if (typeof amount !== 'number' || !Number.isInteger(amount)) return 'El monto tiene que ser un número entero de pesos';
  if (amount < MIN_AMOUNT) return 'El monto mínimo es de $ 100';
  if (amount > MAX_AMOUNT) return 'El monto máximo es de $ 500.000';
  return null;
}

// ── POST /api/donaciones ───────────────────────────────────────────────────
router.post('/', requireAuth, requireRole('volunteer', 'company'), async (req, res) => {
  try {
    const { project_id: projectId, amount } = req.body || {};
    if (checkText(projectId, { label: 'El proyecto', max: 100, required: true })) {
      return res.status(400).json({ error: 'Falta el proyecto' });
    }
    const amountErr = amountError(amount);
    if (amountErr) return res.status(400).json({ error: amountErr });
    const { wait } = take([DONATIONS_PER_USER, req.user.id]);
    if (wait) return tooMany(res, wait, 'Hiciste muchas donaciones seguidas. Esperá un rato e intentá de nuevo.');

    const project = await db.get('SELECT id, ngo_id, titulo, status FROM projects WHERE id=$1', [projectId.trim()]);
    if (!project || project.status !== 'active') {
      return res.status(404).json({ error: 'Proyecto no encontrado o no recibe donaciones' });
    }

    // Marketplace (§217): se cobra con la cuenta de la ONG. Sin cuenta vinculada no recibe donaciones (decisión del
    // usuario); con la cuenta caída (requiere reconexión, o falta MP_TOKEN_KEY), tampoco por ahora.
    let seller;
    try {
      seller = await sellerAccounts.getValidToken(project.ngo_id);
    } catch (err) {
      if (err.code === 'not_linked') return res.status(409).json({ error: 'Esta ONG todavía no recibe donaciones' });
      if (err.code === 'needs_reconnect' || err.code === 'unavailable') return res.status(503).json({ error: NGO_UNAVAILABLE });
      throw err;
    }

    const id = randomUUID();   // regla 23: el id se genera acá y es el external_reference del pago
    await db.run(
      `INSERT INTO donaciones (id, user_id, project_id, ngo_id, monto, estado, moneda, cobrador_mp_user_id)
       VALUES ($1,$2,$3,$4,$5,'pendiente',$6,$7)`,
      [id, req.user.id, project.id, project.ngo_id, amount, payments.CURRENCY, seller.mpUserId]
    );

    let preference;
    try {
      preference = await payments.createPreference({
        donationId: id,
        title: `Donación: ${project.titulo}`.slice(0, 250),
        amount,
        successUrl: `${appUrl()}/donaciones/vuelta`,
        accessToken: seller.accessToken,
      });
    } catch (err) {
      console.error('POST /donaciones: no se pudo crear la preferencia:', forLog(err.message));
      await db.run(`UPDATE donaciones SET estado='fallida', external_status='preference_error' WHERE id=$1 AND estado='pendiente'`, [id])
        .catch((e) => console.error('POST /donaciones: no se pudo marcar fallida:', e.message));
      if (err?.code === 'unauthorized') {   // Mercado Pago ya no acepta el token de la ONG
        await sellerAccounts.markNeedsReconnect(project.ngo_id, seller.version)
          .catch((e) => console.error('POST /donaciones: no se pudo marcar la cuenta:', e.message));
        return res.status(503).json({ error: NGO_UNAVAILABLE });
      }
      return res.status(502).json({ error: 'No pudimos iniciar el pago. Probá de nuevo en un momento.' });
    }

    await db.run('UPDATE donaciones SET external_id=$1 WHERE id=$2', [preference.preferenceId, id]);
    res.status(201).json({ donation_id: id, checkout_url: preference.checkoutUrl });
  } catch (err) {
    console.error('POST /donaciones error:', err);
    res.status(500).json({ error: 'Error al iniciar la donación' });
  }
});

// Avisa a la ONG del voluntariado, si todavía existe. Va después del COMMIT (regla 21): si falla, lo que ya pasó con la
// donación queda. `message(titulo)` → { type, title, body }.
async function notifyNgo(projectId, donationId, message) {
  if (!projectId) return;
  try {
    const ngo = await db.get(
      'SELECT n.user_id, p.titulo FROM projects p JOIN ngos n ON n.id = p.ngo_id WHERE p.id=$1', [projectId]);
    if (!ngo) return;
    const { type, title, body } = message(ngo.titulo);
    await notify(ngo.user_id, type, title, body, { project_id: projectId, donation_id: donationId });
  } catch (err) {
    console.error('donaciones: no se pudo avisar a la ONG:', err.message);
  }
}

/** Va primero en la transacción de un pago, antes de escribir nada: toma lo que un borrado también toca (lib/deletions) y después
 *  la donación. Con ella tomada, los avisos de una misma donación pasan de a uno: el que llega después ve lo que dejó el
 *  anterior, y la fila de otro pago, que apunta a la donación, no queda esperando a quien la espera a ella. */
async function takeDonation(tx, d) {
  await waitForDeletions(tx, d);
  await tx.get('SELECT 1 AS x FROM donaciones WHERE id=$1 FOR UPDATE', [d.id]);
}

// ── Devoluciones y contracargos (§311) ─────────────────────────────────────
// Revierte un pago acreditado si Mercado Pago lo informa devuelto (`refunded`, devolución total) o con un contracargo
// perdido (`charged_back`, salvo `in_process`: en disputa, la plata queda retenida; y `reimbursed`: lo ganó la ONG).
// Un detalle desconocido se trata como perdido. La devolución parcial (el pago sigue `approved`) no se trata. Una vez
// 'reembolsada', la fila no se vuelve a acreditar.
const CHARGEBACK_NOT_LOST = new Set(['in_process', 'reimbursed']);
const isReversal = (p) => p.status === 'refunded' || (p.status === 'charged_back' && !CHARGEBACK_NOT_LOST.has(p.statusDetail));

// Compare-and-swap 'completada' → 'reembolsada' en la fila que acreditó ESTE pago (la donación, o la de un pago de más)
// + `recaudado` baja sin quedar negativo, en UNA transacción (regla 21). Devuelve el id de la fila, o null si no revirtió
// nada: sobre una donación pendiente sigue el camino de un pago no aprobado.
async function reversePayment(d, p) {
  const monto = Number(d.monto);
  const reversedId = await db.transaction(async (tx) => {
    await takeDonation(tx, d);
    const upd = await tx.run(
      `UPDATE donaciones SET estado='reembolsada', external_status=$1
       WHERE external_payment_id=$2 AND estado='completada' AND (id=$3 OR donacion_original_id=$3)
       RETURNING id`,
      [p.status, p.id, d.id]
    );
    if (upd.changes !== 1) return null;
    if (d.project_id) {
      await tx.run(
        `UPDATE projects SET recaudado = CASE WHEN COALESCE(recaudado, 0) > $1 THEN recaudado - $1 ELSE 0 END WHERE id=$2`,
        [monto, d.project_id]
      );
    }
    return upd.lastID;
  });
  if (!reversedId) return null;

  const why = p.status === 'refunded' ? 'se devolvió' : 'tuvo un contracargo';
  await notifyNgo(d.project_id, reversedId, (titulo) => ({
    type: 'donation_reversed',
    title: 'Se revirtió una donación',
    body: `Una donación de $${monto.toLocaleString('es-AR')} a "${titulo}" ${why} y ya no suma a lo recaudado`,
  }));
  return reversedId;
}

// ── Acreditar ──────────────────────────────────────────────────────────────
// Un pago aprobado se acredita una sola vez, en UNA transacción (regla 21) con lo que suma a `recaudado`: en la donación,
// si seguía pendiente (compare-and-swap); si otro pago ya la había tomado, en una fila aparte. De dos avisos del mismo
// pago a la vez, el segundo espera al primero y ve que ya está. El índice único de `external_payment_id` es la última defensa.
// Devuelve { result: 'credited' | 'credited_extra' | 'already', donationId, double }.
async function creditPayment(d, p) {
  try {
    return await db.transaction(async (tx) => {
      await takeDonation(tx, d);
      const upd = await tx.run(
        `UPDATE donaciones SET estado='completada', external_payment_id=$1, external_status='approved'
         WHERE id=$2 AND estado='pendiente'`,
        [p.id, d.id]
      );
      const outcome = upd.changes === 1
        ? { result: 'credited', donationId: d.id, double: false }
        : await addExtraPayment(tx, d, p);
      if (outcome.result !== 'already' && d.project_id) {
        await tx.run('UPDATE projects SET recaudado = COALESCE(recaudado, 0) + $1 WHERE id=$2', [Number(d.monto), d.project_id]);
      }
      return outcome;
    });
  } catch (err) {
    if (isUniqueViolation(err)) return { result: 'already', donationId: d.id };
    throw err;
  }
}

// El pago llegó a una donación que ya no está pendiente. Si no es ninguno de los que ya tiene, va en una fila propia, así
// se puede devolver sin tocar los otros. `double`: la ONG tiene, además, la plata de otro pago de la misma donación.
async function addExtraPayment(tx, d, p) {
  const rows = await tx.all('SELECT external_payment_id, estado FROM donaciones WHERE id=$1 OR donacion_original_id=$1', [d.id]);
  if (rows.some((r) => r.external_payment_id === p.id)) return { result: 'already', donationId: d.id };
  const id = randomUUID();
  await tx.run(
    `INSERT INTO donaciones (id, user_id, project_id, ngo_id, monto, moneda, estado, external_id, external_payment_id,
                             external_status, cobrador_mp_user_id, donacion_original_id)
     SELECT $1, user_id, project_id, ngo_id, monto, moneda, 'completada', external_id, $2, 'approved', cobrador_mp_user_id, id
     FROM donaciones WHERE id=$3`,
    [id, p.id, d.id]
  );
  return { result: 'credited_extra', donationId: id, double: rows.some((r) => r.estado === 'completada') };
}

const creditNotice = (monto, double) => (titulo) => {
  const amount = `$${monto.toLocaleString('es-AR')}`;
  if (!double) return { type: 'donation_received', title: 'Recibiste una donación', body: `Donaron ${amount} a "${titulo}"` };
  return {
    type: 'donation_received',
    title: 'Posible pago doble',
    body: `Entró otro pago de ${amount} por una donación a "${titulo}" que ya estaba paga. Si fue un error, devolvelo desde Mercado Pago.`,
  };
};

// ── applyPayment ───────────────────────────────────────────────────────────
// Consulta el pago a Mercado Pago y, si corresponde, acredita la donación. Devuelve { result, donationId? }:
//   credited | credited_extra (otro pago de la misma donación) | reversed (§311) | already | amount_mismatch |
//   not_approved | mismatch | unknown_donation | ignored.
// Si Mercado Pago falla al consultar, o la base a mitad de la transacción, LANZA: el que llama decide (el webhook
// responde 5xx para que Mercado Pago reintente).
// Marketplace (§217): `accessToken`/`mpUserId` son los de la cuenta con la que se consulta (sin ellos, la de la
// aplicación). El pago solo vale para una donación cobrada con ESA cuenta (`cobrador_mp_user_id`; NULL = la de la
// aplicación): si no, 'mismatch' sin tocar nada.
async function applyPayment(paymentId, { expectDonationId, accessToken, mpUserId = null } = {}) {
  const p = await payments.getPayment(paymentId, { accessToken });
  const ref = p.externalReference;
  if (!ref) return { result: 'ignored' };
  if (expectDonationId && ref !== expectDonationId) return { result: 'mismatch' };

  const d = await db.get('SELECT id, user_id, project_id, ngo_id, monto, moneda, cobrador_mp_user_id FROM donaciones WHERE id=$1', [ref]);
  if (!d) return { result: 'unknown_donation' };
  if ((d.cobrador_mp_user_id ?? null) !== (mpUserId ?? null)) {
    console.error(`applyPayment: el pago ${forLog(p.id)} se leyó con otra cuenta que la que cobró la donación ${d.id}`);
    return { result: 'mismatch', donationId: d.id };
  }

  if (isReversal(p)) {
    const donationId = await reversePayment(d, p);
    if (donationId) return { result: 'reversed', donationId };
  }

  if (p.status !== 'approved') {
    // No cambia el estado: el comprador puede volver a intentar con la misma preferencia. Solo se anota qué dijo MP
    // (y nunca sobre una donación ya completada).
    await db.run(`UPDATE donaciones SET external_status=$1 WHERE id=$2 AND estado='pendiente'`, [p.status, d.id]);
    return { result: 'not_approved', donationId: d.id };
  }

  const monto = Number(d.monto);
  if (p.currency !== (d.moneda || payments.CURRENCY) || p.amount === null || Math.abs(p.amount - monto) > 0.001) {
    console.error(`applyPayment: el pago ${forLog(p.id)} no coincide con la donación ${d.id} (pagó ${forLog(p.amount)} ${forLog(p.currency)}, esperaba ${monto} ${d.moneda})`);
    return { result: 'amount_mismatch', donationId: d.id };
  }

  const { result, donationId, double } = await creditPayment(d, p);
  if (result !== 'already') await notifyNgo(d.project_id, donationId, creditNotice(monto, double));
  return { result, donationId };
}

/** Un id de Mercado Pago (solo dígitos) como texto, o null. El cuerpo de un aviso puede traer cualquier cosa. */
const mpId = (v) => ((typeof v === 'string' || typeof v === 'number') && /^\d{1,20}$/.test(String(v)) ? String(v) : null);

// ── POST /api/donaciones/webhook — aviso de Mercado Pago (§171) ────────────
// Público: Mercado Pago no manda sesión. Formatos (doc oficial de notificaciones):
//   - webhook: `?type=payment&data.id=<id>` + headers `x-signature`/`x-request-id` → se verifica la firma (el id que se
//     usa es el de la QUERY, que es lo firmado; nunca el del cuerpo) y se llama a applyPayment;
//   - contracargo (§311): `?type=topic_chargebacks_wh&data.id=<id del contracargo>` (o `chargebacks`), misma firma;
//     se consulta el contracargo y applyPayment repasa cada pago afectado;
//   - desvinculación (§313): `?type=mp-connect`, misma firma (puede venir sin data.id); ver handleMpConnect;
//   - IPN: `?topic=payment&id=<id>`. Según la doc, no se puede validar con la clave: se responde 200 y no se procesa
//     (la acreditación llega por el webhook o por la conciliación de GET /:id).
// Respuestas: 200 si se procesó o no hay nada que hacer; 401 firma inválida; 500 si falló Mercado Pago o la base, para
// que Mercado Pago reintente (lo hace cada 15 minutos). applyPayment es idempotente: un reintento no suma dos veces.
router.post('/webhook', async (req, res) => {
  let what = 'sin identificar';
  try {
    const q = req.query || {};
    // Una línea por aviso (§173): sin esto no había forma de saber en producción si un aviso llegó y salió bien. Nunca
    // se loguean la firma, los headers ni el secreto.
    if (q.topic !== undefined && q.type === undefined) {   // IPN: sin firma posible
      console.log(`[donaciones] aviso IPN ignorado (topic=${forLog(q.topic, 40)})`);
      return res.json({ received: true });
    }

    const dataId = typeof q['data.id'] === 'string' ? q['data.id'].trim() : '';
    const valid = payments.verifyWebhookSignature({
      xSignature: req.get('x-signature'), xRequestId: req.get('x-request-id'), dataId,
    });
    if (!valid) {
      // Diagnóstico (§175): solo datos que no son secretos, y solo si tienen la forma esperada (números o booleanos).
      const tsMatch = /(?:^|,)\s*ts=(\d{1,20})\s*(?:,|$)/i.exec(req.get('x-signature') || '');
      const body = req.body || {};
      // §288 (S5145): constantes, no String(body.live_mode): Sonar seguía el valor del cuerpo a través de String().
      const liveMode = body.live_mode === true ? 'true' : body.live_mode === false ? 'false' : '?';
      const userId = mpId(body.user_id) ?? '?';
      // §287 (S5145): un id de pago es solo dígitos; cualquier otra cosa no se escribe (como user_id).
      const safeDataId = /^\d{1,20}$/.test(dataId) ? dataId : '?';
      console.warn(`[donaciones] aviso con firma inválida (data.id=${safeDataId}; request-id: ${req.get('x-request-id') ? 'sí' : 'no'}; `
        + `ts=${tsMatch ? forLog(tsMatch[1]) : '?'}; live_mode=${liveMode}; user_id=${forLog(userId)})`);   // ya son solo dígitos; forLog para que todo valor externo pase por el mismo lugar (S5145)
      return res.status(401).json({ error: 'Firma inválida' });
    }
    // §311: contracargos. La guía de Checkout Pro nombra el tópico `topic_chargebacks_wh`; `chargebacks` es el nombre
    // viejo. data.id es el id del contracargo (lo firmado): se consulta y se repasa cada pago con applyPayment.
    const isChargeback = q.type === 'topic_chargebacks_wh' || q.type === 'chargebacks';
    if (q.type === 'mp-connect') return await handleMpConnect(req, res, dataId);
    if (q.type !== 'payment' && !isChargeback) {   // merchant_order, …: no se usan
      console.log(`[donaciones] aviso de tipo ${forLog(q.type, 40)} ignorado`);
      return res.json({ received: true });
    }
    if (!dataId) return res.status(400).json({ error: isChargeback ? 'Falta el id del contracargo' : 'Falta el id del pago' });
    what = isChargeback ? `contracargo ${forLog(dataId, 40)}` : `pago ${forLog(dataId, 40)}`;

    // Marketplace (§217): `user_id` (el vendedor) viene en el cuerpo, que NO está firmado: solo elige con qué token
    // consultar. applyPayment exige además que la donación se haya cobrado con esa misma cuenta.
    const sellerId = mpId(req.body?.user_id);
    const ngoId = sellerId ? await sellerAccounts.findNgoByMpUser(sellerId) : null;
    const seller = ngoId ? await sellerAccounts.getValidToken(ngoId) : null;   // si la cuenta cayó, lanza → 500 y reintento
    const account = seller ? { accessToken: seller.accessToken, mpUserId: seller.mpUserId } : {};
    if (isChargeback) {
      const cb = await payments.getChargeback(dataId, { accessToken: account.accessToken });
      const results = [];
      for (const paymentId of cb.paymentIds) {
        const { result } = await applyPayment(paymentId, account);
        results.push(`${paymentId} ${result}`);
      }
      console.log(`[donaciones] aviso del ${what}: ${results.length ? results.join(', ') : 'sin pagos'}`);
    } else {
      const { result } = await applyPayment(dataId, account);
      console.log(`[donaciones] aviso del ${what}: ${result}`);
    }
    res.json({ received: true });
  } catch (err) {
    if (err?.code === 'not_found') {   // reintentar no lo va a encontrar
      console.log(`[donaciones] aviso del ${what}: Mercado Pago no lo encuentra`);
      return res.json({ received: true });
    }
    console.error('POST /donaciones/webhook: no se pudo procesar el aviso:', forLog(err.message));
    return res.status(500).json({ error: 'No pudimos procesar el aviso' });
  }
});

// §313: aviso `mp-connect` (una ONG vinculó o desvinculó la aplicación). Ya pasó la firma. La documentación no
// muestra su formato: se juntan los ids de vendedor posibles (data.id de la query, que es lo firmado, y user_id del
// cuerpo, que no lo está), y por cada uno que sea de una ONG vinculada se le pregunta a Mercado Pago si su token sigue
// valiendo (sellerAccounts.checkRevoked). El aviso solo dispara la verificación: uno falso no corta nada.
async function handleMpConnect(req, res, dataId) {
  try {
    const ids = new Set([dataId, req.body?.user_id].map(mpId).filter(Boolean));
    for (const mpUserId of ids) {
      const ngoId = await sellerAccounts.findNgoByMpUser(mpUserId);
      if (!ngoId) continue;
      const result = await sellerAccounts.checkRevoked(ngoId);
      console.log(`[donaciones] aviso mp-connect del vendedor ${mpUserId} (ONG ${ngoId}): ${result}`);
    }
  } catch (err) {
    console.error('POST /donaciones/webhook: no se pudo procesar el aviso mp-connect:', forLog(err.message));
    return res.status(500).json({ error: 'No pudimos procesar el aviso' });
  }
  res.json({ received: true });
}

// ── GET /api/donaciones/:id?payment_id=… — estado y conciliación (§171) ────
// Solo quien donó (otra persona → 404, igual que si no existiera). Con `payment_id` (Mercado Pago lo agrega a la URL de
// vuelta) el estado es el de ESE pago. Si todavía no está registrado se le pregunta a Mercado Pago, aunque otro pago ya
// haya completado la donación, y applyPayment comprueba que sea de ESTA. Cubre el aviso perdido (la API gratuita de
// Render se duerme). Nunca se usa el `status` de la URL.
const STATUS_EN = { pendiente: 'pending', completada: 'completed', fallida: 'failed', reembolsada: 'refunded' };
router.get('/:id', requireAuth, async (req, res) => {
  try {
    const { payment_id: raw } = req.query;
    const paymentId = typeof raw === 'string' && /^\d{1,30}$/.test(raw) ? raw : null;
    const load = () => db.get(
      `SELECT d.id, COALESCE(pago.estado, d.estado) AS estado, pago.id AS pago_id, d.monto, d.moneda, d.project_id,
              d.cobrador_mp_user_id, p.titulo AS project_title
       FROM donaciones d
       LEFT JOIN projects p ON p.id = d.project_id
       LEFT JOIN donaciones pago ON pago.external_payment_id = $3 AND (pago.id = d.id OR pago.donacion_original_id = d.id)
       WHERE d.id = $1 AND d.user_id = $2`,
      [req.params.id, req.user.id, paymentId]
    );
    let d = await load();
    if (d && paymentId && !d.pago_id) {
      await reconcile(d, paymentId);
      d = await load();   // si en el medio borró su cuenta, la donación quedó sin dueña y ya no aparece
    }
    if (!d) return res.status(404).json({ error: 'Donación no encontrada' });
    res.json({
      donation: {
        id: d.id,
        status: STATUS_EN[d.estado] ?? d.estado,
        amount: Number(d.monto),
        currency: d.moneda || payments.CURRENCY,
        project_id: d.project_id,
        project_title: d.project_title ?? null,
      },
    });
  } catch (err) {
    console.error('GET /donaciones/:id error:', err);
    res.status(500).json({ error: 'Error al obtener la donación' });
  }
});

// Consulta un pago con la cuenta que cobró la donación (§217): la de la ONG, o la de la aplicación si es de antes. Si la
// ONG desvinculó la cuenta, ya no se puede. Nunca lanza: si no se pudo, se responde el estado que ya había.
async function reconcile(d, paymentId) {
  try {
    let account = null;
    if (d.cobrador_mp_user_id) {
      const ngoId = await sellerAccounts.findNgoByMpUser(d.cobrador_mp_user_id);
      const seller = ngoId ? await sellerAccounts.getValidToken(ngoId) : null;
      if (seller) account = { accessToken: seller.accessToken, mpUserId: seller.mpUserId };
    } else if (payments.isConfigured()) {
      account = {};
    }
    const { result } = account
      ? await applyPayment(paymentId, { expectDonationId: d.id, ...account })
      : { result: 'sin cuenta para consultar' };
    console.log(`[donaciones] conciliación del pago ${paymentId} (donación ${d.id}): ${result}`);
  } catch (err) {
    console.error('GET /donaciones/:id: no se pudo conciliar:', forLog(err.message));
  }
}

module.exports = router;
module.exports.applyPayment = applyPayment;   // mismo patrón de exports que projects.js
module.exports.amountError = amountError;     // para los tests unitarios de clases y límites (§199)
module.exports.donationLimiter = DONATIONS_PER_USER;   // los tests de §217 donan más de 10 veces con la misma usuaria
