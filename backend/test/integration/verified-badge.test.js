// test/integration/verified-badge.test.js
//
// T12 (§347): la insignia de ONG validada en los endpoints que nombran una ONG y no mandaban el dato.
// La forma es la de §317: `verified` cuando el objeto ES la ONG (o su usuario) y `ngo_verified` cuando la ONG es de
// otro recurso (voluntariado, postulación, notificación). Siempre boolean (en SQLite el EXISTS da 0/1).
// Sustentando (ngo-1) queda aprobada; Green Córdoba (ngo-2), en revisión: no alcanza con haber pedido la validación.
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { setupTestServer } = require('./helpers');

describe('Insignia de ONG validada (T12)', () => {
  let server, baseUrl, db, maria, ngo1, ngo2;

  const login = async (email) => {
    const r = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'Password1' }),
    });
    const b = await r.json();
    assert.ok(b.token, `login ${email}`);
    return { token: b.token, id: b.user.id };
  };
  const call = async (who, path, { method = 'GET', body } = {}) => {
    const r = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${who.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const ok = async (who, path, opts) => {
    const r = await call(who, path, opts);
    assert.ok(r.status === 200 || r.status === 201, `${path} → ${r.status} ${JSON.stringify(r.body)}`);
    return r.body;
  };
  const validation = (ngoId, estado) => db.run(
    `INSERT INTO ngo_validaciones (ngo_id, cuit, personeria, estatuto_id, constancia_id, estado)
     VALUES ($1, '30-71234567-1', 'fundacion', 'doc-e', 'doc-c', $2)`, [ngoId, estado]);

  before(async () => {
    server = await setupTestServer({ seed: true });
    baseUrl = server.baseUrl;
    db = require('../../src/db');
    await validation('ngo-1', 'aprobada');
    await validation('ngo-2', 'en_revision');
    [maria, ngo1, ngo2] = await Promise.all(
      ['maria@example.com', 'admin@sustentando.org', 'admin@greencba.org'].map(login));
  });
  after(async () => { if (server) await server.close(); });

  test('GET /api/ngos: `verified` en cada ONG de la lista', async () => {
    const { ngos } = await ok(maria, '/api/ngos');
    const byId = Object.fromEntries(ngos.map((n) => [n.id, n]));
    assert.strictEqual(byId['ngo-1'].verified, true);
    assert.strictEqual(byId['ngo-2'].verified, false);
  });

  test('GET /api/follows/ngo: `verified` en las ONG que sigo', async () => {
    for (const id of ['ngo-1', 'ngo-2']) {
      const r = await call(maria, `/api/follows/ngo/${id}`, { method: 'POST' });
      assert.ok(r.status < 500, `seguir ${id} → ${r.status}`);   // ya seguida en la semilla: no importa
    }
    const { ngos } = await ok(maria, '/api/follows/ngo');
    const byId = Object.fromEntries(ngos.map((n) => [n.id, n]));
    assert.strictEqual(byId['ngo-1'].verified, true);
    assert.strictEqual(byId['ngo-2'].verified, false);
  });

  test('GET /api/follows/project y /api/follows/feed: `ngo_verified` en cada voluntariado', async () => {
    for (const id of ['proj-1', 'proj-2']) {
      const r = await call(maria, `/api/follows/project/${id}`, { method: 'POST' });
      assert.ok(r.status < 500, `seguir ${id} → ${r.status}`);
    }
    for (const path of ['/api/follows/project', '/api/follows/feed']) {
      const { projects } = await ok(maria, path);
      const byId = Object.fromEntries(projects.map((p) => [p.id, p]));
      assert.strictEqual(byId['proj-1'].ngo_verified, true, `${path} proj-1`);
      assert.strictEqual(byId['proj-2'].ngo_verified, false, `${path} proj-2`);
    }
  });

  test('GET /api/enrollments/my: `ngo_verified` en cada postulación', async () => {
    const has = await db.get(`SELECT id FROM enrollments WHERE user_id=$1 AND project_id='proj-2'`, [maria.id]);
    if (!has) await db.run(`INSERT INTO enrollments (user_id, project_id, status) VALUES ($1,'proj-2','pending')`, [maria.id]);
    const { enrollments } = await ok(maria, '/api/enrollments/my');
    const byProject = Object.fromEntries(enrollments.map((e) => [e.project_id, e]));
    assert.strictEqual(byProject['proj-1'].ngo_verified, true);
    assert.strictEqual(byProject['proj-2'].ngo_verified, false);
  });

  describe('mensajes', () => {
    before(async () => {
      await ok(maria, '/api/messages', { method: 'POST', body: { to: ngo1.id, body: 'Hola Sustentando' } });
      await ok(maria, '/api/messages', { method: 'POST', body: { to: ngo2.id, body: 'Hola Green' } });
    });

    test('bandeja: `verified` en la contraparte que es una ONG; un voluntario no lo lleva', async () => {
      const { conversations } = await ok(maria, '/api/messages/conversations');
      const byId = Object.fromEntries(conversations.map((c) => [c.user.id, c.user]));
      assert.strictEqual(byId[ngo1.id].verified, true);
      assert.strictEqual(byId[ngo2.id].verified, false);
      // Lista blanca (regla 8): ni una clave más.
      assert.deepEqual(Object.keys(byId[ngo1.id]).sort(), ['avatar', 'id', 'name', 'role', 'verified']);

      const forNgo = await ok(ngo1, '/api/messages/conversations');
      const mariaUser = forNgo.conversations.find((c) => c.user.id === maria.id).user;
      assert.deepEqual(Object.keys(mariaUser).sort(), ['avatar', 'id', 'name', 'role']);
    });

    test('conversación: `verified` en `other`', async () => {
      assert.strictEqual((await ok(maria, `/api/messages/thread/${ngo1.id}`)).other.verified, true);
      assert.strictEqual((await ok(maria, `/api/messages/thread/${ngo2.id}`)).other.verified, false);
      const { other } = await ok(ngo1, `/api/messages/thread/${maria.id}`);
      assert.deepEqual(Object.keys(other).sort(), ['avatar', 'id', 'name', 'role']);
    });
  });

  describe('notificaciones', () => {
    let byTitle;
    before(async () => {
      const { notify } = require('../../src/lib/notify');
      await db.run('DELETE FROM notifications WHERE user_id=$1', [maria.id]);
      await notify(maria.id, 'interview_scheduled', 'por voluntariado', 'c', { project_id: 'proj-1', enrollment_id: 'x' });
      await notify(maria.id, 'interview_scheduled', 'por voluntariado sin validar', 'c', { project_id: 'proj-2' });
      await notify(maria.id, 'team_invite', 'por ong', 'c', { ngo_id: 'ngo-1', role: 'coordinator' });
      await notify(maria.id, 'team_invite', 'por ong sin validar', 'c', { ngo_id: 'ngo-2' });
      await notify(maria.id, 'x', 'ong antes que voluntariado', 'c', { ngo_id: 'ngo-2', project_id: 'proj-1' });
      await notify(maria.id, 'new_follower', 'sin ong', 'c', { follower_id: 'user-vol-2' });
      await notify(maria.id, 'x', 'voluntariado que no existe', 'c', { project_id: 'no-existe' });
      await notify(maria.id, 'x', 'ong que no existe', 'c', { ngo_id: 'no-existe' });
      await notify(maria.id, 'x', 'ids que no son texto', 'c', { project_id: 7, ngo_id: { a: 1 } });
      await db.run(`INSERT INTO notifications (user_id, type, title, body) VALUES ($1,'x','sin data','c')`, [maria.id]);
      const { notifications } = await ok(maria, '/api/notifications');
      byTitle = Object.fromEntries(notifications.map((n) => [n.title, n]));
      assert.equal(notifications.length, 10);
    });

    test('con `project_id`: el nombre y la insignia de la ONG del voluntariado', () => {
      assert.strictEqual(byTitle['por voluntariado'].ngo_name, 'Sustentando');
      assert.strictEqual(byTitle['por voluntariado'].ngo_verified, true);
      assert.strictEqual(byTitle['por voluntariado sin validar'].ngo_name, 'Green Córdoba');
      assert.strictEqual(byTitle['por voluntariado sin validar'].ngo_verified, false);
    });

    test('con `ngo_id`: el nombre y la insignia de esa ONG', () => {
      assert.strictEqual(byTitle['por ong'].ngo_name, 'Sustentando');
      assert.strictEqual(byTitle['por ong'].ngo_verified, true);
      assert.strictEqual(byTitle['por ong sin validar'].ngo_name, 'Green Córdoba');
      assert.strictEqual(byTitle['por ong sin validar'].ngo_verified, false);
      assert.strictEqual(byTitle['ong antes que voluntariado'].ngo_name, 'Green Córdoba');
    });

    test('sin ONG que resolver, la notificación sale como antes (sin las dos claves)', () => {
      const BASE = ['body', 'created_at', 'data', 'id', 'read', 'title', 'type', 'user_id'];
      for (const t of ['sin ong', 'voluntariado que no existe', 'ong que no existe', 'ids que no son texto', 'sin data'])
        assert.deepEqual(Object.keys(byTitle[t]).sort(), BASE, t);
      assert.deepEqual(Object.keys(byTitle['por ong']).sort(), [...BASE, 'ngo_name', 'ngo_verified'].sort());
    });
  });
  // T12, lo que faltaba (§354): el autor ONG de una publicación, las participaciones del perfil público y
  // los recomendados.
  test('GET /api/posts: `author.verified` solo cuando el autor es una ONG', async () => {
    const add = (id, userId, projectId) => db.run(
      'INSERT INTO posts (id, user_id, project_id, caption) VALUES ($1, $2, $3, $4)', [id, userId, projectId, id]);
    await add('post-ong-validada', 'user-ngo-1', 'proj-1');
    await add('post-ong-sin-validar', 'user-ngo-2', 'proj-2');
    await add('post-voluntaria', 'user-vol-1', 'proj-1');
    const { posts } = await ok(maria, '/api/posts?limit=50');
    const byId = Object.fromEntries(posts.map((p) => [p.id, p]));
    assert.strictEqual(byId['post-ong-validada'].author.verified, true);
    assert.strictEqual(byId['post-ong-sin-validar'].author.verified, false);
    assert.deepEqual(Object.keys(byId['post-voluntaria'].author).sort(), ['avatar', 'id', 'name', 'role'], 'un voluntario no lleva la clave');
    const one = await ok(maria, '/api/posts/post-ong-validada');
    assert.strictEqual((one.post || one).author.verified, true, 'también en el detalle');
  });

  test('GET /api/voluntarios/:userId: `ngo_verified` en cada participación', async () => {
    const own = await ok(maria, '/api/voluntarios/user-vol-1');
    assert.ok(own.participaciones.length > 0);
    for (const p of own.participaciones) assert.strictEqual(p.ngo_verified, true, p.titulo);   // proj-1 y proj-7: Sustentando
    const juan = await ok(maria, '/api/voluntarios/user-vol-2');
    const byProject = Object.fromEntries(juan.participaciones.map((p) => [p.project_id, p]));
    assert.strictEqual(byProject['proj-8'].ngo_verified, false, 'Green Córdoba, en revisión');
    assert.strictEqual(byProject['proj-3'].ngo_verified, false, 'sin pedido');
  });

  test('GET /api/projects/recommended: `ngo_verified` en cada recomendación', async () => {
    const { recommendations } = await ok(maria, '/api/projects/recommended?limit=50');
    assert.ok(recommendations.length > 0);
    const ngoOf = Object.fromEntries((await db.all('SELECT id, ngo_id FROM projects')).map((r) => [r.id, r.ngo_id]));
    for (const p of recommendations) assert.strictEqual(p.ngo_verified, ngoOf[p.id] === 'ngo-1', p.id);
    assert.ok(recommendations.some((p) => p.ngo_verified), 'hay alguna de Sustentando');
    assert.ok(recommendations.some((p) => !p.ngo_verified), 'y alguna de otra ONG');
  });
});
