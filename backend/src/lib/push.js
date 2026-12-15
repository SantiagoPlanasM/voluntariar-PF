// src/lib/push.js — notificaciones push a los celulares y navegadores que las activaron (PWA, §365).
//
// Cada dispositivo es una fila de `push_subscriptions`: la URL (`endpoint`) del servicio de push de su navegador y las
// dos claves con las que se cifra el mensaje (el servicio no puede leerlo). El servidor firma con sus claves VAPID.
// Sin VAPID_PUBLIC_KEY y VAPID_PRIVATE_KEY no se manda nada y el frontend no ofrece la opción.
//
// Lo usa notify() (lib/notify.js), después de guardar la notificación y sin esperarlo: un push que no sale no frena nada.
const { randomUUID } = require('node:crypto');
const db = require('../db');
const { forLog } = require('./logSafe');

const MAX_DEVICES = 10;
const MAX_ENDPOINT = 1000;
const TTL_SECONDS = 24 * 60 * 60;   // si el celular está apagado, el servicio de push lo guarda un día
const TIMEOUT_MS = 10_000;

// El servidor le pega a `endpoint`, que lo manda el cliente: sin esta lista sería un SSRF. Chrome, Edge y Android usan
// fcm.googleapis.com; Firefox, Mozilla; Safari, Apple; Edge en Windows, WNS. Los que empiezan con punto: un subdominio.
const PUSH_HOSTS = ['fcm.googleapis.com', '.push.services.mozilla.com', '.push.apple.com', '.notify.windows.com'];

// `send` se llama por propiedad para reemplazarlo en los tests (nunca mandan nada). web-push 4 es ESM: import().
const transport = {
  send: async (...args) => (await import('web-push')).sendNotification(...args),
};

const publicKey = () => process.env.VAPID_PUBLIC_KEY || '';
const isConfigured = () => Boolean(publicKey() && process.env.VAPID_PRIVATE_KEY);
const describePushConfig = () => (isConfigured() ? 'configuradas' : 'sin configurar (faltan VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY)');

// El contacto que exige VAPID: el sitio. Tiene que ser https (en local, APP_URL es http://localhost).
function subject() {
  const url = process.env.VAPID_SUBJECT || process.env.APP_URL || '';
  return /^(https:\/\/|mailto:)/.test(url) ? url : 'https://localhost';
}

function isPushEndpoint(value) {
  if (typeof value !== 'string' || value.length > MAX_ENDPOINT) return false;
  let url;
  try { url = new URL(value); } catch { return false; }
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return false;
  return PUSH_HOSTS.some((h) => (h.startsWith('.') ? url.hostname.endsWith(h) : url.hostname === h));
}

/** Clave en base64url que decodifica a exactamente `bytes` bytes. */
const isKey = (value, bytes) =>
  typeof value === 'string' && /^[\w-]+$/.test(value) && Buffer.from(value, 'base64url').length === bytes;

/** El cuerpo de PushSubscription.toJSON() → { endpoint, p256dh, auth }, o null si no es válido. */
function parseSubscription(body) {
  const { endpoint, keys } = body || {};
  if (!isPushEndpoint(endpoint) || !isKey(keys?.p256dh, 65) || !isKey(keys?.auth, 16)) return null;
  return { endpoint, p256dh: keys.p256dh, auth: keys.auth };
}

/** Anota el dispositivo. Si ya estaba (aunque fuera de otra cuenta), queda a nombre de `userId` con las claves nuevas. */
async function saveDevice(userId, { endpoint, p256dh, auth }) {
  await db.run(
    `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`,
    [randomUUID(), userId, endpoint, p256dh, auth]);
  // Los que pasan del máximo, del más viejo al más nuevo; el que se acaba de anotar se queda siempre.
  await db.run(
    `DELETE FROM push_subscriptions WHERE user_id=$1 AND endpoint <> $2 AND id NOT IN (
       SELECT id FROM push_subscriptions WHERE user_id=$1 AND endpoint <> $2 ORDER BY created_at DESC, id LIMIT ${MAX_DEVICES - 1})`,
    [userId, endpoint]);
}

const removeDevice = (userId, endpoint) =>
  db.run('DELETE FROM push_subscriptions WHERE user_id=$1 AND endpoint=$2', [userId, endpoint]);

/** §358: al cerrar las sesiones de una cuenta, ningún dispositivo de antes sigue recibiendo. */
const removeAllDevices = (userId) => db.run('DELETE FROM push_subscriptions WHERE user_id=$1', [userId]);

const cut = (text, max) => {
  const s = String(text ?? '');
  return s.length > max ? `${s.slice(0, max)}…` : s;
};

/** Manda { title, body } a todos los dispositivos de `userId`. No rechaza por un envío que falla. */
async function sendPush(userId, { title, body }) {
  if (!isConfigured()) return;
  const devices = await db.all(
    `SELECT s.id, s.endpoint, s.p256dh, s.auth, u.role FROM push_subscriptions s JOIN users u ON u.id = s.user_id
     WHERE s.user_id=$1`, [userId]);
  if (devices.length === 0) return;
  // La ONG tiene su propia pantalla de notificaciones, dentro del panel (§173).
  const url = devices[0].role === 'ngo' ? '/ngo/notifications' : '/notifications';
  const payload = JSON.stringify({ title: cut(title, 120), body: cut(body, 300), url });
  const options = {
    vapidDetails: { subject: subject(), publicKey: publicKey(), privateKey: process.env.VAPID_PRIVATE_KEY },
    TTL: TTL_SECONDS,
    timeout: TIMEOUT_MS,
  };
  await Promise.all(devices.map(async (d) => {
    try {
      await transport.send({ endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } }, payload, options);
    } catch (err) {
      // 404/410: la persona lo desactivó o desinstaló la app. El endpoint no va al log: identifica al dispositivo.
      if (err.statusCode === 404 || err.statusCode === 410) await db.run('DELETE FROM push_subscriptions WHERE id=$1', [d.id]);
      else console.error('push: no se pudo mandar:', err.statusCode ?? forLog(err.code ?? err.name));
    }
  }));
}

module.exports = {
  transport, publicKey, isConfigured, describePushConfig, parseSubscription, saveDevice, removeDevice, removeAllDevices, sendPush,
};
