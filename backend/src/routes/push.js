// src/routes/push.js — activar y desactivar las notificaciones push de un dispositivo (PWA, §365). Ver lib/push.js.
const express = require('express');
const { requireAuth } = require('../middleware/auth');
const push = require('../lib/push');

const router = express.Router();

// ── GET /api/push/key ─────────────────────────────────────────────────────
// La clave pública VAPID (no es secreta). null: el servidor no tiene push y el frontend no ofrece la opción.
router.get('/key', (_, res) => res.json({ key: push.isConfigured() ? push.publicKey() : null }));

// ── POST /api/push/subscriptions ──────────────────────────────────────────
// Cuerpo: PushSubscription.toJSON() del navegador.
router.post('/subscriptions', requireAuth, async (req, res) => {
  try {
    if (!push.isConfigured()) return res.status(503).json({ error: 'Las notificaciones en el celular no están disponibles.' });
    const device = push.parseSubscription(req.body);
    if (!device) return res.status(400).json({ error: 'No pudimos reconocer este dispositivo. Probá de nuevo.' });
    await push.saveDevice(req.user.id, device);
    res.status(201).json({ message: 'Notificaciones activadas' });
  } catch (err) {
    console.error('POST /push/subscriptions error:', err.message);
    res.status(500).json({ error: 'No pudimos activar las notificaciones. Probá de nuevo.' });
  }
});

// ── DELETE /api/push/subscriptions ────────────────────────────────────────
// Solo borra si es de quien lo pide; si no existe, también 200 (ya está desactivado).
router.delete('/subscriptions', requireAuth, async (req, res) => {
  try {
    const endpoint = req.body?.endpoint;
    if (typeof endpoint !== 'string' || !endpoint) return res.status(400).json({ error: 'Falta el dispositivo' });
    await push.removeDevice(req.user.id, endpoint);
    res.json({ message: 'Notificaciones desactivadas' });
  } catch (err) {
    console.error('DELETE /push/subscriptions error:', err.message);
    res.status(500).json({ error: 'No pudimos desactivar las notificaciones. Probá de nuevo.' });
  }
});

module.exports = router;
