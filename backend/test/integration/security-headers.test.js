// test/integration/security-headers.test.js — las cabeceras de seguridad van en todas las respuestas de la API, también en
// las que no llegan a una ruta (sin sesión, ruta que no existe, JSON roto, cuerpo grande, otro origen).
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { setupTestServer } = require('./helpers');

const EXPECTED = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'strict-transport-security': 'max-age=31536000',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
};

describe('Cabeceras de seguridad de la API', () => {
  let server;
  before(async () => { server = await setupTestServer(); });
  after(async () => { if (server) await server.close(); });

  const json = (body) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body });

  // [qué, ruta, pedido, código esperado]
  const CASES = [
    ['una respuesta común', '/health', {}, 200],
    ['sin sesión', '/api/auth/me', {}, 401],
    ['una ruta que no existe', '/api/no-existe', {}, 404],
    ['un JSON roto', '/api/auth/login', json('{"email": '), 400],
    ['un cuerpo demasiado grande', '/api/auth/login', json(JSON.stringify({ x: 'a'.repeat(200 * 1024) })), 413],
    ['el aviso previo de CORS', '/api/projects', { method: 'OPTIONS', headers: { Origin: 'http://localhost:5173', 'Access-Control-Request-Method': 'POST' } }, 204],
  ];
  const check = async (path, options, status) => {
    const r = await fetch(server.baseUrl + path, options);
    assert.equal(r.status, status);
    for (const [name, value] of Object.entries(EXPECTED)) assert.equal(r.headers.get(name), value, name);
    assert.equal(r.headers.get('x-powered-by'), null, 'no dice con qué está hecha');
  };

  for (const [what, path, options, status] of CASES) test(what, () => check(path, options, status));

  test('un origen que no está permitido', async () => {
    // El control de CORS lee NODE_ENV en cada pedido: se cambia solo durante este test.
    const saved = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try { await check('/health', { headers: { Origin: 'https://otro.example' } }, 403); } finally { process.env.NODE_ENV = saved; }
  });
});
