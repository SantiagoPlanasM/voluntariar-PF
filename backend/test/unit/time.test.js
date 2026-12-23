// test/unit/time.test.js
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { toMillis, isIsoDate } = require('../../src/lib/time');

const UTC = Date.UTC(2026, 8, 29, 12, 30, 45); // 2026-09-29 12:30:45 UTC

describe('toMillis()', () => {
  test('string sin zona ("YYYY-MM-DD HH:MM:SS") se interpreta como UTC', () => {
    assert.equal(toMillis('2026-09-29 12:30:45'), UTC);
  });

  test('objeto Date (así llegan de la base) devuelve su valor', () => {
    assert.equal(toMillis(new Date(UTC)), UTC);
  });

  test('ISO con Z o con offset respeta la zona indicada, sin sumarle otra "Z"', () => {
    assert.equal(toMillis('2026-09-29T12:30:45Z'), UTC);
    assert.equal(toMillis('2026-09-29T09:30:45-03:00'), UTC);
    assert.equal(toMillis('2026-09-29T09:30:45-0300'), UTC);
    assert.equal(toMillis('2026-09-29 15:30:45+03:00'), UTC);
  });

  test('un string y un Date del mismo instante dan el mismo resultado', () => {
    assert.equal(toMillis('2026-09-29 12:30:45'), toMillis(new Date('2026-09-29T12:30:45Z')));
  });

  test('solo fecha ("YYYY-MM-DD"): el "-29" final no se confunde con un offset', () => {
    assert.equal(toMillis('2026-09-29'), Date.UTC(2026, 8, 29));
  });

  test('con milisegundos / microsegundos', () => {
    assert.equal(toMillis('2026-09-29 12:30:45.123'), UTC + 123);
    assert.equal(toMillis('2026-09-29T12:30:45.123Z'), UTC + 123);
  });

  test('null, undefined, vacío, basura y Date inválido devuelven null (nunca lanzan ni dan NaN)', () => {
    for (const bad of [null, undefined, '', '   ', 'no es una fecha', new Date('x')]) {
      assert.equal(toMillis(bad), null, String(bad));
    }
  });

  test('sirve para ordenar sin importar el tipo: mezcla de string y Date', () => {
    const items = [new Date('2026-09-29T10:00:00Z'), '2026-09-29 12:00:00', null, '2026-09-29 11:00:00'];
    const sorted = items.slice().sort((a, b) => (toMillis(b) ?? 0) - (toMillis(a) ?? 0));
    assert.deepEqual(sorted, ['2026-09-29 12:00:00', '2026-09-29 11:00:00', items[0], null]);
  });
});

test('isIsoDate(): solo una fecha AAAA-MM-DD que existe', () => {
  for (const ok of ['2026-12-23', '2028-02-29', '2030-01-01', '2030-12-31']) assert.equal(isIsoDate(ok), true, ok);
  for (const bad of ['2030-13-01', '2030-00-10', '2030-01-32', '2030-02-30', '2029-02-29', '0000-00-00', '2030-1-1',
    '2030-01-01T10:00', ' 2030-01-01', '', null, undefined, 20300101, true, {}, ['2030-01-01'], new Date()]) {
    assert.equal(isIsoDate(bad), false, JSON.stringify(bad));
  }
});
