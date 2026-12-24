// test/integration/patrocinio-cada-parte.test.js
//
// Lo que cada parte sabe de un acuerdo de patrocinio: a quién le toca aceptar; en la lista de la ONG, qué ofrece la empresa;
// con un aviso, que la otra parte cambió los puntos; con quién seguir hablando; y, en la página del voluntariado, que ya
// propuso (los demás no se enteran de una propuesta pendiente).
const { test, describe, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { setupTestServer } = require('./helpers');

let server, db, company, ngo, otherNgo, empresaId;
let seq = 0;

const call = (path, { token, method = 'GET', body } = {}) =>
  fetch(`${server.baseUrl}/api${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
const ok = async (request, status = 200) => {
  const r = await request;
  assert.equal(r.status, status, JSON.stringify(r.body));
  return r.body;
};
const login = async (email) => (await ok(call('/auth/login', { method: 'POST', body: { email, password: 'Password1' } }))).token;

before(async () => {
  server = await setupTestServer({ seed: true });
  db = require('../../src/db');
  [company, ngo, otherNgo] = await Promise.all(['admin@techcorp.com', 'admin@sustentando.org', 'admin@greencba.org'].map(login));
  empresaId = (await db.get(`SELECT id FROM empresas WHERE user_id='user-comp-1'`)).id;
});
after(async () => { if (server) await server.close(); });
beforeEach(() => { require('../../src/routes/empresas').proposalLimiter.reset('user-comp-1'); });   // más de 20 propuestas por hora

const newProject = async () => (await ok(call('/projects', {
  token: ngo, method: 'POST',
  body: { title: `Cada parte ${++seq}`, description: 'Voluntariado de prueba para el acuerdo', location: 'Córdoba',
    type: 'fugaz', duration: '1 día', volunteers_needed: 5, category: 'Medio Ambiente' },
}), 201)).project.id;
const propose = (projectId, points) =>
  ok(call('/empresas/me/patrocinios', { token: company, method: 'POST', body: { project_id: projectId, points } }), 201);
const accept = (projectId, token, version) =>
  ok(call(`/patrocinios/${empresaId}/${projectId}/aceptar`, { token, method: 'POST', body: { version } }));
const save = (projectId, token, version, changes) =>
  call(`/patrocinios/${empresaId}/${projectId}/cambios`, { token, method: 'POST', body: { version, changes } });
const add = (detail, extra = {}) => ({ action: 'add', type: 'supplies', detail, ...extra });

describe('A quién le toca aceptar', () => {
  /** Si esa parte ya aceptó la versión vigente, según su lista de acuerdos y según el Panel de la empresa. */
  const accepted = async (projectId) => {
    const [mine, panel, theirs] = await Promise.all([
      ok(call('/empresas/me/patrocinios', { token: company })), ok(call('/empresas/me/dashboard', { token: company })),
      ok(call('/ngos/me/patrocinios', { token: ngo })),
    ]);
    const of = (rows) => rows.find((r) => r.project_id === projectId).my_accepted;
    return { company: of(mine.patrocinios), panel: of(panel.projects), ngo: of(theirs.patrocinios) };
  };

  test('cada lista dice si esa parte ya aceptó la versión vigente; una versión nueva no la aceptó nadie', async () => {
    const projectId = await newProject();
    await propose(projectId);
    assert.deepEqual(await accepted(projectId), { company: true, panel: true, ngo: false }, 'proponer cuenta como aceptar');

    await ok(save(projectId, ngo, 1, [add('Guantes')]));
    assert.deepEqual(await accepted(projectId), { company: false, panel: false, ngo: false }, 'tampoco quien guardó el cambio');

    await accept(projectId, ngo, 2);
    assert.deepEqual(await accepted(projectId), { company: false, panel: false, ngo: true });

    await accept(projectId, company, 2);
    assert.deepEqual(await accepted(projectId), { company: true, panel: true, ngo: true }, 'cerrado: la aceptaron las dos');
  });
});

describe('Qué ofrece la empresa, en la lista de la ONG', () => {
  const rows = async (token) => (await ok(call('/ngos/me/patrocinios', { token }))).patrocinios;
  const offer = async (projectId) => {
    const { offer_money, offer_points } = (await rows(ngo)).find((r) => r.project_id === projectId);
    return { offer_money, offer_points };
  };
  const money = (amount) => ({ type: 'money', detail: 'Aporte', amount });

  test('el dinero, sumado, y cuántos puntos más; lo que pone la ONG no cuenta', async () => {
    const projectId = await newProject();
    await propose(projectId, [money(900000), { type: 'volunteers', detail: '10 empleados' }, money(150000.5), { type: 'other', detail: 'Exclusividad' }]);
    assert.deepEqual(await offer(projectId), { offer_money: 1050000.5, offer_points: 2 });
    await ok(save(projectId, ngo, 1, [add('Guantes'), add('Agua')]));
    assert.deepEqual(await offer(projectId), { offer_money: 1050000.5, offer_points: 2 });
  });

  test('sin puntos de la empresa: cero y cero, también si la ONG ya puso los suyos', async () => {
    const projectId = await newProject();
    await propose(projectId);
    assert.deepEqual(await offer(projectId), { offer_money: 0, offer_points: 0 });
    await ok(save(projectId, ngo, 1, [add('Guantes')]));
    assert.deepEqual(await offer(projectId), { offer_money: 0, offer_points: 0 });
  });

  // La columna guarda unas siete cifras: sumada en la base, daría otro número que el que se ve al abrir el acuerdo.
  test('con montos grandes, el total es el mismo que muestra el acuerdo', async () => {
    const projectId = await newProject();
    await propose(projectId, [money(123456789), money(25500001), money(99.5)]);
    const { points } = (await ok(call(`/patrocinios/${empresaId}/${projectId}`, { token: ngo }))).agreement;
    assert.equal((await offer(projectId)).offer_money, points.reduce((sum, p) => sum + p.amount, 0));
  });

  test('un tercero no la ve: otra ONG no la tiene en su lista y un voluntario no puede pedirla', async () => {
    const projectId = await newProject();
    await propose(projectId, [money(5000)]);
    assert.equal((await rows(otherNgo)).some((r) => r.project_id === projectId), false);
    const volunteer = await login('maria@example.com');
    assert.equal((await call('/ngos/me/patrocinios', { token: volunteer })).status, 403);
  });
});

const ngoUser = async (projectId) =>
  (await db.get('SELECT n.user_id FROM projects p JOIN ngos n ON n.id = p.ngo_id WHERE p.id = $1', [projectId])).user_id;

// Cerrado el acuerdo, lo que sigue se habla en el chat.
test('el acuerdo le dice a cada parte cuál es la cuenta de la otra; un tercero no lo ve', async () => {
  const projectId = await newProject();
  await propose(projectId);
  const other = async (token) => (await ok(call(`/patrocinios/${empresaId}/${projectId}`, { token }))).agreement.other_user_id;
  assert.deepEqual([await other(company), await other(ngo)], [await ngoUser(projectId), 'user-comp-1']);
  assert.equal((await call(`/patrocinios/${empresaId}/${projectId}`, { token: otherNgo })).status, 404);
});

// Con la propuesta hecha, la página le seguía ofreciendo "Patrocinar este proyecto".
test('la página del voluntariado le muestra a la empresa su propuesta; los demás solo ven las aceptadas', async () => {
  const { token: otherCompany } = await ok(call('/auth/register', {
    method: 'POST', body: { name: 'Otra Corp SA', email: 'otra@corp.com', password: 'Password1', role: 'company' },
  }), 201);
  const others = {
    'sin sesión': undefined, 'otra empresa': otherCompany, 'la ONG dueña': ngo, 'otra ONG': otherNgo, 'una voluntaria': await login('maria@example.com'),
  };
  const page = async (projectId, token) => (await ok(call(`/projects/${projectId}`, { token }))).project;
  const check = async (projectId, status, isPublic) => {
    assert.deepEqual((await page(projectId, company)).my_sponsorship, status && { company_id: empresaId, status });
    for (const [who, token] of Object.entries(others)) {
      const seen = await page(projectId, token);
      assert.equal(seen.my_sponsorship, null, `${who}, ${status}`);
      assert.equal(JSON.stringify(seen).includes(empresaId), isPublic, `${who}, ${status}: si la respuesta nombra a la empresa`);
    }
  };

  const projectId = await newProject();
  await check(projectId, null, false);
  await propose(projectId);
  await check(projectId, 'propuesto', false);
  await accept(projectId, ngo, 1);
  await check(projectId, 'aceptado', true);

  const rejected = await newProject();
  await propose(rejected);
  await ok(call(`/patrocinios/${empresaId}/${rejected}/rechazar`, { token: ngo, method: 'POST' }));
  await check(rejected, 'rechazado', false);
});

// Guardar cambios le baja la aceptación a la otra parte: sin aviso, sigue creyendo que ya aceptó.
describe('Cambiar los puntos le avisa a la otra parte', () => {
  const notices = async (projectId) => (await db.all(
    `SELECT user_id, title, body, data FROM notifications WHERE type = 'sponsorship_changed' ORDER BY created_at`
  )).filter((n) => n.data.project_id === projectId);

  test('uno por guardado, no por punto: quién, en qué voluntariado, la versión y con qué abrir el acuerdo', async () => {
    const projectId = await newProject();
    const title = `Cada parte ${seq}`;
    await propose(projectId);
    assert.deepEqual(await notices(projectId), [], 'proponer tiene su propio aviso');
    await ok(save(projectId, ngo, 1, [add('Guantes'), add('Agua')]));
    await ok(save(projectId, company, 2, [add('Palas')]));
    const data = { project_id: projectId, empresa_id: empresaId };
    assert.deepEqual(await notices(projectId), [
      { user_id: 'user-comp-1', title: `Sustentando cambió el acuerdo de "${title}"`,
        body: 'Revisá la versión 2: la tienen que aceptar las dos partes.', data },
      { user_id: await ngoUser(projectId), title: `TechCorp cambió el acuerdo de "${title}"`,
        body: 'Revisá la versión 3: la tienen que aceptar las dos partes.', data },
    ]);
  });

  test('si no se guardó, no avisa: versión vieja, nada que cambiar, un punto ajeno o el acuerdo cerrado', async () => {
    const projectId = await newProject();
    await propose(projectId, [{ type: 'supplies', detail: 'Palas' }]);
    const { points: [point] } = (await ok(call(`/patrocinios/${empresaId}/${projectId}`, { token: company }))).agreement;
    const status = async (...args) => (await save(projectId, ...args)).status;
    assert.equal(await status(company, 2, [add('Agua')]), 409);
    assert.equal(await status(company, 1, [{ action: 'edit', point_id: point.id, detail: 'Palas' }]), 400);
    assert.equal(await status(ngo, 1, [{ action: 'remove', point_id: point.id }]), 404);
    await accept(projectId, ngo, 1);
    assert.equal(await status(ngo, 1, [add('Agua')]), 409);
    assert.deepEqual(await notices(projectId), []);
  });

  test('dos guardados y una aceptación a la vez: vale uno solo, y se avisa ese', async () => {
    for (let round = 0; round < 6; round += 1) {
      const projectId = await newProject();
      await propose(projectId);
      const [mine, theirs, accepted] = await Promise.all([
        save(projectId, company, 1, [add('Palas')]), save(projectId, ngo, 1, [add('Agua')]),
        call(`/patrocinios/${empresaId}/${projectId}/aceptar`, { token: ngo, method: 'POST', body: { version: 1 } }),
      ]);
      assert.deepEqual([mine, theirs, accepted].map((r) => r.status).sort(), [200, 409, 409], 'uno entra y los otros dos no');
      const { agreement } = await ok(call(`/patrocinios/${empresaId}/${projectId}`, { token: ngo }));
      const closed = accepted.status === 200;
      assert.deepEqual([agreement.status, agreement.version, agreement.points.length], closed ? ['aceptado', 1, 0] : ['propuesto', 2, 1]);
      const to = mine.status === 200 ? await ngoUser(projectId) : 'user-comp-1';
      assert.deepEqual((await notices(projectId)).map((n) => n.user_id), closed ? [] : [to]);
    }
  });
});
