// src/lib/sessions.js — cerrar las sesiones de una cuenta (PROJECT_ANALYSIS.md §358).
//
// Los JWT no se guardan en ningún lado: para cerrar sesiones, `users.sesiones_desde` (ms, BIGINT; NULL = nunca se
// cerraron) marca desde cuándo valen. Un token emitido antes no sirve más (requireAuth, optionalAuth y el WebSocket).
// Se cierran al vincular Google a una cuenta con contraseña, al cambiar la contraseña y al recuperarla.
// Los tokens llevan `iat_ms` (signToken); los de antes de §358 solo traen `iat` (segundos) y se comparan con ese.

const db = require('../db');
const push = require('./push');

/** Cuándo se emitió el token, en ms. */
const issuedAt = (payload) => Number(payload.iat_ms) || (Number(payload.iat) || 0) * 1000;

/** ¿Este token (payload ya verificado) es de antes del último cierre de sesiones de su cuenta? */
async function isSessionClosed(payload) {
  const row = await db.get('SELECT sesiones_desde FROM users WHERE id=$1', [payload.id]);
  const desde = Number(row?.sesiones_desde) || 0;   // BIGINT llega como string en Postgres; NULL → 0, nunca cerrada
  return issuedAt(payload) < desde;
}

/**
 * Después de guardar `sesiones_desde`: corta los WebSocket ya abiertos de la cuenta (el socket solo se autentica al
 * conectar, y todos los abiertos son de un token de antes) y saca sus dispositivos con push (§365): el de un intruso
 * seguiría recibiendo. El que sigue con sesión se vuelve a anotar solo (syncPush del frontend). No rechaza: la
 * contraseña ya cambió. Se pide ws acá adentro: ws/index.js usa este archivo.
 */
async function closeLiveChannels(userId) {
  require('../ws').closeUserSockets(userId);
  try { await push.removeAllDevices(userId); } catch (err) { console.error('closeLiveChannels error:', err.message); }
}

module.exports = { isSessionClosed, closeLiveChannels };
