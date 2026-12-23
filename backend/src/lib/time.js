// src/lib/time.js
//
// Los timestamps de la base llegan como objeto Date (las columnas son TIMESTAMPTZ):
// tratarlos como string (`.replace`, `.localeCompare`, `.includes`...) da un 500.
// Todo cálculo con fechas sobre valores que vienen de la base pasa por toMillis(),
// que también acepta un string.

// Solo se busca zona DESPUÉS de la hora: si no, el "-29" de '2026-09-29' pasaría por un offset.
// Antes era /T.*(Z|[+-]\d{2}(:?\d{2})?)$/i, cuadrático por el `.*` (SonarCloud S8786, §231). Acepta lo mismo: la
// zona no tiene ninguna T, así que alcanza con que haya una T en la misma línea (el `.` no cruzaba saltos de línea).
const ZONE_AT_END = /(?:Z|[+-]\d{2}(?::?\d{2})?)$/i;
function hasZone(iso) {
  const lastLine = iso.split(/[\n\r\u2028\u2029]/).pop();
  return /t/i.test(lastLine) && ZONE_AT_END.test(lastLine);
}

/**
 * Convierte un timestamp de la base de datos a milisegundos desde epoch.
 * Devuelve `null` si el valor es null/undefined o no es una fecha válida
 * (nunca lanza ni devuelve NaN, para que el llamador decida qué hacer).
 *
 * Un string sin zona horaria se interpreta como UTC.
 */
function toMillis(value) {
  if (value == null) return null;

  if (value instanceof Date) {
    const t = value.getTime();
    return Number.isNaN(t) ? null : t;
  }

  const iso = String(value).trim().replace(' ', 'T');
  const isDateOnly = !iso.includes('T');   // 'YYYY-MM-DD' ya se interpreta como UTC
  const t = new Date(hasZone(iso) || isDateOnly ? iso : `${iso}Z`).getTime();
  return Number.isNaN(t) ? null : t;
}

/** ¿Es una fecha 'AAAA-MM-DD' que existe? (2026-02-30 no). Se compara contra Date.UTC para no depender del huso horario. */
function isIsoDate(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [y, m, d] = v.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

module.exports = { toMillis, hasZone, isIsoDate };
