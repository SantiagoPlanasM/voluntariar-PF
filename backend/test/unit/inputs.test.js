// test/unit/inputs.test.js
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { checkText, clampInt, firstError, fromTable, moneyError, fitsReal, toNumber } = require('../../src/lib/inputs');

describe('checkText()', () => {
  const opt = { label: 'La bio', max: 5 };                                   // opcional, se puede borrar
  const req = { label: 'El nombre', max: 10, required: true };               // obligatorio
  const keep = { label: 'El nombre', min: 2, max: 10, nullable: false };     // parcial: no vino = no tocar

  test('undefined: válido si es opcional, error si es obligatorio', () => {
    assert.equal(checkText(undefined, opt), null);
    assert.equal(checkText(undefined, keep), null);
    assert.equal(checkText(undefined, req), 'El nombre es obligatorio');
  });

  test('null: borra un opcional; error si es obligatorio o no se puede borrar', () => {
    assert.equal(checkText(null, opt), null);
    assert.equal(checkText(null, req), 'El nombre es obligatorio');
    assert.equal(checkText(null, keep), 'El nombre es obligatorio');
  });

  test('un valor que no es string → error de tipo', () => {
    for (const v of [5, ['a'], { a: 1 }, true]) assert.equal(checkText(v, opt), 'La bio tiene que ser un texto');
  });

  test('vacío o solo espacios: válido en un opcional, error en uno obligatorio', () => {
    assert.equal(checkText('', opt), null);
    assert.equal(checkText('   ', req), 'El nombre no puede estar vacío');
    assert.equal(checkText('', keep), 'El nombre no puede estar vacío');
  });

  test('mínimo sin contar espacios', () => {
    assert.equal(checkText(' a ', keep), 'El nombre tiene que tener al menos 2 caracteres');
    assert.equal(checkText('ab', keep), null);
  });

  test('máximo inclusivo', () => {
    assert.equal(checkText('x'.repeat(5), opt), null);
    assert.equal(checkText('x'.repeat(6), opt), 'La bio puede tener hasta 5 caracteres');
  });
});

describe('moneyError()', () => {
  const field = { label: 'El monto', invalid: 'Poné un monto' };

  test('entra desde un centavo hasta mil millones, incluidos los dos', () => {
    for (const n of [0.01, 1, 1500.5, 1e9]) assert.equal(moneyError(n, field), null, String(n));
  });

  test('el 0 vale solo donde se pide', () => {
    assert.equal(moneyError(0, field), 'Poné un monto');
    assert.equal(moneyError(0, { ...field, zero: true }), null);
  });

  test('menos de un centavo, negativo o que no es un número: el texto del campo, también donde vale el 0', () => {
    for (const n of [1e-50, 0.009, -0.01, -5, Number.NaN, Infinity, -Infinity, undefined, null, '500', true, [500], { toString: 1 }])
      for (const zero of [false, true]) assert.equal(moneyError(n, { ...field, zero }), 'Poné un monto', `${JSON.stringify(n)} ${zero}`);
  });

  test('más de mil millones: el tope', () => {
    for (const n of [1e9 + 1, 1e39]) assert.equal(moneyError(n, field), 'El monto puede ser hasta 1.000.000.000', String(n));
  });
});

describe('toNumber(): el número de un dato del body', () => {
  test('un número, o un texto de número', () => {
    for (const [value, n] of [[5, 5], [0, 0], [-1.5, -1.5], ['1500.5', 1500.5], [' 7 ', 7], ['1e400', Infinity], [Infinity, Infinity]]) assert.equal(toNumber(value), n, String(value));
  });

  test('cualquier otra cosa, y un texto en blanco: NaN', () => {
    for (const value of ['', '   ', 'mucho', '12abc', true, false, null, undefined, [], [5], {}, { toString: 1 }]) assert.equal(toNumber(value), Number.NaN, JSON.stringify(value));
  });
});

describe('clampInt(): la página que pide la dirección', () => {
  test('dentro de los límites', () => {
    assert.deepEqual(['7', '1', '50', '51', '999999999999999999999'].map((v) => clampInt(v, 20, 1, 50)), [7, 1, 50, 50, 50]);
  });

  test('lo que no es un número, es menor que el mínimo o no es un texto: el valor de siempre', () => {
    for (const value of [undefined, '', 'abc', '0', '-5', ['5'], { x: '5' }, { toString: '5' }]) assert.equal(clampInt(value, 20, 1, 50), 20, JSON.stringify(value));
  });
});

describe('fitsReal(): si una columna REAL puede guardar el número', () => {
  test('lo que se pasa de grande o de chico no entra', () => {
    for (const n of [1e39, -1e39, 3.4028236e38, 1e-50, -1e-50, 1e-46, Infinity, -Infinity, Number.NaN]) assert.equal(fitsReal(n), false, String(n));
  });

  test('el 0, los comunes y los bordes entran', () => {
    for (const n of [0, -0, 0.1, -31.42, 16777217, 1e30, 3.4028235e38, -3.4028235e38, 1e-45]) assert.equal(fitsReal(n), true, String(n));
  });
});

describe('fromTable(): el valor de una tabla para la clave que mandó la persona', () => {
  const TABLE = { foundation: 'fundacion', other: 'otra' };

  test('si la clave está escrita en la tabla, su valor', () => {
    assert.deepEqual([fromTable(TABLE, 'foundation'), fromTable(TABLE, 'other')], ['fundacion', 'otra']);
  });

  test('lo que hereda todo objeto no está en la tabla, y una clave que no es un texto tampoco', () => {
    for (const key of ['constructor', '__proto__', 'toString', 'fundacion', '', undefined, null, 0, ['other'], { toString: 1 }])
      assert.equal(fromTable(TABLE, key), undefined, JSON.stringify(key));
  });
});

describe('firstError()', () => {
  test('devuelve el primero que no es null, o null', () => {
    assert.equal(firstError(null, 'a', 'b'), 'a');
    assert.equal(firstError(null, null), null);
  });
});
