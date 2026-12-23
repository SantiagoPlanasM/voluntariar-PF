// test/integration/project-money-uses.test.js
//
// "A qué se destina el dinero" de un voluntariado (§359; DESIGN.md → Página del voluntariado, punto 8, y Donación,
// punto 4). La ONG dueña carga una lista de destinos (concepto + monto) al crear y al editar; la lista que viene
// REEMPLAZA a la anterior y, si no viene, no se toca. El detalle público la devuelve como money_uses.
//   API: money_uses: [{ concept, amount }]   Base: project_destinos (concepto, monto, orden).
// Reglas: concepto de 2 a 80 caracteres, monto > 0, hasta 10 destinos.
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { setupTestServer } = require('./helpers');

const BASE = {
  title: 'Huerta comunitaria', description: 'Armamos una huerta con el barrio y la escuela',
  location: 'Córdoba', type: 'fugaz', duration: '1 jornada', volunteers_needed: 10,
};
const USES = [
  { concept: 'Plantines', amount: 12000 },
  { concept: 'Herramientas', amount: 8500.5 },
];

describe('A qué se destina el dinero (money_uses)', () => {
  let server, db, ngoToken;

  const call = (path, { method = 'GET', body, token = ngoToken } = {}) => fetch(`${server.baseUrl}${path}`, {
    method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
  const create = (extra) => call('/api/projects', { method: 'POST', body: { ...BASE, ...extra } });
  const update = (id, body) => call(`/api/projects/${id}`, { method: 'PUT', body });
  const detail = async (id) => (await call(`/api/projects/${id}`, { token: null })).body.project;
  const rows = (id) => db.all('SELECT concepto, monto, orden FROM project_destinos WHERE project_id=$1 ORDER BY orden', [id])
    .then((rs) => rs.map((r) => ({ concepto: r.concepto, monto: Number(r.monto), orden: Number(r.orden) })));
  const projectCount = async () => Number((await db.get('SELECT COUNT(*) AS n FROM projects')).n);
  const login = async (email) => (await (await fetch(`${server.baseUrl}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'Password1' }),
  })).json()).token;

  before(async () => {
    server = await setupTestServer({ seed: true });
    db = require('../../src/db');
    ngoToken = await login('admin@sustentando.org');
  });
  after(async () => { if (server) await server.close(); });

  describe('alta (POST /api/projects)', () => {
    test('con destinos: se guardan en orden y el detalle público los devuelve como números', async () => {
      const r = await create({ money_uses: USES });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      const id = r.body.project.id;
      const p = await detail(id);
      assert.deepEqual(p.money_uses, USES);
      assert.equal(typeof p.money_uses[0].amount, 'number');
      assert.deepEqual(await rows(id), [
        { concepto: 'Plantines', monto: 12000, orden: 0 },
        { concepto: 'Herramientas', monto: 8500.5, orden: 1 },
      ]);
    });

    test('el detalle los ordena por `orden`, no por cómo quedaron guardadas las filas', async () => {
      const id = (await create({})).body.project.id;
      await db.run(`INSERT INTO project_destinos (id, project_id, concepto, monto, orden) VALUES ('d-2', $1, 'Segundo', 2, 1)`, [id]);
      await db.run(`INSERT INTO project_destinos (id, project_id, concepto, monto, orden) VALUES ('d-1', $1, 'Primero', 1, 0)`, [id]);
      assert.deepEqual((await detail(id)).money_uses, [{ concept: 'Primero', amount: 1 }, { concept: 'Segundo', amount: 2 }]);
    });

    test('sin destinos: el detalle devuelve una lista vacía', async () => {
      const r = await create({});
      assert.equal(r.status, 201);
      assert.deepEqual((await detail(r.body.project.id)).money_uses, []);
    });

    test('null es lo mismo que no mandar nada', async () => {
      const r = await create({ money_uses: null });
      assert.equal(r.status, 201);
      assert.deepEqual(await rows(r.body.project.id), []);
    });

    test('recorta el concepto y acepta el monto como texto de número (como los otros montos)', async () => {
      const r = await create({ money_uses: [{ concept: '  Transporte  ', amount: '3500' }] });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      assert.deepEqual((await detail(r.body.project.id)).money_uses, [{ concept: 'Transporte', amount: 3500 }]);
    });

    test('justo en los límites: 10 destinos, concepto de 2 y de 80 caracteres', async () => {
      const list = Array.from({ length: 10 }, (_, i) => ({ concept: `Destino ${i + 1}`, amount: i + 1 }));
      list[0].concept = 'Ab';
      list[1].concept = 'x'.repeat(80);
      const r = await create({ money_uses: list });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      assert.equal((await detail(r.body.project.id)).money_uses.length, 10);
    });

    const invalid = [
      ['no es una lista', 'Plantines', /lista/],
      ['más de 10', Array.from({ length: 11 }, (_, i) => ({ concept: `Destino ${i}`, amount: 1 })), /máximo 10/],
      ['un ítem que no es objeto', ['Plantines'], /concepto/],
      ['un ítem null', [null], /concepto/],
      ['concepto de 1 caracter (recortado)', [{ concept: '  A  ', amount: 10 }], /entre 2 y 80/],
      ['concepto de 81 caracteres', [{ concept: 'x'.repeat(81), amount: 10 }], /entre 2 y 80/],
      ['concepto que no es texto', [{ concept: 123, amount: 10 }], /concepto/],
      ['sin concepto', [{ amount: 10 }], /concepto/],
      ['monto 0', [{ concept: 'Plantines', amount: 0 }], /mayor a 0/],
      ['monto negativo', [{ concept: 'Plantines', amount: -5 }], /mayor a 0/],
      ['monto que no es número', [{ concept: 'Plantines', amount: 'mucho' }], /mayor a 0/],
      ['monto vacío', [{ concept: 'Plantines', amount: '' }], /mayor a 0/],
      ['sin monto', [{ concept: 'Plantines' }], /mayor a 0/],
      ['monto null', [{ concept: 'Plantines', amount: null }], /mayor a 0/],
      ['monto booleano', [{ concept: 'Plantines', amount: true }], /mayor a 0/],
      ['monto infinito (texto)', [{ concept: 'Plantines', amount: 'Infinity' }], /mayor a 0/],
      ['monto de menos de un centavo', [{ concept: 'Plantines', amount: 1e-50 }], /mayor a 0/],
      ['monto de casi un centavo', [{ concept: 'Plantines', amount: 0.009 }], /mayor a 0/],
      ['monto que no entra en la base', [{ concept: 'Plantines', amount: 1e39 }], /^El monto de cada destino del dinero puede ser hasta 1\.000\.000\.000$/],
      ['monto apenas pasado del tope', [{ concept: 'Plantines', amount: 1e9 + 1 }], /puede ser hasta 1\.000\.000\.000/],
    ];
    test('un centavo y mil millones entran', async () => {
      const list = [{ concept: 'Plantines', amount: 0.01 }, { concept: 'Herramientas', amount: 1e9 }];
      const r = await create({ money_uses: list });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      assert.deepEqual((await detail(r.body.project.id)).money_uses, list);
    });

    for (const [name, value, re] of invalid) {
      test(`rechaza ${name} con 400 y no crea el voluntariado`, async () => {
        const before = await projectCount();
        const r = await create({ money_uses: value });
        assert.equal(r.status, 400, JSON.stringify(r.body));
        assert.match(r.body.error, re);
        assert.equal(await projectCount(), before);
      });
    }
  });

  describe('edición (PUT /api/projects/:id)', () => {
    let id;
    before(async () => { id = (await create({ money_uses: USES })).body.project.id; });

    test('sin money_uses: la lista no se toca', async () => {
      const r = await update(id, { title: 'Huerta comunitaria 2' });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.deepEqual((await detail(id)).money_uses, USES);
    });

    test('con money_uses: reemplaza la lista entera, en el orden nuevo', async () => {
      const nueva = [{ concept: 'Semillas', amount: 2000 }, { concept: 'Plantines', amount: 15000 }, { concept: 'Agua', amount: 900 }];
      const r = await update(id, { money_uses: nueva });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.deepEqual((await detail(id)).money_uses, nueva);
      assert.deepEqual((await rows(id)).map((x) => x.orden), [0, 1, 2]);
    });

    test('una lista vacía la borra', async () => {
      await update(id, { money_uses: USES });
      const r = await update(id, { money_uses: [] });
      assert.equal(r.status, 200);
      assert.deepEqual((await detail(id)).money_uses, []);
    });

    test('inválida: 400 y la lista anterior queda igual', async () => {
      await update(id, { money_uses: USES });
      const r = await update(id, { money_uses: [{ concept: 'Plantines', amount: 0 }] });
      assert.equal(r.status, 400);
      assert.match(r.body.error, /mayor a 0/);
      assert.deepEqual((await detail(id)).money_uses, USES);
    });

    test('si el resto del cambio se rechaza (capacidad), la lista tampoco cambia', async () => {
      await update(id, { money_uses: USES });
      await db.run('UPDATE projects SET cupos_ocupados = 5 WHERE id=$1', [id]);
      const r = await update(id, { volunteers_needed: 2, money_uses: [{ concept: 'Otra cosa', amount: 1 }] });
      assert.equal(r.status, 400);
      assert.deepEqual((await detail(id)).money_uses, USES);
      await db.run('UPDATE projects SET cupos_ocupados = 0 WHERE id=$1', [id]);
    });
  });

  test('al borrar el voluntariado se borran sus destinos (ON DELETE CASCADE)', async () => {
    const id = (await create({ money_uses: USES })).body.project.id;
    const r = await call(`/api/projects/${id}`, { method: 'DELETE' });
    assert.equal(r.status, 200);
    assert.deepEqual(await rows(id), []);
  });
});
