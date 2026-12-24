// test/integration/patrocinio-voluntariado-inactivo.test.js
//
// Un patrocinio se propone y se acepta solo con el voluntariado activo. Con uno cancelado o finalizado, 409 con el motivo y
// nada cambia; rechazar, retirar y charlar siguen andando. Se mira con la fila del voluntariado tomada: si lo están
// cancelando en ese momento, el pedido espera y decide con el estado que quedó.
const { test, describe, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { setupTestServer } = require('./helpers');
const { whileRowLocked } = require('./crossed-requests');

const INACTIVE = {
  cancelled: 'El voluntariado está cancelado: no se puede acordar un patrocinio',
  completed: 'El voluntariado está finalizado: no se puede acordar un patrocinio',
};
let server, db, company, ngo, empresaId;
let seq = 0;

const call = (path, { token, method = 'GET', body } = {}) =>
  fetch(`${server.baseUrl}/api${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
const login = async (email) => (await call('/auth/login', { method: 'POST', body: { email, password: 'Password1' } })).body.token;
const ok = async (request, status = 200) => {
  const r = await request;
  assert.equal(r.status, status, JSON.stringify(r.body));
  return r;
};
const refused = async (request, status) => {
  const r = await request;
  assert.deepEqual([r.status, r.body.error], [409, INACTIVE[status]]);
};

before(async () => {
  server = await setupTestServer({ seed: true });
  db = require('../../src/db');
  [company, ngo] = await Promise.all(['admin@techcorp.com', 'admin@sustentando.org'].map(login));
  empresaId = (await db.get(`SELECT id FROM empresas WHERE user_id='user-comp-1'`)).id;
});
after(async () => { if (server) await server.close(); });
beforeEach(() => { require('../../src/routes/empresas').proposalLimiter.reset('user-comp-1'); });   // más de 20 propuestas por hora

const newProject = async () => (await ok(call('/projects', {
  token: ngo, method: 'POST',
  body: { title: `Inactivo ${++seq}`, description: 'Voluntariado de prueba para el acuerdo', location: 'Córdoba',
    type: 'fugaz', duration: '1 día', volunteers_needed: 5, category: 'Medio Ambiente' },
}), 201)).body.project.id;
const setStatus = (id, status) => ok(call(`/projects/${id}`, { token: ngo, method: 'PUT', body: { status } }));
const propose = (project_id) => call('/empresas/me/patrocinios', { token: company, method: 'POST', body: { project_id } });
const accept = (id, token, version = 1) => call(`/patrocinios/${empresaId}/${id}/aceptar`, { token, method: 'POST', body: { version } });
const decide = (id, estado) => call(`/ngos/me/patrocinios/${empresaId}/${id}`, { token: ngo, method: 'PATCH', body: { estado, version: 1 } });
const reject = (id) => call(`/patrocinios/${empresaId}/${id}/rechazar`, { token: ngo, method: 'POST' });
const row = (id) => db.get('SELECT estado, version, acepta_ong_version FROM empresa_voluntariados WHERE empresa_id=$1 AND project_id=$2', [empresaId, id]);
const notices = async (id) => (await db.all(`SELECT type, data FROM notifications WHERE type LIKE 'sponsor%'`))
  .filter((n) => n.data?.project_id === id).map((n) => n.type).sort();

for (const status of ['cancelled', 'completed']) {
  describe(`Con el voluntariado en ${status}`, () => {
    test('la ONG no puede aceptar, ni desde el acuerdo ni desde la lista, y nadie recibe un aviso', async () => {
      const id = await newProject();
      await ok(propose(id), 201);
      await setStatus(id, status);
      await refused(accept(id, ngo), status);
      await refused(decide(id, 'aceptado'), status);
      const { estado, acepta_ong_version } = await row(id);
      assert.deepEqual([estado, acepta_ong_version], ['propuesto', null]);
      assert.deepEqual(await notices(id), ['sponsor_proposal']);
    });

    test('la empresa tampoco, aunque la ONG ya hubiera aceptado', async () => {
      const id = await newProject();
      await ok(propose(id), 201);
      await ok(call(`/patrocinios/${empresaId}/${id}/cambios`, {
        token: ngo, method: 'POST', body: { version: 1, changes: [{ action: 'add', type: 'outreach', detail: 'Logo' }] },
      }));
      await ok(accept(id, ngo, 2));
      await setStatus(id, status);
      await refused(accept(id, company, 2), status);
      assert.equal((await row(id)).estado, 'propuesto');
    });

    // Para que nadie lea "Te toca aceptar" en uno que ya no se puede.
    test('las listas de las dos partes, el Panel y el acuerdo dicen cómo está el voluntariado', async () => {
      const id = await newProject();
      await ok(propose(id), 201);
      await setStatus(id, status);
      const row = async (path, token, rows) => (await ok(call(path, { token }))).body[rows].find((r) => r.project_id === id).project_status;
      assert.deepEqual([
        await row('/empresas/me/patrocinios', company, 'patrocinios'), await row('/empresas/me/dashboard', company, 'projects'),
        await row('/ngos/me/patrocinios', ngo, 'patrocinios'),
        (await ok(call(`/patrocinios/${empresaId}/${id}`, { token: ngo }))).body.agreement.project_status,
      ], [status, status, status, status]);
    });

    test('no se propone, ni de nuevo una que se había rechazado', async () => {
      const [fresh, rejected] = [await newProject(), await newProject()];
      await ok(propose(rejected), 201);
      await ok(reject(rejected));
      await setStatus(fresh, status);
      await setStatus(rejected, status);
      await refused(propose(fresh), status);
      assert.equal(await row(fresh), undefined);
      await refused(propose(rejected), status);
      const { estado, version } = await row(rejected);
      assert.deepEqual([estado, Number(version)], ['rechazado', 1]);
      assert.deepEqual(await notices(fresh), []);
    });

    test('rechazar, retirar y escribir siguen andando; si se vuelve a activar, se acepta', async () => {
      const [a, b, c] = [await newProject(), await newProject(), await newProject()];
      for (const id of [a, b, c]) { await ok(propose(id), 201); await setStatus(id, status); }
      await ok(call(`/patrocinios/${empresaId}/${a}/mensajes`, { token: ngo, method: 'POST', body: { body: 'Lo suspendimos' } }), 201);
      await ok(decide(a, 'rechazado'));
      await ok(call(`/empresas/me/patrocinios/${b}`, { token: company, method: 'DELETE' }));
      await setStatus(c, 'active');
      const r = await ok(accept(c, ngo));
      assert.equal(r.body.agreement.status, 'aceptado');
    });
  });
}

test('un voluntariado que no existe: 404', async () => {
  const r = await propose('no-existe');
  assert.deepEqual([r.status, r.body.error], [404, 'Proyecto no encontrado']);
});

describe('Mientras el voluntariado se está cancelando', () => {
  /** Corre `request` con la cancelación hecha y sin confirmar, y la termina con `end`. Devuelve la respuesta. */
  const during = (id, request, end, sql = `UPDATE projects SET status='cancelled' WHERE id=$1`) =>
    whileRowLocked(db, sql, [id], request, (query) => query(end));
  const actions = {
    'aceptar desde el acuerdo': { prepare: (id) => ok(propose(id), 201), run: (id) => accept(id, ngo), done: 200, before: 'propuesto', after: 'aceptado' },
    'aceptar desde la lista': { prepare: (id) => ok(propose(id), 201), run: (id) => decide(id, 'aceptado'), done: 200, before: 'propuesto', after: 'aceptado' },
    'proponer': { prepare: async () => {}, run: propose, done: 201, before: undefined, after: 'propuesto' },
    'volver a proponer': {
      prepare: async (id) => { await ok(propose(id), 201); await ok(reject(id)); },
      run: propose, done: 201, before: 'rechazado', after: 'propuesto',
    },
  };
  for (const [name, { prepare, run, done, before: untouched, after: changed }] of Object.entries(actions)) {
    test(`${name}: espera a que termine y decide con el estado que quedó`, async () => {
      const [cancelled, kept] = [await newProject(), await newProject()];
      await prepare(cancelled);
      await prepare(kept);
      await refused(during(cancelled, () => run(cancelled), 'COMMIT'), 'cancelled');
      assert.equal((await row(cancelled))?.estado, untouched);
      await ok(during(kept, () => run(kept), 'ROLLBACK'), done);
      assert.equal((await row(kept)).estado, changed);
    });
  }

  test('si en lugar de cancelarlo lo están borrando, proponer es 404', async () => {
    const id = await newProject();
    const r = await during(id, () => propose(id), 'COMMIT', 'DELETE FROM projects WHERE id=$1');
    assert.deepEqual([r.status, r.body.error], [404, 'Proyecto no encontrado']);
  });
});
