// src/lib/sessions.js — cerrar las sesiones de una cuenta (PROJECT_ANALYSIS.md §358).
//
// Los JWT no se guardan en ningún lado: para cerrar sesiones, `users.sesiones_desde` (ms, BIGINT; NULL = nunca se
// cerraron) marca desde cuándo valen. Un token emitido antes no sirve más (requireAuth, optionalAuth y el WebSocket).
// Se cierran al vincular Google a una cuenta con contraseña, al cambiar la contraseña y al recuperarla.
// Los tokens llevan `iat_ms` (signToken); los de antes de §358 solo traen `iat` (segundos) y se comparan con ese.

const db = require('../db');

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
 * conectar, y todos los abiertos son de un token de antes). Se pide el módulo acá adentro: ws/index.js usa este archivo.
 */
function closeOpenSockets(userId) {
  require('../ws').closeUserSockets(userId);
}

module.exports = { isSessionClosed, closeOpenSockets };
