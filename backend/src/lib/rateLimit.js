// src/lib/rateLimit.js — limitador de intentos en memoria (ventana deslizante), sin dependencias (AI_RULES regla 18).
// Lo usan el login y el registro (PROJECT_ANALYSIS.md §103). Como las conexiones del chat (§18), el estado es por
// proceso: si hubiera varias instancias, cada una cuenta lo suyo.

/**
 * @param {{ max: number, windowMs: number }} opts  hasta `max` intentos por clave dentro de `windowMs`.
 * - `blocked(key)` → 0 si se puede intentar; si no, los segundos hasta que se libere un lugar.
 * - `hit(key)` registra un intento. `reset(key)` limpia la clave (p. ej. tras un login correcto).
 * - `undo(key, at)` descuenta el intento registrado en el momento `at`.
 * Mirar y contar con una espera en el medio (la base, bcrypt, una subida) deja pasar todos los pedidos que lleguen juntos:
 * para eso están `take` y `countFailures`.
 */
function createLimiter({ max, windowMs }) {
  /** @type {Map<string, number[]>} clave -> momentos de sus intentos recientes */
  const hits = new Map();
  const recent = (key, now) => {
    const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
    if (list.length) hits.set(key, list); else hits.delete(key); // no acumular claves viejas
    return list;
  };
  return {
    blocked(key, now = Date.now()) {
      const list = recent(key, now);
      return list.length < max ? 0 : Math.max(1, Math.ceil((list[0] + windowMs - now) / 1000));
    },
    hit(key, now = Date.now()) {
      const list = recent(key, now);
      list.push(now);
      hits.set(key, list);
    },
    reset(key) { hits.delete(key); },
    undo(key, at) {
      const list = hits.get(key) || [];
      const i = list.indexOf(at);
      if (i >= 0) list.splice(i, 1);
      if (!list.length) hits.delete(key);
    },
  };
}

/**
 * Un intento contra uno o más topes, contado en el mismo paso en que se mira: de varios pedidos juntos pasan solo los que
 * entran. Si alguno de los topes está lleno, no se cuenta en ninguno.
 * @param {...[ReturnType<typeof createLimiter>, string]} limits  pares [tope, clave]
 * @returns {{ wait: number, at: number }} `wait`: 0, o los segundos de espera. `at`: cuándo se contó.
 */
function take(...limits) {
  const at = Date.now();
  const wait = Math.max(...limits.map(([limiter, key]) => limiter.blocked(key, at)));
  if (!wait) for (const [limiter, key] of limits) limiter.hit(key, at);
  return { wait, at };
}

/**
 * Para los topes que cuentan solo los fallidos: corre `check` con el intento ya contado y lo descuenta si salió bien (devolvió
 * algo) o si lanzó un error (falló el servidor, no la persona).
 * @template T
 * @param {[ReturnType<typeof createLimiter>, string][]} limits  pares [tope, clave]
 * @param {() => Promise<T | null>} check
 * @returns {Promise<{ wait: number, value?: T | null }>} con `wait` mayor que 0, `check` no corrió.
 */
async function countFailures(limits, check) {
  const { wait, at } = take(...limits);
  if (wait) return { wait };
  let failed = false;
  try {
    const value = await check();
    failed = !value;
    return { wait, value };
  } finally {
    if (!failed) for (const [limiter, key] of limits) limiter.undo(key, at);
  }
}

module.exports = { createLimiter, take, countFailures };
