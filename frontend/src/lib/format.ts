// src/lib/format.ts
// Utilidades de formato compartidas. Extraídas de los componentes que las
// usaban (empezando por timeAgo, que vivía inline en MessagesScreen.tsx)
// para poder testearlas sin tener que renderizar un componente completo.

/** Milisegundos de un timestamp del backend, o NaN si no es una fecha. Acepta los dos formatos que
 *  circulan: el viejo "YYYY-MM-DD HH:MM:SS" (sin zona, siempre UTC) y ISO 8601 completo, con o sin
 *  zona ("...T12:30:45.000Z", "...-03:00"). Un string sin zona se asume UTC; uno con zona se respeta.
 *  (Antes se le pegaba una "Z" a todo, así que un ISO con "Z" daba una fecha inválida.) */
export function parseBackendDate(value: string): number {
  const s = value.trim().replace(' ', 'T');
  return new Date(hasZone(s) || !s.includes('T') ? s : s + 'Z').getTime();
}

// La zona solo se busca DESPUÉS de la hora: el "-10" de "2026-08-10" no es un offset.
// Antes era /T.*(Z|[+-]\d{2}(:?\d{2})?)$/i, cuadrático por el `.*` (SonarCloud S8786, §231). Acepta lo mismo: la
// zona no tiene ninguna T, así que alcanza con que haya una T en la misma línea (el `.` no cruzaba saltos de línea).
const ZONE_AT_END = /(?:Z|[+-]\d{2}(?::?\d{2})?)$/i;
export function hasZone(s: string): boolean {
  const lastLine = s.split(/[\n\r\u2028\u2029]/).pop() ?? '';
  return /t/i.test(lastLine) && ZONE_AT_END.test(lastLine);
}

