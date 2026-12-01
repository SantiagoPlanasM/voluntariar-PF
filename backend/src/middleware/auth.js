// src/middleware/auth.js
const jwt = require('jsonwebtoken');

const { resolveJwtSecret } = require('../lib/jwtSecret');
const { isSessionClosed } = require('../lib/sessions');

const SESSION_CLOSED = 'Tu sesión se cerró. Volvé a entrar.';

// Obligatoria en producción: si falta, el servidor no arranca (§94). Antes tenía un default inseguro.
const JWT_SECRET = resolveJwtSecret();

/**
 * Middleware de autenticación obligatoria.
 * Coloca req.user con { id, email, role, name } si el token es válido.
 */
async function requireAuth(req, res, next) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Token requerido' });
  }

  let payload;
  try {
    payload = jwt.verify(header.slice(7), JWT_SECRET);
  } catch (err) {
    return res.status(401).json({ error: 'Token inválido o expirado' });
  }
  try {
    // §358: un token de antes del último cierre de sesiones de la cuenta no sirve más.
    if (await isSessionClosed(payload)) return res.status(401).json({ error: SESSION_CLOSED });
  } catch (err) {
    console.error('requireAuth error:', err.message);
    return res.status(500).json({ error: 'Error interno' });
  }
  req.user = payload;
  next();
}

/**
 * Middleware de autenticación opcional.
 * Si hay token válido (y su sesión no se cerró, §358) pone req.user; si no, sigue sin req.user.
 */
async function optionalAuth(req, res, next) {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    try {
      const payload = jwt.verify(header.slice(7), JWT_SECRET);
      if (!(await isSessionClosed(payload))) req.user = payload;
    } catch (_) {}
  }
  next();
}

/**
 * Middleware de autorización por rol.
 * Uso: requireRole('ngo') o requireRole(['ngo', 'company'])
 */
function requireRole(...roles) {
  const allowed = roles.flat();
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'No autenticado' });
    if (!allowed.includes(req.user.role)) {
      return res.status(403).json({ error: `Requiere rol: ${allowed.join(' o ')}` });
    }
    next();
  };
}

/**
 * `via: 'google'` queda en el token si la sesión empezó con Google (mail verificado por Google). Lo exige isAdmin
 * (lib/ngoValidation.js): el registro con contraseña no verifica el mail.
 */
function signToken(user, { via } = {}) {
  return jwt.sign(
    // iat_ms: cuándo se emitió, en ms, para compararlo con users.sesiones_desde (§358; iat es en segundos).
    { id: user.id, email: user.email, role: user.role, name: user.name, iat_ms: Date.now(), ...(via === 'google' ? { via } : {}) },
    JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
  );
}

module.exports = { requireAuth, optionalAuth, requireRole, signToken };
