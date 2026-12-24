// src/middleware/auth.js
const jwt = require('jsonwebtoken');

const { resolveJwtSecret, JWT_CHECKS } = require('../lib/jwtSecret');
const { currentSession } = require('../lib/sessions');

// Se muestran tal cual a la persona.
const NO_SESSION = 'Iniciá sesión para seguir.';
const SESSION_EXPIRED = 'Tu sesión venció. Volvé a ingresar.';
const SESSION_CLOSED = 'Tu sesión se cerró. Volvé a ingresar.';

// Obligatoria en producción: si falta, el servidor no arranca (§94). Antes tenía un default inseguro.
const JWT_SECRET = resolveJwtSecret();

/**
 * Middleware de autenticación obligatoria.
 * Coloca req.user con { id, email, role, name } si el token es válido y su sesión sigue abierta (lib/sessions.js).
 */
async function requireAuth(req, res, next) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return res.status(401).json({ error: NO_SESSION });
  }

  let payload;
  try {
    payload = jwt.verify(header.slice(7), JWT_SECRET, JWT_CHECKS);
  } catch (err) {
    return res.status(401).json({ error: SESSION_EXPIRED });
  }
  let session;
  try {
    session = await currentSession(payload);
  } catch (err) {
    console.error('requireAuth error:', err.message);
    return res.status(500).json({ error: 'Error interno' });
  }
  if (!session) return res.status(401).json({ error: SESSION_CLOSED });
  req.user = session;
  next();
}

/**
 * Middleware de autenticación opcional.
 * Si hay token válido y su sesión sigue abierta pone req.user; si no, sigue sin req.user.
 */
async function optionalAuth(req, res, next) {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    try {
      const payload = jwt.verify(header.slice(7), JWT_SECRET, JWT_CHECKS);
      const session = await currentSession(payload);
      if (session) req.user = session;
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
    if (!req.user) return res.status(401).json({ error: NO_SESSION });
    if (!allowed.includes(req.user.role)) {
      return res.status(403).json({ error: `Requiere rol: ${allowed.join(' o ')}` });
    }
    next();
  };
}

/**
 * `via: 'google'` queda en el token si la sesión empezó con Google (mail verificado por Google). Lo exige isAdmin
 * (lib/ngoValidation.js): el registro con contraseña no verifica el mail.
 * `at`: desde cuándo vale la sesión, si no es ahora. El ingreso manda cuándo leyó la contraseña (closeSessions, lib/sessions.js).
 */
function signToken(user, { via, at = Date.now() } = {}) {
  return jwt.sign(
    // iat_ms: desde cuándo vale, en ms, para compararlo con users.sesiones_desde (§358; iat es en segundos).
    { id: user.id, email: user.email, role: user.role, name: user.name, iat_ms: at, ...(via === 'google' ? { via } : {}) },
    JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
  );
}

module.exports = { requireAuth, optionalAuth, requireRole, signToken };
