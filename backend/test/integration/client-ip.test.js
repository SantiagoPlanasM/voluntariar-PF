// test/integration/client-ip.test.js — los topes por dirección cuentan a cada persona por separado (lib/clientIp.js).
//
// En producción (Render) el pedido llega a través de intermediarios: la dirección de quien pide es la que agrega Cloudflare en
// `CF-Connecting-IP`. En cualquier otro lado nadie controla esa cabecera, así que no se mira.
const { test, describe, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const { setupTestServer } = require('./helpers');

describe('Topes por dirección', () => {
  let server;
  const savedRender = process.env.RENDER;

  const post = (path, body, address) => fetch(`${server.baseUrl}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': address }, body: JSON.stringify(body),
  }).then((r) => r.status);

  before(async () => {
    delete process.env.GOOGLE_CLIENT_ID;
    server = await setupTestServer({ seed: true });
    const email = require('../../src/lib/email');
    mock.method(email, 'isConfigured', () => true);
    mock.method(email, 'sendEmail', async () => ({ ok: true }));
  });
  after(async () => {
    if (savedRender === undefined) delete process.env.RENDER; else process.env.RENDER = savedRender;
    mock.restoreAll();
    if (server) await server.close();
  });

  // [qué, tope, pedido número i desde una dirección, respuesta mientras no llega al tope]
  const LIMITS = [
    ['crear una cuenta', 20, (from) => post('/api/auth/register', {}, from), 400],
    ['ingresar', 50, (from, i) => post('/api/auth/login', { email: `nadie${i}@example.com`, password: 'Password1' }, from), 401],
    ['entrar con Google', 60, (from) => post('/api/auth/google', { credential: 'x' }, from), 503],
    ['recuperar la contraseña', 20, (from, i) => post('/api/auth/forgot-password', { email: `nadie${i}-${from}@example.com` }, from), 200],
  ];
  for (const [what, max, send, status] of LIMITS) {
    test(`${what}: quien llegó al tope no se lo gasta a otra persona`, async () => {
      process.env.RENDER = 'true';
      const answers = await Promise.all(Array.from({ length: max }, (_, i) => send('203.0.113.7', i)));
      assert.deepEqual([...new Set(answers)], [status]);
      assert.equal(await send('203.0.113.7', max), 429);
      assert.equal(await send('198.51.100.9', 0), status);
    });
  }

  test('ingresar: el tope de una cuenta también es por dirección', async () => {
    process.env.RENDER = 'true';
    const login = (password, from) => post('/api/auth/login', { email: 'maria@example.com', password }, from);
    await Promise.all(Array.from({ length: 10 }, (_, i) => login(`Mala${i}xxx`, '203.0.113.20')));
    assert.equal(await login('Password1', '203.0.113.20'), 429);
    assert.equal(await login('Password1', '198.51.100.20'), 200);
  });

  test('fuera de Render la cabecera no se mira', async () => {
    delete process.env.RENDER;
    for (let i = 0; i < 20; i++) assert.equal(await post('/api/auth/register', {}, `203.0.113.${100 + i}`), 400);
    assert.equal(await post('/api/auth/register', {}, '203.0.113.200'), 429);
  });
});
