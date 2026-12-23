// test/integration/patrocinio-version-vista.test.js
//
// Nadie acepta un acuerdo de patrocinio que no vio. Quien acepta dice qué versión tiene en pantalla: si el acuerdo ya es
// otro, 409 "El acuerdo cambió: revisalo de nuevo" y no se acepta nada. Para que eso alcance, un número de versión no se
// repite: si la empresa retira la propuesta y vuelve a proponer, la numeración sigue desde la que retiró.
const { test, describe, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { setupTestServer, waitUntil } = require('./helpers');

const STALE = 'El acuerdo cambió: revisalo de nuevo';
let server, db, company, ngo, empresaId;
let seq = 0;

const call = (path, { token, method = 'GET', body } = {}) =>
  fetch(`${server.baseUrl}/api${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
const login = async (email) => {
  const r = await call('/auth/login', { method: 'POST', body: { email, password: 'Password1' } });
  assert.equal(r.status, 200, `login ${email}`);
  return r.body.token;
};

before(async () => {
  server = await setupTestServer({ seed: true });
  db = require('../../src/db');
  [company, ngo] = await Promise.all(['admin@techcorp.com', 'admin@sustentando.org'].map(login));
  empresaId = (await db.get(`SELECT id FROM empresas WHERE user_id='user-comp-1'`)).id;
});
after(async () => { if (server) await server.close(); });
beforeEach(() => { require('../../src/routes/empresas').proposalLimiter.reset('user-comp-1'); });   // más de 20 propuestas por hora

const newProject = async () => {
  const r = await call('/projects', {
    token: ngo, method: 'POST',
    body: { title: `Versión vista ${++seq}`, description: 'Voluntariado de prueba para el acuerdo', location: 'Córdoba',
      type: 'fugaz', duration: '1 día', volunteers_needed: 5, category: 'Medio Ambiente' },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.project.id;
};
const money = (amount) => [{ type: 'money', detail: 'Aporte', amount }];
const propose = (projectId, points) =>
  call('/empresas/me/patrocinios', { token: company, method: 'POST', body: { project_id: projectId, points } });
const withdraw = (projectId) => call(`/empresas/me/patrocinios/${projectId}`, { token: company, method: 'DELETE' });
const agreement = async (projectId, token = ngo) => {
  const r = await call(`/patrocinios/${empresaId}/${projectId}`, { token });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.agreement;
};
const accept = (projectId, token, version) =>
  call(`/patrocinios/${empresaId}/${projectId}/aceptar`, { token, method: 'POST', body: { version } });
const change = (projectId, token, version, changes) =>
  call(`/patrocinios/${empresaId}/${projectId}/cambios`, { token, method: 'POST', body: { version, changes } });
const ok = async (request, status) => {
  const r = await request;
  assert.equal(r.status, status, JSON.stringify(r.body));
  return r;
};

describe('Retirar una propuesta de patrocinio y volver a proponer', () => {
  test('la ONG tenía abierta la primera: aceptarla es 409, y la propuesta nueva queda sin aceptar', async () => {
    const projectId = await newProject();
    await ok(propose(projectId, money(1000000)), 201);
    const seen = await agreement(projectId);
    await ok(withdraw(projectId), 200);
    await ok(propose(projectId, money(1000)), 201);

    const r = await accept(projectId, ngo, seen.version);
    assert.deepEqual([r.status, r.body.error], [409, STALE]);
    const now = await agreement(projectId);
    assert.deepEqual([now.status, now.accepted], ['propuesto', { company: true, ngo: false }]);
    assert.equal(now.version, seen.version + 1);
    assert.deepEqual(now.points.map((p) => p.amount), [1000]);

    const second = await ok(accept(projectId, ngo, now.version), 200);
    assert.equal(second.body.agreement.status, 'aceptado', 'con la versión que se ve, se acepta como siempre');
  });

  test('un borrador armado sobre la propuesta retirada tampoco se guarda en la nueva', async () => {
    const projectId = await newProject();
    await ok(propose(projectId), 201);
    const seen = await agreement(projectId);
    await ok(withdraw(projectId), 200);
    await ok(propose(projectId), 201);
    const r = await change(projectId, ngo, seen.version, [{ action: 'add', type: 'outreach', detail: 'Logo en remeras' }]);
    assert.deepEqual([r.status, r.body.error], [409, STALE]);
    assert.deepEqual((await agreement(projectId)).points, []);
  });

  test('la numeración sigue desde la última retirada, todas las veces; el historial arranca en la propuesta vigente', async () => {
    const projectId = await newProject();
    await ok(propose(projectId, money(500)), 201);
    let a = await agreement(projectId);
    assert.deepEqual([a.version, a.first_version], [1, 1], 'sin retiros, arranca en 1');
    await ok(change(projectId, ngo, 1, [{ action: 'add', type: 'outreach', detail: 'Logo' }]), 200);
    a = await agreement(projectId);
    assert.deepEqual([a.version, a.first_version], [2, 1]);

    for (const expected of [3, 4]) {
      await ok(withdraw(projectId), 200);
      await ok(propose(projectId, money(500 + expected)), 201);
      a = await agreement(projectId);
      assert.deepEqual([a.version, a.first_version], [expected, expected]);
      assert.deepEqual([a.accepted, a.accepted_versions], [{ company: true, ngo: false }, { company: expected, ngo: null }]);
      const { versions } = (await ok(call(`/patrocinios/${empresaId}/${projectId}/historial`, { token: ngo }), 200)).body;
      assert.deepEqual(versions.map((v) => v.version), [expected]);
      assert.deepEqual(versions[0].accepted_by.map((x) => x.side), ['company']);
      assert.deepEqual(versions[0].changes.map((c) => c.after.amount), [500 + expected]);
    }

    // Rechazada y vuelta a proponer: es la misma propuesta que sigue, no una nueva (su historial se conserva).
    await ok(call(`/patrocinios/${empresaId}/${projectId}/rechazar`, { token: ngo, method: 'POST' }), 200);
    await ok(propose(projectId), 201);
    a = await agreement(projectId);
    assert.deepEqual([a.version, a.first_version], [5, 4]);
  });

  test('cada voluntariado y cada empresa llevan su numeración', async () => {
    const [one, other] = [await newProject(), await newProject()];
    await ok(propose(one), 201);
    await ok(withdraw(one), 200);
    await ok(propose(other), 201);
    assert.equal((await agreement(other)).version, 1, 'el retiro de un voluntariado no mueve la del otro');
    await db.run(`INSERT INTO users (id, name, email, password, role) VALUES ('user-comp-v','Otra','otra-empresa-v@example.com','x','company')`);
    await db.run(`INSERT INTO empresas (id, user_id, nombre) VALUES ('empresa-v','user-comp-v','Otra empresa')`);
    await db.run(`INSERT INTO patrocinio_retiros (empresa_id, project_id, version) VALUES ('empresa-v',$1,40)`, [other]);
    await ok(withdraw(other), 200);
    await ok(propose(other), 201);
    assert.equal((await agreement(other)).version, 2, 'el retiro de otra empresa no mueve la mía');
  });

  test('dos retiros a la vez: uno responde 200 y el otro 404; retirar una ya decidida no guarda nada', async () => {
    const projectId = await newProject();
    await ok(propose(projectId), 201);
    const rs = await Promise.all([withdraw(projectId), withdraw(projectId)]);
    assert.deepEqual(rs.map((r) => r.status).sort((x, y) => x - y), [200, 404]);
    await ok(propose(projectId), 201);
    assert.equal((await agreement(projectId)).version, 2);
    await ok(accept(projectId, ngo, 2), 200);
    const late = await withdraw(projectId);
    assert.deepEqual([late.status, late.body.error], [404, 'Propuesta no encontrada o ya decidida']);
    const { version } = await db.get('SELECT version FROM patrocinio_retiros WHERE empresa_id=$1 AND project_id=$2', [empresaId, projectId]);
    assert.equal(Number(version), 1);
  });

  // Una propuesta que esperaba a que terminara un retiro: la versión se calcula con el retiro ya guardado.
  test('una propuesta que se cruza con un retiro en curso arranca después de la versión retirada', async () => {
    const projectId = await newProject();
    const other = await db.pool.connect();
    try {
      await other.query('BEGIN');
      await other.query(`INSERT INTO empresa_voluntariados (empresa_id, project_id, estado, version) VALUES ($1,$2,'propuesto',7)`, [empresaId, projectId]);
      const late = propose(projectId);
      await waitUntil(async () => (await db.all('SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))', [other.processID])).length > 0);
      await other.query('DELETE FROM empresa_voluntariados WHERE empresa_id=$1 AND project_id=$2', [empresaId, projectId]);
      await other.query('INSERT INTO patrocinio_retiros (empresa_id, project_id, version) VALUES ($1,$2,7)', [empresaId, projectId]);
      await other.query('COMMIT');
      await ok(late, 201);
    } finally { other.release(true); }   // true: si algo falló, la conexión no vuelve al pool con la transacción abierta
    const a = await agreement(projectId);
    assert.deepEqual([a.version, a.accepted.company], [8, true]);
  });
});

describe('Aceptar desde la lista de propuestas de la ONG', () => {
  const RELOAD = 'Recargá la página para ver el acuerdo como está ahora y volvé a aceptarlo';
  const row = async (projectId, path = '/ngos/me/patrocinios', token = ngo) =>
    (await ok(call(path, { token }), 200)).body.patrocinios.find((p) => p.project_id === projectId);
  const decide = (projectId, body) => call(`/ngos/me/patrocinios/${empresaId}/${projectId}`, { token: ngo, method: 'PATCH', body });
  const companyNotices = async (projectId) => (await db.all(
    `SELECT type, data FROM notifications WHERE user_id='user-comp-1' AND type IN ('sponsor_accepted','sponsorship_accepted_by_other')`))
    .filter((n) => n.data?.project_id === projectId).map((n) => n.type);

  test('la lista dice qué versión muestra (la de la ONG y la de la empresa), y con esa se acepta', async () => {
    const projectId = await newProject();
    await ok(propose(projectId, money(1000)), 201);
    assert.equal((await row(projectId)).version, 1);
    assert.equal((await row(projectId, '/empresas/me/patrocinios', company)).version, 1);
    const r = await ok(decide(projectId, { estado: 'aceptado', version: 1 }), 200);
    assert.equal(r.body.message, 'Propuesta aceptada');
    assert.equal((await agreement(projectId)).status, 'aceptado');
  });

  test('si el acuerdo cambió con la lista abierta: 409, no se acepta ni se avisa nada, y la lista trae la versión nueva', async () => {
    const projectId = await newProject();
    await ok(propose(projectId, money(1000000)), 201);
    const shown = await row(projectId);
    const [point] = (await agreement(projectId, company)).points;
    await ok(change(projectId, company, 1, [{ action: 'edit', point_id: point.id, amount: 1000 }]), 200);
    await ok(accept(projectId, company, 2), 200);

    const r = await decide(projectId, { estado: 'aceptado', version: shown.version });
    assert.deepEqual([r.status, r.body.error], [409, STALE]);
    const now = await agreement(projectId);
    assert.deepEqual([now.status, now.accepted], ['propuesto', { company: true, ngo: false }]);
    assert.deepEqual(await companyNotices(projectId), []);

    const again = await row(projectId);
    assert.equal(again.version, 2);
    await ok(decide(projectId, { estado: 'aceptado', version: again.version }), 200);
    assert.equal((await agreement(projectId)).status, 'aceptado');
    assert.deepEqual(await companyNotices(projectId), ['sponsor_accepted']);
  });

  test('sin decir la versión (una pantalla abierta desde antes) o con una inválida: 400 con qué hacer, y no se acepta nada', async () => {
    const projectId = await newProject();
    await ok(propose(projectId), 201);
    for (const version of [undefined, null, 0, -1, 1.5, '1', [1]]) {
      const r = await decide(projectId, { estado: 'aceptado', version });
      assert.deepEqual([r.status, r.body.error], [400, RELOAD], JSON.stringify(version));
    }
    assert.deepEqual((await agreement(projectId)).accepted, { company: true, ngo: false });
  });

  test('rechazar no necesita la versión', async () => {
    const projectId = await newProject();
    await ok(propose(projectId), 201);
    const r = await ok(decide(projectId, { estado: 'rechazado' }), 200);
    assert.equal(r.body.message, 'Propuesta rechazada');
    assert.equal((await agreement(projectId)).status, 'rechazado');
  });
});