/** "hace cuánto" en español, a partir de un timestamp del backend (ver parseBackendDate). */
export function timeAgo(iso: string | null | undefined): string {
  if (!iso) return '';
  const ms = parseBackendDate(iso);
  if (Number.isNaN(ms)) return '';
  const diffMs = Date.now() - ms;
  const min = Math.floor(diffMs / 60000);
  if (min < 1) return 'ahora';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d} d`;
  return new Date(ms).toLocaleDateString('es-AR', { day: '2-digit', month: 'short' });
}

/** Hora local en formato "HH:MM" a partir de un timestamp del backend (ver parseBackendDate), o "" si no es
 *  una fecha. (Antes le pegaba una "Z" a todo: con el ISO que llega de Postgres mostraba "Invalid Date".) */
export function formatTime(iso: string): string {
  const ms = parseBackendDate(iso);
  if (Number.isNaN(ms)) return '';
  return new Date(ms).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
}

/** Fecha sin hora ("YYYY-MM-DD", p. ej. la de un KPI) como "01 oct 2026". Se arma como fecha LOCAL: con
 *  `new Date('2026-10-01')` es medianoche UTC, que en Córdoba (UTC-3) todavía es el 30 de septiembre, y se
 *  mostraba un día antes (REVISION F2). Un timestamp completo se toma por su instante (parseBackendDate);
 *  algo que no es fecha → "". */
export const formatDateOnly = (value: string): string => dateText(value, { day: '2-digit', month: 'short', year: 'numeric' });

/** La misma fecha para leerla de corrido, en una oración: "6 de enero de 2027". */
export const formatLongDate = (value: string): string => dateText(value, { day: 'numeric', month: 'long', year: 'numeric' });

function dateText(value: string, opts: Intl.DateTimeFormatOptions): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).toLocaleDateString('es-AR', opts);
  const ms = parseBackendDate(value);
  return Number.isNaN(ms) ? '' : new Date(ms).toLocaleDateString('es-AR', opts);
}

/** Mes y año de una fecha del backend, como "abril 2026" (sin "de"); "" si no es una fecha. Una fecha sin hora
 *  ("YYYY-MM-DD") se toma como local, igual que en `formatDateOnly`. */
export function formatMonthYear(value: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  const date = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(parseBackendDate(value));
  if (Number.isNaN(date.getTime())) return '';
  return `${date.toLocaleDateString('es-AR', { month: 'long' })} ${date.getFullYear()}`;
}

/** Recorta un texto largo para mostrarlo con "ver más". Corta por cantidad de caracteres (`max`) y también
 *  por cantidad de líneas (`maxLines`): un texto cortito pero con muchos saltos de línea ocupa mucho alto.
 *  Corta en el límite de una palabra (salvo que la primera palabra sea larguísima) y agrega "…". */
export function truncateText(text: string, max: number, maxLines = 4): { text: string; truncated: boolean } {
  const lines = text.split('\n');
  const tooManyLines = lines.length > maxLines;
  const byLines = tooManyLines ? lines.slice(0, maxLines).join('\n') : text;
  if (!tooManyLines && byLines.length <= max) return { text, truncated: false };

  let cut = byLines;
  if (cut.length > max) {
    cut = cut.slice(0, max);
    const next = byLines[max];
    if (next && !/\s/.test(next)) {
      // El corte cayó a la mitad de una palabra: retrocede hasta el último espacio, salvo que eso deje un
      // texto demasiado corto (una palabra larguísima al principio).
      const lastSpace = cut.search(/\s\S*$/);
      if (lastSpace > max * 0.4) cut = cut.slice(0, lastSpace);
    }
  }
  // trimEnd y no /\s+$/: el regex era cuadrático con muchos espacios en el medio (SonarCloud S8786, §231). Sacan los
  // mismos caracteres: los dos usan los espacios y saltos de línea de la especificación.
  return { text: cut.trimEnd() + '…', truncated: true };
}

/** Texto para comparar sin distinguir mayúsculas ni acentos: "Córdoba" → "cordoba", "Ñandú" → "nandu".
 *  Descompone (NFD) y saca las marcas (tildes, diéresis, la virgulilla de la ñ). Lo usan la búsqueda de
 *  Explorar (REVISION S8) y el filtro de palabras (`badWords.ts`). */
export function normalizeText(t: string): string {
  return t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** Número corto para la portada: hasta 999 tal cual; desde 1000, en miles con una coma decimal
 *  ("2,4k"; "1k", no "1,0k"). §129. */
export function compactNumber(n: number): string {
  if (n < 1000) return String(n);
  return String(Math.round(n / 100) / 10).replace('.', ',') + 'k';
}

const wholeMoney = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 });
const centsMoney = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Plata, de una sola forma en toda la app (DESIGN.md → "Formato argentino"): "$ 32.000", con espacio duro para
 *  que el signo no quede solo al final de un renglón. Los centavos se muestran solo si los hay, y entonces siempre
 *  con dos decimales: "$ 99,50" (los montos de las donaciones son enteros; un punto de dinero de un acuerdo puede
 *  traerlos). Se redondea a centavos antes de decidir: 99,999 es "$ 100", no "$ 100,00". Lo que no es un número
 *  finito es 0. */
export function formatMoney(n: number): string {
  const cents = Number.isFinite(n) ? Math.round(n * 100) : 0;
  const amount = cents / 100 || 0; // `|| 0`: -0,004 redondea a -0, que se escribiría "-0"
  return `$\u00a0${(cents % 100 === 0 ? wholeMoney : centsMoney).format(amount)}`;
}

const plainNumber = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 });
/** Un número que no es plata (un indicador, horas): "1,5", "12.500". Hasta dos decimales. */
export const formatNumber = (n: number): string => plainNumber.format(n);

export const followersText = (n: number): string => (n === 1 ? '1 seguidor' : `${formatNumber(n)} seguidores`);

/** Mensaje de error para mostrarle al usuario. Los errores del servidor ya vienen en español y dicen algo
 *  útil ("Publicaste demasiado, esperá un rato"), así que se muestran tal cual. Un fallo de red de `fetch`
 *  es un TypeError en inglés ("Failed to fetch"): ese se reemplaza por `fallback`. */
export function userMessage(err: unknown, fallback: string): string {
  if (err instanceof TypeError) return fallback;
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

/** Después de una acción que sí se guardó, cuando no se pudo volver a pedir lo que muestra la pantalla. */
export const SAVED_NOT_REFRESHED = 'Se guardó, pero no pudimos actualizar la página. Recargala para verlo.';

/** `fallback` de seguir/dejar de seguir (voluntario, ONG, proyecto), sin conexión (REVISION S6). */
export const FOLLOW_ERROR = 'No pudimos actualizar el seguimiento. Revisá tu conexión y probá de nuevo.';
