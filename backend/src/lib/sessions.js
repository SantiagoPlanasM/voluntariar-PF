// src/lib/sessions.js — cerrar las sesiones de una cuenta (PROJECT_ANALYSIS.md §358).
//
// Los JWT no se guardan en ningún lado: para cerrar sesiones, `users.sesiones_desde` (ms, BIGINT; NULL = nunca se
// cerraron) marca desde cuándo valen. Un token emitido antes no sirve más (requireAuth, optionalAuth y el WebSocket).
// Se cierran al vincular Google a una cuenta con contraseña, al cambiar la contraseña, al recuperarla y al borrar la cuenta.
// Los tokens llevan `iat_ms` (signToken); los de antes de §358 solo traen `iat` (segundos) y se comparan con ese.

const db = require('../db');
const push = require('./push');

/** Cuándo se emitió el token, en ms. */
const issuedAt = (payload) => Number(payload.iat_ms) || (Number(payload.iat) || 0) * 1000;

/**
 * La sesión de un token (payload ya verificado): el mismo payload con el nombre de hoy, porque el del token es el del día
 * en que se entró. Devuelve null si la cuenta ya no existe o si el token es de antes del último cierre de sesiones.
 */
async function currentSession(payload) {
  const row = await db.get('SELECT name, sesiones_desde FROM users WHERE id=$1', [payload.id]);
  if (!row) return null;
  const desde = Number(row.sesiones_desde) || 0;   // BIGINT llega como string en Postgres; NULL → 0, nunca cerrada
  return issuedAt(payload) < desde ? null : { ...payload, name: row.name };
}

/**
 * Después de guardar `sesiones_desde` o de borrar la cuenta: corta sus WebSocket ya abiertos (el socket solo se
 * autentica al conectar, y todos los abiertos son de un token de antes) y saca sus dispositivos con push (§365): el de un
 * intruso seguiría recibiendo. El que sigue con sesión se vuelve a anotar solo (syncPush del frontend). No rechaza: el
 * cambio ya está hecho. Se pide ws acá adentro: ws/index.js usa este archivo.
 */
async function closeLiveChannels(userId) {
  require('../ws').closeUserSockets(userId);
  try { await push.removeAllDevices(userId); } catch (err) { console.error('closeLiveChannels error:', err.message); }
}

module.exports = { currentSession, closeLiveChannels };
