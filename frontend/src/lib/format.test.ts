// src/lib/format.test.ts
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { timeAgo, formatTime, formatDateOnly, formatLongDate, truncateText, userMessage, normalizeText, formatMoney, formatMonthYear, formatNumber, followersText } from './format';

// "abril 2026": el mes y el año de una reseña ("Participó en … · abril 2026", DESIGN.md → Comentarios y reseñas).
describe('formatMonthYear', () => {
  test('mes en minúscula y año, sin "de"', () => {
    expect(formatMonthYear('2026-04-15 12:00:00')).toBe('abril 2026');
    expect(formatMonthYear('2026-10-10T12:00:00.000Z')).toBe('octubre 2026');
  });

  test('una fecha sin hora no se corre de mes (en Córdoba, el 1 a medianoche UTC todavía es el mes anterior)', () => {
    expect(formatMonthYear('2026-05-01')).toBe('mayo 2026');
  });

  test('lo que no es una fecha da ""', () => {
    expect(formatMonthYear('')).toBe('');
    expect(formatMonthYear('ayer')).toBe('');
  });
});

// La única forma de escribir plata (DESIGN.md → "Formato argentino": `$ 32.000`). Antes había cuatro:
// `formatPesos` (sin espacio), dos `formatMoney` (uno redondeaba, el otro no) y un `money()` local.
describe('formatMoney', () => {
  const NBSP = '\u00a0';

  test('signo, espacio duro y separador de miles argentino', () => {
    expect(formatMoney(1500)).toBe(`$${NBSP}1.500`);
    expect(formatMoney(500000)).toBe(`$${NBSP}500.000`);
    expect(formatMoney(100)).toBe(`$${NBSP}100`);
    expect(formatMoney(0)).toBe(`$${NBSP}0`);
  });

  // Decisión del 14/11 (§342): con centavos van siempre dos decimales ("$ 99,50", no "$ 99,5").
  test('los centavos se muestran con coma y siempre con dos decimales (un punto de dinero del acuerdo puede traerlos)', () => {
    expect(formatMoney(99.5)).toBe(`$${NBSP}99,50`);
    expect(formatMoney(1500.5)).toBe(`$${NBSP}1.500,50`);
    expect(formatMoney(1234.567)).toBe(`$${NBSP}1.234,57`);
    expect(formatMoney(0.05)).toBe(`$${NBSP}0,05`);
    expect(formatMoney(0.1 + 0.2)).toBe(`$${NBSP}0,30`);
  });

  test('un monto que redondea a entero va sin decimales: "$ 100", no "$ 100,00"', () => {
    expect(formatMoney(99.999)).toBe(`$${NBSP}100`);
    expect(formatMoney(1500.001)).toBe(`$${NBSP}1.500`);
    expect(formatMoney(0.004)).toBe(`$${NBSP}0`);
    expect(formatMoney(-0.004)).toBe(`$${NBSP}0`);
  });

  test('un monto negativo con centavos también lleva dos decimales', () => {
    expect(formatMoney(-99.5)).toBe(`$${NBSP}-99,50`);
    expect(formatMoney(-1500)).toBe(`$${NBSP}-1.500`);
  });

  test('lo que no es un número finito se escribe como 0, nunca "NaN"', () => {
    expect(formatMoney(Number.NaN)).toBe(`$${NBSP}0`);
    expect(formatMoney(Infinity)).toBe(`$${NBSP}0`);
    expect(formatMoney(undefined as unknown as number)).toBe(`$${NBSP}0`);
  });
});

// "1.5 hectáreas" se lee mal en Argentina: el punto separa los miles.
describe('formatNumber', () => {
  test('coma para los decimales (hasta dos) y punto para los miles', () => {
    expect(formatNumber(1.5)).toBe('1,5');
    expect(formatNumber(2.345)).toBe('2,35');
    expect(formatNumber(12500)).toBe('12.500');
    expect(formatNumber(320)).toBe('320');
    expect(formatNumber(0)).toBe('0');
  });
});

// Inicio, el costado y el perfil decían "1 seguidores" y "1240 seguidores".
test.each([[0, '0 seguidores'], [1, '1 seguidor'], [2, '2 seguidores'], [1240, '1.240 seguidores']])('followersText(%i): "%s"', (n, text) => {
  expect(followersText(n)).toBe(text);
});

