// test/integration/projects-accepts-donations.test.js
//
// `accepts_donations` en los listados de voluntariados: sin el dato, la tarjeta de la portada y del Inicio ofrecía donar a una
// ONG que no puede recibir. El del detalle se prueba en donaciones-marketplace.test.js, y el de los voluntariados de una ONG,
// en ngo-profile-projects-shape.test.js (la misma forma que el listado).
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { setupTestServer } = require('./helpers');

describe('accepts_donations en los listados', () => {
  let server, baseUrl, db, maria;

  const get = async (path, headers = {}) => {
    const r = await fetch(`${baseUrl}${path}`, { headers });
    assert.equal(r.status, 200, path);
    return r.json();
  };
  const account = (ngoId, estado) => db.run(
    `INSERT INTO ngo_cuentas_mp (ngo_id, mp_user_id, access_token_cifrado, estado) VALUES ($1, $2, 'cifrado', $3)`,
    [ngoId, `mp-${ngoId}`, estado]);

  before(async () => {
    server = await setupTestServer({ seed: true });
    baseUrl = server.baseUrl;
    db = require('../../src/db');
    await account('ngo-1', 'activa');
    await account('ngo-2', 'requiere_reconexion');   // la tuvo, pero hoy no puede cobrar
    const r = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'maria@example.com', password: 'Password1' }),
    });
    maria = { Authorization: `Bearer ${(await r.json()).token}` };
  });
  after(async () => { if (server) await server.close(); });

  const right = (projects, path) => {
    for (const p of projects) assert.strictEqual(p.accepts_donations, p.ngo_id === 'ngo-1', `${path} ${p.id}`);
  };
  /** Además, en la lista tiene que haber de una ONG que recibe, de una que dejó de poder y de una que nunca vinculó. */
  const check = (projects, path) => {
    right(projects, path);
    const ngos = new Set(projects.map((p) => p.ngo_id));
    for (const id of ['ngo-1', 'ngo-2', 'ngo-3']) assert.ok(ngos.has(id), `${path}: falta un voluntariado de ${id}`);
  };

  test('GET /api/projects', async () => {
    check((await get('/api/projects?limit=100')).projects, '/api/projects');
  });

  test('GET /api/projects/recommended', async () => {
    const { recommendations } = await get('/api/projects/recommended?limit=30', maria);
    assert.ok(recommendations.length > 0);
    right(recommendations, '/api/projects/recommended');
  });

  test('GET /api/follows/feed y /api/follows/project', async () => {
    const { projects } = await get('/api/projects?limit=100');
    for (const ngo of ['ngo-1', 'ngo-2', 'ngo-3']) {
      const { id } = projects.find((p) => p.ngo_id === ngo);
      const r = await fetch(`${baseUrl}/api/follows/project/${id}`, { method: 'POST', headers: maria });
      assert.ok(r.status < 500, `seguir ${id} → ${r.status}`);   // en la semilla ya sigue a algunos
    }
    for (const path of ['/api/follows/feed?limit=50', '/api/follows/project']) check((await get(path, maria)).projects, path);
  });
});
