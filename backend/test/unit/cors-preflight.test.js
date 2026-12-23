// test/unit/cors-preflight.test.js — el navegador no pregunta permiso antes de cada pedido.
//
// El sitio y la API están en dominios distintos: antes de un pedido con sesión, el navegador manda un OPTIONS y espera la
// respuesta. Sin Access-Control-Max-Age la olvida a los 5 segundos y cada pantalla hace casi un viaje de más por pedido.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

let api, base;
before(async () => {
  Object.assign(process.env, { PORT: '0', NODE_ENV: 'test', CORS_ORIGINS: 'http://localhost:5173' });
  api = require('../../src/index').server;
  if (!api.listening) await new Promise((r) => { api.on('listening', r); });
  base = `http://localhost:${api.address().port}`;
});
after(() => new Promise((r) => { api.close(r); api.closeAllConnections(); }));

test('el permiso vale 2 horas, el máximo que Chrome acepta', async () => {
  const r = await fetch(`${base}/api/projects`, {
    method: 'OPTIONS',
    headers: { Origin: 'http://localhost:5173', 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'authorization' },
  });
  assert.equal(r.status, 204);
  assert.equal(r.headers.get('access-control-allow-origin'), 'http://localhost:5173');
  assert.equal(r.headers.get('access-control-max-age'), '7200');
});