describe('timeAgo', () => {
  beforeEach(() => {
    // Fijamos "ahora" en un instante conocido para que los tests sean deterministas
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-10T12:00:00Z'));
  });
  afterEach(() => { vi.useRealTimers(); });

  // La API de Momentos devuelve ISO 8601 completo ("2026-08-10T11:55:00.000Z"); el resto de la app, el formato
  // viejo sin zona ("2026-08-10 11:55:00"). Antes timeAgo le pegaba una "Z" a todo, así que el ISO daba
  // "…000ZZ" = fecha inválida y la tarjeta mostraba "NaN min".
  test('acepta ISO 8601 con Z y milisegundos (lo que devuelve /api/posts)', () => {
    expect(timeAgo('2026-08-10T11:55:00.000Z')).toBe('5 min');
    expect(timeAgo('2026-08-10T09:00:00Z')).toBe('3 h');
  });

  test('acepta ISO con offset horario y lo respeta', () => {
    expect(timeAgo('2026-08-10T08:55:00-03:00')).toBe('5 min');     // = 11:55 UTC
    expect(timeAgo('2026-08-10T14:55:00+03:00')).toBe('5 min');     // = 11:55 UTC
  });

  test('el formato viejo sigue funcionando igual (se asume UTC)', () => {
    expect(timeAgo('2026-08-10 11:55:00')).toBe('5 min');
    expect(timeAgo('2026-08-10T11:55:00')).toBe('5 min');           // ISO sin zona también se asume UTC
  });

  test('un valor que no es una fecha devuelve vacío en vez de "NaN min"', () => {
    expect(timeAgo('esto no es una fecha')).toBe('');
    expect(timeAgo('')).toBe('');
  });

  test('más de una semana: el ISO y el formato viejo dan lo mismo para el mismo instante', () => {
    const iso = timeAgo('2026-07-01T10:00:00.000Z');
    expect(iso).not.toBe('');
    expect(iso).toBe(timeAgo('2026-07-01 10:00:00'));
  });

  test('devuelve string vacío si no hay fecha', () => {
    expect(timeAgo(null)).toBe('');
    expect(timeAgo(undefined)).toBe('');
  });

  test('"ahora" para hace menos de 1 minuto', () => {
    expect(timeAgo('2026-08-10 11:59:30')).toBe('ahora');
  });

  test('minutos', () => {
    expect(timeAgo('2026-08-10 11:55:00')).toBe('5 min');
  });

  test('horas', () => {
    expect(timeAgo('2026-08-10 09:00:00')).toBe('3 h');
  });

  test('días (menos de una semana)', () => {
    expect(timeAgo('2026-08-08 12:00:00')).toBe('2 d');
  });

  test('formato de fecha para más de una semana', () => {
    const result = timeAgo('2026-07-20 12:00:00');
    // No fijamos el string exacto (depende del locale del entorno de test),
    // solo que ya no use el formato relativo "Xd"/"X min"/"X h"
    expect(result).not.toMatch(/^\d+ (min|h|d)$/);
    expect(result).not.toBe('ahora');
  });
});

describe('formatTime', () => {
  test('devuelve una hora en formato HH:MM', () => {
    const result = formatTime('2026-08-10 15:30:00');
    expect(result).toMatch(/^\d{1,2}:\d{2}/);
  });

  // La hora esperada se arma con el mismo formateador sobre un instante UTC conocido: así el test no
  // depende de la zona horaria de la máquina que lo corre.
  const hora = (utcMs: number) =>
    new Date(utcMs).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
  const T_1530_UTC = Date.UTC(2026, 7, 10, 15, 30);

  // `created_at` viaja como ISO con "Z". Antes formatTime le pegaba otra "Z"
  // ("...000ZZ") y cada burbuja del chat mostraba "Invalid Date" (REVISION.md F1).
  test('acepta ISO 8601 con Z y milisegundos (lo que manda el chat)', () => {
    expect(formatTime('2026-08-10T15:30:00.000Z')).toBe(hora(T_1530_UTC));
  });

  test('una fecha sin zona se toma como UTC', () => {
    expect(formatTime('2026-08-10 15:30:00')).toBe(hora(T_1530_UTC));
  });

  test('respeta un offset explícito', () => {
    expect(formatTime('2026-08-10T12:30:00-03:00')).toBe(hora(T_1530_UTC));
  });

  test('un valor que no es fecha devuelve "" en vez de "Invalid Date"', () => {
    expect(formatTime('cualquier cosa')).toBe('');
    expect(formatTime('')).toBe('');
  });
});

// Fechas SIN hora ("YYYY-MM-DD", p. ej. la fecha de un KPI): `new Date('2026-10-01')` es medianoche UTC, que en
// Córdoba (UTC-3) todavía es el 30 de septiembre: se mostraban un día antes (REVISION.md F2).
describe('formatDateOnly', () => {
  let prevTZ: string | undefined;
  beforeEach(() => { prevTZ = process.env.TZ; process.env.TZ = 'America/Argentina/Cordoba'; });
  afterEach(() => { if (prevTZ === undefined) delete process.env.TZ; else process.env.TZ = prevTZ; });

  const opts = { day: '2-digit', month: 'short', year: 'numeric' } as const;

  test('muestra el mismo día que dice el string, aunque la zona sea UTC-3', () => {
    expect(formatDateOnly('2026-10-01')).toBe(new Date(2026, 9, 1).toLocaleDateString('es-AR', opts));
    expect(formatDateOnly('2026-10-01')).toMatch(/^01 /);
    expect(formatDateOnly('2026-01-01')).toMatch(/2026/); // 1° de enero no cae en el año anterior
  });

  test('tampoco corre el día en una zona positiva (UTC+9)', () => {
    process.env.TZ = 'Asia/Tokyo';
    expect(formatDateOnly('2026-10-01')).toMatch(/^01 /);
  });

  test('un timestamp completo se formatea por su instante (parseBackendDate)', () => {
    // 2026-10-01T12:00Z es el 1 de octubre en Córdoba (09:00).
    expect(formatDateOnly('2026-10-01T12:00:00.000Z')).toMatch(/^01 /);
  });

  test('algo que no es fecha → ""', () => {
    expect(formatDateOnly('no es fecha')).toBe('');
    expect(formatDateOnly('')).toBe('');
  });

  test('formatLongDate: el mes entero y el día sin cero, y el mismo día en cualquier zona', () => {
    for (const zone of ['America/Argentina/Cordoba', 'UTC', 'Asia/Tokyo']) {
      process.env.TZ = zone;
      expect(formatLongDate('2027-01-06'), zone).toBe('6 de enero de 2027');
    }
    expect(formatLongDate('')).toBe('');
  });
});

