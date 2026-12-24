// src/lib/inputs.js
//
// Validación de textos libres del body (perfiles, empleados). Antes cada ruta hacía `if (name && name.trim()...)`:
// un valor que no era string reventaba en `.trim()` (500), `name: ""` se salteaba la validación y quedaba vacío,
// y no había largo máximo (REVISION B12, B13). Un solo helper para no repetir la regla en cada router (AI_RULES 3).

/**
 * Devuelve un mensaje de error (en español) o null si el valor es aceptable.
 * - `undefined` = el campo no vino: válido salvo `required` (en una actualización parcial, "no tocar").
 * - `null` = borrar el valor: válido salvo que el campo sea obligatorio (`required` o `nullable: false`).
 * - Si viene, tiene que ser un string con al menos `min` caracteres sin contar espacios y a lo sumo `max`.
 */
function checkText(value, { label, max, min = 0, required = false, nullable = !required }) {
  if (value === undefined) return required ? `${label} es obligatorio` : null;
  if (value === null) return nullable ? null : `${label} es obligatorio`;
  if (typeof value !== 'string') return `${label} tiene que ser un texto`;
  const len = value.trim().length;
  if (required || !nullable || min > 0) {
    if (len === 0) return `${label} no puede estar vacío`;
    if (len < min) return `${label} tiene que tener al menos ${min} caracteres`;
  }
  if (value.length > max) return `${label} puede tener hasta ${max} caracteres`;
  return null;
}

/** Entero de un query param, acotado: inválido, repetido o menor que `min` → `fallback`; mayor que `max` → `max`.
 *  Lo usan los listados paginados (posts, proyectos) para que `limit=abc` no llegue al SQL como NaN. */
const clampInt = (value, fallback, min, max) => {
  const n = typeof value === 'string' ? Number.parseInt(value, 10) : Number.NaN;
  if (Number.isNaN(n) || n < min) return fallback;
  return Math.min(n, max);
};

/** Entero ESTRICTO del body: un número entero, o un texto de dígitos (con signo opcional, así llega de un form).
 *  Cualquier otra cosa → NaN: 3.7, "3.7", "5 personas", [5], true, "1e21", " 5". `parseInt` aceptaba todo eso
 *  recortándolo (3.7 → 3, "1e21" → 1). Lo usan las reseñas (§74) y los cupos/horas de proyectos (B3). */
const toStrictInt = (value) => {
  if (typeof value === 'number') return Number.isInteger(value) ? value : Number.NaN;
  if (typeof value === 'string' && /^-?\d+$/.test(value)) return Number(value);
  return Number.NaN;
};

/** El número de un dato del body: un número, o un texto de número ("1500.5"). Cualquier otra cosa → NaN. `Number()` solo no
 *  alcanza: con true da 1, con [5] da 5, con un texto en blanco da 0, y con un objeto como { toString: 1 } falla. */
const toNumber = (value) =>
  (typeof value === 'number' || (typeof value === 'string' && value.trim() !== '') ? Number(value) : Number.NaN);

/** La regla de los montos en pesos que carga una persona (meta, costo, destinos del dinero, puntos de un patrocinio): un
 *  número finito, desde un centavo (o 0, con `zero`) y hasta mil millones. Las columnas son REAL: lo que no les entra
 *  (1e39, 1e-50) hace fallar la consulta. `invalid` es el texto de cada campo. Devuelve el error o null. */
const MIN_MONEY = 0.01;
const MAX_MONEY = 1e9;
function moneyError(n, { label, invalid, zero = false }) {
  if (!Number.isFinite(n)) return invalid;   // antes de comparar: `n` puede no ser un número
  if (n < MIN_MONEY && !(zero && n === 0)) return invalid;
  return n > MAX_MONEY ? `${label} puede ser hasta 1.000.000.000` : null;
}

/** Si una columna REAL puede guardar el número. Lo que se pasa de grande (1e39) o de chico (1e-50: sin ser 0, quedaría
 *  en 0) hace fallar la consulta. `Math.fround` da lo mismo que guardaría la base. */
const fitsReal = (n) => Number.isFinite(Math.fround(n)) && (n === 0 || Math.fround(n) !== 0);

/** El valor de `table` para la clave que mandó la persona, o undefined si no está. No alcanza con `table[key]`: a
 *  'constructor' o 'toString' les contesta con lo que hereda todo objeto, y pasaría por un valor de la tabla. */
const fromTable = (table, key) => (typeof key === 'string' && Object.hasOwn(table, key) ? table[key] : undefined);

/** El primer error de una lista de chequeos, o null. */
const firstError = (...errors) => errors.find(Boolean) || null;

/** En una edición parcial, un dato que no vino (undefined) queda como está; null lo borra. */
const orKeep = (value, current) => (value === undefined ? current : value);

// Teléfono de contacto opcional (§291): dígitos, espacios, guiones, paréntesis y un + inicial, con 6 a 15 dígitos (15
// es el máximo de E.164) y hasta 25 caracteres en total. Ausente, null, vacío o solo espacios → null. Devuelve
// { value } (sin los espacios de los bordes) o { error }.
const PHONE_RE = /^\+?[0-9 ()-]+$/;
const PHONE_ERROR = 'Teléfono inválido: usá entre 6 y 15 números (podés agregar espacios, guiones, paréntesis y +).';
function parsePhone(value) {
  if (value === undefined || value === null) return { value: null };
  if (typeof value !== 'string') return { error: PHONE_ERROR };
  const phone = value.trim();
  if (!phone) return { value: null };
  const digits = phone.replace(/\D/g, '').length;
  if (phone.length > 25 || !PHONE_RE.test(phone) || digits < 6 || digits > 15) return { error: PHONE_ERROR };
  return { value: phone };
}

module.exports = { checkText, firstError, fromTable, orKeep, clampInt, toNumber, toStrictInt, moneyError, fitsReal, parsePhone };
