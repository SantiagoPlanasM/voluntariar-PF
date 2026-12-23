// test/unit/rateLimit.test.js — limitador en memoria de intentos (§103). Reloj a mano: sin esperas reales.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createLimiter, take, countFailures } = require('../../src/lib/rateLimit');

test('hasta `max` intentos en la ventana; con el siguiente queda bloqueado y dice cuántos segundos faltan', () => {
  const l = createLimiter({ max: 3, windowMs: 60_000 });
  const t0 = 1_000_000;
  for (let i = 0; i < 3; i++) { assert.equal(l.blocked('k', t0 + i), 0); l.hit('k', t0 + i); }
  assert.equal(l.blocked('k', t0 + 10), 60); // el primero sale de la ventana en t0 + 60 s
  assert.equal(l.blocked('k', t0 + 30_000), 30);
});

test('pasada la ventana desde el primero, se libera', () => {
  const l = createLimiter({ max: 2, windowMs: 1_000 });
  l.hit('k', 0); l.hit('k', 500);
  assert.ok(l.blocked('k', 999) > 0);
  assert.equal(l.blocked('k', 1_000), 0); // el de t=0 ya salió
  assert.ok(l.blocked('k', 1_000) === 0);
});

test('reset limpia la clave; las claves son independientes', () => {
  const l = createLimiter({ max: 1, windowMs: 60_000 });
  l.hit('a', 0); l.hit('b', 0);
  assert.ok(l.blocked('a', 1) > 0);
  l.reset('a');
  assert.equal(l.blocked('a', 2), 0);
  assert.ok(l.blocked('b', 2) > 0);
});

test('take cuenta el intento al mirarlo, y sin lugar devuelve los segundos de espera', () => {
  const l = createLimiter({ max: 2, windowMs: 60_000 });
  assert.deepEqual([take([l, 'k']).wait, take([l, 'k']).wait], [0, 0]);
  const { wait } = take([l, 'k']);
  assert.ok(wait > 0 && wait <= 60, `espera ${wait}`);
  assert.equal(take([l, 'otra']).wait, 0);
});

test('take con varios topes: si uno está lleno, no se cuenta en ninguno', () => {
  const account = createLimiter({ max: 5, windowMs: 60_000 });
  const address = createLimiter({ max: 1, windowMs: 60_000 });
  take([address, 'ip']);
  for (let i = 0; i < 5; i++) assert.ok(take([account, 'k'], [address, 'ip']).wait > 0);
  assert.equal(account.blocked('k'), 0);
  for (let i = 0; i < 5; i++) account.hit('lleno');
  assert.ok(take([account, 'lleno'], [address, 'ip2']).wait > 0);
  assert.equal(address.blocked('ip2'), 0);
});

test('undo descuenta un intento, y si un reset ya lo limpió no toca los de otros', () => {
  const l = createLimiter({ max: 2, windowMs: 60_000 });
  l.hit('k', 100); l.hit('k', 100);
  l.undo('k', 100);
  assert.equal(l.blocked('k', 200), 0);
  l.hit('k', 200);
  assert.ok(l.blocked('k', 200) > 0, 'el segundo de los dos seguía contado');
  l.reset('k');
  l.hit('k', 300); l.hit('k', 300);
  l.undo('k', 200);
  assert.ok(l.blocked('k', 300) > 0);
});

test('countFailures cuenta el intento mientras se revisa y lo deja contado solo si falló', async () => {
  const l = createLimiter({ max: 1, windowMs: 60_000 });
  const during = [];
  const run = (result) => countFailures([[l, 'k']], async () => { during.push(l.blocked('k') > 0); return result; });
  assert.deepEqual(await run('bien'), { wait: 0, value: 'bien' });
  await assert.rejects(countFailures([[l, 'k']], async () => { throw new Error('se cayó la base'); }), /se cayó la base/);
  assert.deepEqual(await run(null), { wait: 0, value: null }, 'ni el correcto ni el error quedaron contados');
  const { wait, value } = await run('bien');
  assert.ok(wait > 0);
  assert.deepEqual([value, during], [undefined, [true, true]], 'con el tope lleno ni se revisa');
});
