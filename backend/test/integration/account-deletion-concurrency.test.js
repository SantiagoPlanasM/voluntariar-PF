// test/integration/account-deletion-concurrency.test.js
//
// Borrar la cuenta (POST /auth/delete-account) al mismo tiempo que otro pedido toca sus postulaciones o su foto:
//   - `cupos_ocupados` termina igual a las postulaciones aprobadas (regla 20), en cualquier orden;
//   - nadie recibe un 500: el que llega segundo espera al primero;
//   - se borra de Cloudinary la foto que quedó puesta, no la que había al empezar;
//   - dos personas que se siguen y se van a la vez no se traban.
const { test, describe, before, after, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { setupTestServer, waitUntil } = require('./helpers');
const { crossedRequests } = require('./crossed-requests');

describe('Borrar la cuenta a la vez que otro pedido toca sus postulaciones o su foto', () => {
  let server, baseUrl, db, ngo, cross, n = 0;

  const call = (path, { token, method = 'GET', body } = {}) => fetch(`${baseUrl}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
  const decide = (id, status) => call(`/api/enrollments/${id}`, { token: ngo, method: 'PATCH', body: { status } });

  // Directo en la base: el registro tiene un límite por hora.
  async function volunteer() {
    n += 1;
    const id = crypto.randomUUID();
    const user = { id, name: `Persona ${n}`, email: `borra-${n}@example.com`, role: 'volunteer' };
    await db.run('INSERT INTO users (id, name, email, password, role) VALUES ($1,$2,$3,$4,$5)', [id, user.name, user.email, 'x', user.role]);
    await db.run('INSERT INTO voluntarios (user_id, nombre, apellido) VALUES ($1,$2,$3)', [id, 'Persona', String(n)]);
    return { id, token: require('../../src/middleware/auth').signToken(user) };
  }
  async function apply(v, project) {
    const r = await call('/api/enrollments', { token: v.token, method: 'POST', body: { project_id: project } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body.enrollment.id;
  }
  /** Un voluntariado con 3 cupos y dos personas ya aprobadas (el contador no baja de 0: con ninguna, un error no se vería). */
  async function project() {
    const id = crypto.randomUUID();
    await db.run(`INSERT INTO projects (id, ngo_id, titulo, descripcion, ubicacion, duracion, cupos)
                  VALUES ($1,'ngo-1','Prueba','Un voluntariado de prueba','Córdoba','1 jornada',3)`, [id]);
    for (let i = 0; i < 2; i++) assert.equal((await decide(await apply(await volunteer(), id), 'approved')).status, 200);
    return id;
  }
  /** Confirma el borrado con un código recién hecho (como el que llega por mail). */
  async function deleteAccount(v) {
    const raw = crypto.randomBytes(32).toString('base64url');
    await db.run('INSERT INTO account_deletion_tokens (token_hash, user_id, expires_at) VALUES ($1,$2,$3)',
      [crypto.createHash('sha256').update(raw).digest('hex'), v.id, new Date(Date.now() + 3600_000).toISOString()]);
    return () => call('/api/auth/delete-account', { method: 'POST', body: { token: raw } });
  }
  async function assertSlots(id, expected) {
    const p = await db.get(
      `SELECT p.cupos_ocupados, (SELECT COUNT(*)::int FROM enrollments e WHERE e.project_id = p.id AND e.status = 'approved') AS aprobadas
       FROM projects p WHERE p.id=$1`, [id]);
    assert.deepEqual({ ...p }, { cupos_ocupados: expected, aprobadas: expected }, 'el contador es igual a las aprobadas');
  }

  before(async () => {
    server = await setupTestServer({ seed: true });
    baseUrl = server.baseUrl;
    db = require('../../src/db');
    cross = crossedRequests(db);
    for (const level of ['error', 'warn']) mock.method(console, level, () => {});   // avisos a una cuenta que ya no está, mails sin clave
    ngo = (await call('/api/auth/login', { method: 'POST', body: { email: 'admin@sustentando.org', password: 'Password1' } })).body.token;
  });
  after(async () => { mock.restoreAll(); if (server) await server.close(); });
  beforeEach(() => cross.open());
  afterEach(() => cross.close());

  for (const [status, from, title] of [['approved', 'pending', 'la acepta'], ['rejected', 'approved', 'la rechaza después de aceptarla']]) {
    test(`mientras la ONG ${title}: el contador queda igual a las aprobadas`, async () => {
      const p = await project();
      const v = await volunteer();
      const id = await apply(v, p);
      if (from === 'approved') assert.equal((await decide(id, 'approved')).status, 200);
      const confirm = await deleteAccount(v);

      await cross.hold('SELECT 1 FROM projects WHERE id=$1 FOR UPDATE', [p]);
      const decision = decide(id, status);
      await cross.untilWaiting(1);
      const deletion = confirm();
      await cross.untilWaiting(2);
      await cross.release();

      assert.deepEqual([(await decision).status, (await deletion).status], [200, 200]);
      await assertSlots(p, 2);
    });
  }

  test('si el borrado empezó antes que la decisión, la ONG recibe un aviso claro y no un error', async () => {
    const p = await project();
    const v = await volunteer();
    const id = await apply(v, p);
    assert.equal((await decide(id, 'approved')).status, 200);
    // Sigue al voluntariado y a otra persona: el borrado también corrige esos contadores.
    const other = await volunteer();
    assert.equal((await call(`/api/follows/project/${p}`, { token: v.token, method: 'POST' })).status, 200);
    assert.equal((await call(`/api/follows/volunteer/${other.id}`, { token: v.token, method: 'POST' })).status, 200);
    const confirm = await deleteAccount(v);

    await cross.hold('SELECT 1 FROM voluntarios WHERE user_id=$1 FOR UPDATE', [other.id]);
    const deletion = confirm();
    await cross.untilWaiting(1);
    const decision = decide(id, 'rejected');
    await cross.untilWaiting(2);
    await cross.release();

    assert.equal((await deletion).status, 200);
    assert.deepEqual(await decision,
      { status: 409, body: { error: 'La inscripción cambió mientras la revisabas. Actualizá la pantalla e intentá de nuevo.' } });
    await assertSlots(p, 2);
    assert.equal((await db.get('SELECT followers FROM projects WHERE id=$1', [p])).followers, 0);
    assert.equal((await db.get('SELECT followers FROM voluntarios WHERE user_id=$1', [other.id])).followers, 0);
  });

  test('una postulación nueva no se cuela mientras se borra la cuenta', async () => {
    const p = await project();
    const v = await volunteer();
    const other = await volunteer();
    assert.equal((await call(`/api/follows/volunteer/${other.id}`, { token: v.token, method: 'POST' })).status, 200);
    const confirm = await deleteAccount(v);

    await cross.hold('SELECT 1 FROM voluntarios WHERE user_id=$1 FOR UPDATE', [other.id]);
    const deletion = confirm();
    await cross.untilWaiting(1);
    const application = call('/api/enrollments', { token: v.token, method: 'POST', body: { project_id: p } });
    // Lo esperado es que quede esperando. Si entrara, la ONG podría aceptarla y ese cupo no lo liberaría nadie.
    let row;
    await waitUntil(async () => (row = await db.get('SELECT id FROM enrollments WHERE user_id=$1', [v.id])) || (await cross.waiting()) >= 2);
    if (row) await decide(row.id, 'approved');
    await cross.release();

    assert.equal((await deletion).status, 200);
    await application;
    assert.equal(row, undefined, 'la postulación esperó al borrado');
    await assertSlots(p, 2);
  });

  test('si la ONG le agenda una entrevista mientras borra su cuenta, recibe el motivo y el borrado termina', async () => {
    const projects = [await project(), await project()].sort();   // las borra en este orden: la que retiene el test, primero
    const v = await volunteer();
    const [held, id] = [await apply(v, projects[0]), await apply(v, projects[1])];
    const confirm = await deleteAccount(v);

    await cross.hold('SELECT 1 FROM enrollments WHERE id=$1 FOR UPDATE', [held]);
    const deletion = confirm();
    await cross.untilWaiting(1);   // ya tomó su cuenta, y todavía no la segunda postulación
    const interview = call(`/api/enrollments/${id}/entrevista`, { token: ngo, method: 'POST', body: { date: '2030-03-10', time: '18:00', place: 'Sede' } });
    await cross.untilWaiting(2);
    await cross.release();

    assert.equal((await deletion).status, 200);
    assert.deepEqual(await interview,
      { status: 409, body: { error: 'Esta postulación ya no está: puede que la persona la haya cancelado. Actualizá la pantalla.' } });
    assert.equal(await db.get('SELECT 1 AS x FROM users WHERE id=$1', [v.id]), undefined);
  });

  test('si la ONG cancela el voluntariado mientras borra su cuenta alguien con entrevista ahí, terminan los dos', async () => {
    for (const deletionFirst of [true, false]) {
      const p = await project();
      const v = await volunteer();
      const id = await apply(v, p);
      const interview = { date: '2030-03-10', time: '18:00', place: 'Sede' };
      assert.equal((await call(`/api/enrollments/${id}/entrevista`, { token: ngo, method: 'POST', body: interview })).status, 201);
      // Sigue a la ONG y al voluntariado: el borrado también corrige esos contadores.
      for (const followed of ['ngo/ngo-1', `project/${p}`])
        assert.equal((await call(`/api/follows/${followed}`, { token: v.token, method: 'POST' })).status, 200);
      const confirm = await deleteAccount(v);
      const cancel = () => call(`/api/projects/${p}`, { token: ngo, method: 'PUT', body: { status: 'cancelled' } });

      // El borrado queda esperando en la ONG, con la postulación ya tomada; la cancelación, en la entrevista.
      const answers = deletionFirst
        ? await cross.crossing(`SELECT 1 FROM ngos WHERE id='ngo-1' FOR UPDATE`, [], confirm, cancel)
        : await cross.crossing('SELECT 1 FROM reuniones WHERE enrollment_id=$1 FOR UPDATE', [id], cancel, confirm);

      assert.deepEqual(answers.map((r) => r.status), [200, 200], JSON.stringify(answers.map((r) => r.body.error)));
      const { status, followers } = await db.get('SELECT status, followers FROM projects WHERE id=$1', [p]);
      assert.deepEqual({ status, followers }, { status: 'cancelled', followers: 0 });
      assert.deepEqual(await db.all('SELECT 1 FROM reuniones WHERE enrollment_id=$1', [id]), [], 'la entrevista se fue con la cuenta');
      await assertSlots(p, 2);
    }
  });

  test('dos personas que se siguen borran su cuenta a la vez: se borran las dos', async () => {
    const p = await project();
    const [one, two] = [await volunteer(), await volunteer()];
    assert.equal((await decide(await apply(one, p), 'approved')).status, 200);
    for (const [who, followed] of [[one, two], [two, one]])
      assert.equal((await call(`/api/follows/volunteer/${followed.id}`, { token: who.token, method: 'POST' })).status, 200);
    const [confirmOne, confirmTwo] = [await deleteAccount(one), await deleteAccount(two)];

    // La primera queda esperando en el voluntariado, cuando ya corrigió los seguidores de la segunda.
    const answers = await cross.crossing('SELECT 1 FROM projects WHERE id=$1 FOR UPDATE', [p], confirmOne, confirmTwo);

    assert.deepEqual(answers.map((r) => r.status), [200, 200], JSON.stringify(answers.map((r) => r.body)));
    assert.deepEqual(await db.all('SELECT id FROM users WHERE id = ANY($1)', [[one.id, two.id]]), []);
    await assertSlots(p, 2);
  });

  test('si justo se estaba cambiando la foto, se borra la que quedó puesta', async () => {
    const storage = require('../../src/lib/storage');
    const configured = mock.method(storage, 'isConfigured', () => true);
    const deleteImage = mock.method(storage, 'deleteImage', async () => true);
    const v = await volunteer();
    await db.run(`UPDATE users SET avatar_provider_id='test/antes' WHERE id=$1`, [v.id]);
    const confirm = await deleteAccount(v);

    await cross.hold(`UPDATE users SET avatar_provider_id='test/ahora' WHERE id=$1`, [v.id]);
    const deletion = confirm();
    await cross.untilWaiting(1);
    await cross.release();

    assert.equal((await deletion).status, 200);
    assert.deepEqual(deleteImage.mock.calls.map((c) => c.arguments[0]), ['test/ahora']);
    configured.mock.restore();
    deleteImage.mock.restore();
  });
});