describe('truncateText', () => {
  test('un texto corto queda igual y no se marca como recortado', () => {
    expect(truncateText('Hola mundo', 140)).toEqual({ text: 'Hola mundo', truncated: false });
  });

  test('un texto de exactamente `max` caracteres NO se recorta', () => {
    const t = 'a'.repeat(140);
    expect(truncateText(t, 140)).toEqual({ text: t, truncated: false });
  });

  test('uno que se pasa un caracter se recorta y termina en puntos suspensivos', () => {
    const r = truncateText('a'.repeat(141), 140);
    expect(r.truncated).toBe(true);
    expect(r.text.endsWith('…')).toBe(true);
    expect(r.text.length).toBeLessThanOrEqual(141);
  });

  test('corta en el límite de una palabra y no a la mitad de una', () => {
    const r = truncateText('uno dos tres cuatro cinco seis siete ocho', 20);
    expect(r.truncated).toBe(true);
    expect(r.text).toBe('uno dos tres cuatro…');
  });

  test('si el corte cae a la MITAD de una palabra, retrocede hasta el espacio anterior', () => {
    // los primeros 22 caracteres son "uno dos tres cuatro ci": "cinco" queda cortada
    expect(truncateText('uno dos tres cuatro cinco seis', 22)).toEqual({ text: 'uno dos tres cuatro…', truncated: true });
  });

  test('pero si retroceder dejaría un texto cortísimo (palabra enorme al principio), corta duro', () => {
    // retroceder al único espacio dejaría "ab…"; es preferible mostrar más texto
    expect(truncateText('ab ' + 'x'.repeat(50), 10)).toEqual({ text: 'ab xxxxxxx…', truncated: true });
  });

  test('sin espacios (una palabra larguísima) corta duro en `max`', () => {
    expect(truncateText('x'.repeat(50), 10)).toEqual({ text: 'xxxxxxxxxx…', truncated: true });
  });

  test('no deja espacios ni saltos de línea antes de los puntos suspensivos', () => {
    const r = truncateText('hola   \n   mundo cruel y largo', 8);
    expect(r.text).not.toMatch(/\s…$/);
  });

  test('un texto corto pero con muchos saltos de línea se recorta a `maxLines` líneas', () => {
    const r = truncateText('1\n2\n3\n4\n5\n6', 500, 4);
    expect(r).toEqual({ text: '1\n2\n3\n4…', truncated: true });
  });

  test('con exactamente `maxLines` líneas no se recorta', () => {
    expect(truncateText('1\n2\n3\n4', 500, 4)).toEqual({ text: '1\n2\n3\n4', truncated: false });
  });
});

describe('userMessage', () => {
  test('usa el mensaje del servidor (viene en español) cuando es un Error común', () => {
    expect(userMessage(new Error('Podés publicar hasta 10 veces por hora'), 'fallback'))
      .toBe('Podés publicar hasta 10 veces por hora');
  });

  test('un fallo de red (TypeError de fetch, en inglés) se reemplaza por el mensaje de respaldo', () => {
    expect(userMessage(new TypeError('Failed to fetch'), 'No pudimos conectarnos')).toBe('No pudimos conectarnos');
  });

  test('un Error con mensaje vacío usa el respaldo', () => {
    expect(userMessage(new Error(''), 'fallback')).toBe('fallback');
  });

  test('algo que no es un Error usa el respaldo', () => {
    expect(userMessage('boom', 'fallback')).toBe('fallback');
    expect(userMessage(undefined, 'fallback')).toBe('fallback');
  });
});

describe('normalizeText (REVISION S8)', () => {
  test('saca acentos y diéresis y pasa a minúsculas', () => {
    expect(normalizeText('Córdoba')).toBe('cordoba');
    expect(normalizeText('EDUCACIÓN')).toBe('educacion');
    expect(normalizeText('Pingüino Ñandú')).toBe('pinguino nandu');
  });

  test('no toca lo demás (espacios, signos, números) y un texto vacío da vacío', () => {
    expect(normalizeText('  ¡Hola, 2026!  ')).toBe('  ¡hola, 2026!  ');
    expect(normalizeText('')).toBe('');
  });

  test('una letra con tilde ya compuesta o descompuesta da lo mismo', () => {
    expect(normalizeText('é')).toBe(normalizeText('é'));
  });
});
