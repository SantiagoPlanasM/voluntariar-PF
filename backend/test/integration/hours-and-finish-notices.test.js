// test/integration/hours-and-finish-notices.test.js — cargar horas y finalizar un voluntariado le llegan a la persona.
//
//   - Horas: un aviso con cuántas y en qué voluntariado, solo si el número cambió y es mayor que cero.
//   - Finalizar: a cada persona aceptada, que terminó y que ya tiene su certificado (con la postulación, para el link). Una vez
//     por cada vez que se finaliza, aunque lleguen varios pedidos juntos.
//   - Ninguno manda mails.
const { test, describe, before, after, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const { setupTestServer, waitUntil } = require('./helpers');
const { crossedRequests } = require('./crossed-requests');
const { enrollmentScene } = require('./enrollment-scene');

describe('Las horas y el final le llegan a la persona', () => {
  let server, db, owner, crossed;
  let login, project, person, noticesOf, callAs;
  const mails = [];

  const call = (method, path, body, token = owner) => callAs(method, path, body, token);
  const saveHours = (p, horas, token) => call('PATCH', `/api/enrollments/${p.enrollment}/horas`, { horas }, token);
  const hoursOf = async (p) => Number((await db.get('SELECT horas_realizadas AS h FROM enrollments WHERE id=$1', [p.enrollment])).h);

  before(async () => {
    const realFetch = globalThis.fetch;
    mock.method(globalThis, 'fetch', async (url, opts) => {
      if (!String(url).startsWith('https://api.resend.com')) return realFetch(url, opts);
      mails.push(JSON.parse(opts.body));
      return { ok: true, status: 200, text: async () => '{"id":"fake"}' };
    });
    server = await setupTestServer({ seed: true });
    // Después de levantar el servidor, que la deja vacía: nada sale de acá, lo recibe el doble de arriba.
    process.env.RESEND_API_KEY = 're_test';
    process.env.EMAIL_REDIRECT_TO = '';
    db = require('../../src/db');
    require('../../src/routes/enrollments').bulkEmailGapMs = 1;
    crossed = crossedRequests(db);
    ({ call: callAs, login, project, person, noticesOf } = enrollmentScene(server, db));
    owner = await login('admin@sustentando.org');
  });
  after(async () => {
    mock.restoreAll();
    if (server) await server.close();
  });
  beforeEach(() => crossed.open());
  afterEach(() => crossed.close());

  describe('cargar horas', () => {
    test('le avisa a la persona cuántas y en qué voluntariado', async () => {
      const id = await project({ title: 'Merienda "grande"' });
      const [p, other] = [await person(id, 'approved'), await person(id, 'approved')];
      assert.equal((await saveHours(p, 4)).status, 200);

      const [notice, ...rest] = await noticesOf(p);
      assert.equal(rest.length, 0);
      assert.equal(notice?.type, 'hours_logged');
      assert.equal(notice.title, 'Tenés 4 horas verificadas en "Merienda "grande""');
      assert.match(notice.body, /^Sustentando .*cargó tus horas\. Las ves en "Mis voluntariados"\.$/);
      assert.deepEqual(notice.data, { project_id: id, ngo_id: 'ngo-1' });
      assert.deepEqual(await noticesOf(other), [], 'solo a esa persona');
      assert.deepEqual(mails, [], 'sin mail');
    });

    for (const [horas, title] of [[1, /^Tenés 1 hora verificada en /], [7.5, /^Tenés 7,5 horas verificadas en /], ['1200', /^Tenés 1\.200 horas verificadas en /]]) {
      test(`${horas}: el número y la palabra concuerdan`, async () => {
        const p = await person(await project(), 'approved');
        await saveHours(p, horas);
        assert.match((await noticesOf(p))[0]?.title ?? 'sin aviso', title);
      });
    }

    test('guardar lo mismo otra vez no avisa; cambiar el número, sí', async () => {
      const p = await person(await project(), 'approved');
      for (const horas of [2.3, 2.3, '2.3', 3, 3]) assert.equal((await saveHours(p, horas)).status, 200);
      assert.deepEqual((await noticesOf(p)).map((x) => x.title.slice(0, 16)), ['Tenés 2,3 horas ', 'Tenés 3 horas ve']);
      assert.equal(await hoursOf(p), 3);
    });

    test('dejarlo en cero no avisa, y el cero se guarda', async () => {
      const [never, corrected] = [await person(await project(), 'approved'), await person(await project(), 'approved')];
      assert.equal((await saveHours(never, 0)).status, 200);
      await saveHours(corrected, 5);
      assert.equal((await saveHours(corrected, 0)).status, 200);
      assert.deepEqual([(await noticesOf(never)).length, (await noticesOf(corrected)).length], [0, 1]);
      assert.equal(await hoursOf(corrected), 0);
    });

    test('la coordinación también las carga, con el mismo aviso; si no se guardan, no hay aviso', async () => {
      const id = await project();
      const [accepted, waiting] = [await person(id, 'approved'), await person(id)];
      assert.equal((await saveHours(waiting, 4)).status, 404, 'todavía no la aceptaron');
      assert.equal((await saveHours(accepted, 4, await login('admin@greencba.org'))).status, 404, 'es de otra ONG');
      assert.equal((await saveHours(accepted, -1)).status, 400);
      assert.deepEqual([await noticesOf(accepted), await noticesOf(waiting)], [[], []]);
      assert.equal((await saveHours(accepted, 4, await login('sofia@example.com'))).status, 200);
      assert.equal((await noticesOf(accepted)).length, 1);
    });

    test('dos pestañas que guardan lo mismo a la vez avisan una sola vez', async () => {
      const p = await person(await project(), 'approved');
      await crossed.hold('SELECT id FROM enrollments WHERE id=$1 FOR UPDATE', [p.enrollment]);
      const both = [saveHours(p, 4), saveHours(p, 4)];
      await crossed.untilWaiting(2);
      await crossed.release();
      assert.deepEqual((await Promise.all(both)).map((r) => r.status), [200, 200]);
      assert.equal((await noticesOf(p)).length, 1);
    });
  });

  describe('finalizar un voluntariado', () => {
    const edit = (id, body) => call('PUT', `/api/projects/${id}`, body);
    const setStatus = (id, status) => edit(id, { status });
    const typesOf = async (p) => (await noticesOf(p)).map((x) => x.type);

    test('a cada persona aceptada le avisa que terminó y que ya tiene su certificado; a las demás, nada', async () => {
      const id = await project({ title: 'Merienda "grande"' });
      const [one, two, waiting, rejected] = [
        await person(id, 'approved'), await person(id, 'approved'), await person(id), await person(id, 'rejected')];
      assert.equal((await setStatus(id, 'completed')).status, 200);

      for (const p of [one, two]) {
        const [notice, ...rest] = await noticesOf(p);
        assert.equal(rest.length, 0);
        assert.equal(notice?.type, 'project_completed');
        assert.equal(notice.title, 'Terminó "Merienda "grande""');
        assert.match(notice.body, /^Sustentando .*lo finalizó\. Ya tenés tu certificado\.$/);
        assert.deepEqual(notice.data, { project_id: id, ngo_id: 'ngo-1', enrollment_id: p.enrollment });
      }
      assert.deepEqual([await noticesOf(waiting), await noticesOf(rejected)], [[], []]);
    });

    test('no manda mails', async () => {
      const [finished, cancelled] = [await project(), await project({ title: 'Ropero' })];
      const [p, control] = [await person(finished, 'approved'), await person(cancelled, 'approved')];
      assert.equal((await setStatus(finished, 'completed')).status, 200);
      assert.equal((await setStatus(cancelled, 'cancelled')).status, 200);
      await waitUntil(() => mails.some((m) => m.to === control.email));   // cancelar sí: el doble los está recibiendo
      assert.deepEqual(mails.filter((m) => m.to === p.email), []);
    });

    test('tres pedidos a la vez, pedirlo de nuevo y editarlo después avisan una sola vez', async () => {
      const id = await project();
      const p = await person(id, 'approved');
      await crossed.hold('SELECT id FROM projects WHERE id=$1 FOR UPDATE', [id]);
      const three = [1, 2, 3].map(() => setStatus(id, 'completed'));
      await crossed.untilWaiting(3);
      await crossed.release();
      assert.deepEqual((await Promise.all(three)).map((r) => r.status), [200, 200, 200]);
      assert.equal((await setStatus(id, 'completed')).status, 200);
      assert.equal((await edit(id, { title: 'Merienda del domingo' })).status, 200);
      assert.deepEqual(await typesOf(p), ['project_completed']);
    });

    test('volver a activarlo no avisa; finalizarlo otra vez, sí', async () => {
      const id = await project();
      const p = await person(id, 'approved');
      for (const status of ['completed', 'active', 'completed']) assert.equal((await setStatus(id, status)).status, 200);
      assert.deepEqual(await typesOf(p), ['project_completed', 'project_completed']);
    });

    test('si la edición se rechaza, no avisa', async () => {
      const id = await project();
      const p = await person(id, 'approved');
      assert.equal((await edit(id, { status: 'completed', category: 7 })).status, 400);
      assert.equal((await callAs('PUT', `/api/projects/${id}`, { status: 'completed' }, await login('admin@greencba.org'))).status, 404);
      assert.deepEqual(await noticesOf(p), []);
    });
  });
});
