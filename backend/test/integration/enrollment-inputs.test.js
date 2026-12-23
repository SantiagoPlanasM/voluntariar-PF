// test/integration/enrollment-inputs.test.js — lo que se acepta al postularse y al gestionar una postulación.
//
//   - El mensaje es un texto de hasta 1000 letras. Un dato de otro tipo, o una fecha que no existe: 400 con el motivo, y no
//     se guarda nada.
//   - Postularse tiene un tope de 30 por hora y por cuenta (cada una le manda un mail a la ONG), también si llegan juntas.
//     Un pedido mal armado no cuenta.
const { test, describe, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { setupTestServer } = require('./helpers');
const { enrollmentScene } = require('./enrollment-scene');

const ODD = [123, true, {}, { a: 1 }, ['x']];   // lo que un JSON puede traer donde va un texto

describe('Postularse y gestionar una postulación: datos de entrada', () => {
  let server, db, scene, owner, maria, juan, projectId, person;

  const enroll = (body, token = maria) => scene.call('POST', '/api/enrollments', body, token);
  const enrolled = async (id) => Number((await db.get('SELECT COUNT(*) AS n FROM enrollments WHERE project_id=$1', [id])).n);

  before(async () => {
    server = await setupTestServer({ seed: true });
    db = require('../../src/db');
    scene = enrollmentScene(server, db);
    owner = await scene.login('admin@sustentando.org');
    maria = await scene.login('maria@example.com');
    juan = await scene.login('juan@example.com');
  });
  after(async () => { if (server) await server.close(); });
  beforeEach(async () => {
    projectId = await scene.project();
    person = await scene.person(projectId);
  });

  test('el mensaje: hasta 1000 letras; más largo o que no es un texto, 400 y no queda postulada', async () => {
    const long = await enroll({ project_id: projectId, message: 'a'.repeat(1001) });
    assert.deepEqual([long.status, long.body.error], [400, 'El mensaje puede tener hasta 1000 caracteres']);
    for (const message of ODD) {
      const r = await enroll({ project_id: projectId, message });
      assert.deepEqual([r.status, r.body.error], [400, 'El mensaje tiene que ser un texto'], JSON.stringify(message));
    }
    assert.equal(await enrolled(projectId), 1, 'solo la que ya estaba');
    const ok = await enroll({ project_id: projectId, message: 'ñ'.repeat(1000) });
    assert.deepEqual([ok.status, ok.body.enrollment?.message.length], [201, 1000]);
    assert.equal((await enroll({ project_id: await scene.project(), message: null })).status, 201, 'el mensaje es opcional');
  });

  test('sin voluntariado, o con uno que no es un texto: 400', async () => {
    for (const project_id of [undefined, null, '', ...ODD]) {
      const r = await enroll({ project_id });
      assert.deepEqual([r.status, r.body.error], [400, 'project_id requerido'], JSON.stringify(project_id));
    }
  });

  test('la fecha de una entrevista tiene que existir, al agendar y al reprogramar', async () => {
    const path = `/api/enrollments/${person.enrollment}/entrevista`;
    const at = (date, extra = {}) => ({ date, time: '10:00', place: 'Sede', ...extra });
    const BAD = ['2030-13-01', '2030-00-10', '2030-01-32', '2030-02-30', '2029-02-29', '0000-00-00', '9999-99-99', '2030-1-1', ...ODD];
    for (const date of BAD) {
      const r = await scene.call('POST', path, at(date), owner);
      assert.deepEqual([r.status, r.body.error], [400, 'La fecha tiene que ser AAAA-MM-DD'], JSON.stringify(date));
    }
    assert.equal((await scene.call('POST', path, at('2028-02-29'), owner)).status, 201, 'el 29 de febrero de un bisiesto existe');
    for (const date of BAD) {
      const r = await scene.call('PATCH', path, at(date), owner);
      assert.deepEqual([r.status, r.body.error], [400, 'La fecha tiene que ser AAAA-MM-DD'], JSON.stringify(date));
    }
    assert.equal((await db.get('SELECT fecha FROM reuniones WHERE enrollment_id=$1', [person.enrollment])).fecha, '2028-02-29');
  });

  test('un dato de otro tipo nunca es un error del servidor', async () => {
    const base = `/api/enrollments/${person.enrollment}`;
    const bodies = (key, rest = {}) => ODD.map((v) => ({ ...rest, [key]: v }));
    const iv = { date: '2030-05-04', time: '10:00', place: 'Sede' };
    const requests = [
      ...bodies('phone', { project_id: projectId }).map((b) => ['POST', '/api/enrollments', b, maria]),
      ...bodies('role_id', { project_id: projectId }).map((b) => ['POST', '/api/enrollments', b, maria]),
      ...['time', 'link', 'place', 'note'].flatMap((k) => bodies(k, { ...iv, [k]: undefined })).map((b) => ['POST', `${base}/entrevista`, b, owner]),
      ...bodies('status').flatMap((b) => [['PATCH', base, b, owner], ['PATCH', `${base}/entrevista`, b, owner]]),
      ...bodies('role_id').map((b) => ['PATCH', `${base}/role`, b, owner]),
      ...[true, {}, ['3'], [3]].map((horas) => ['PATCH', `${base}/horas`, { horas }, owner]),
      ...bodies('ids', { status: 'approved' }).map((b) => ['POST', '/api/enrollments/bulk', { ...b, ids: Array.isArray(b.ids) ? [b.ids] : b.ids }, owner]),
      ...bodies('status', { ids: [person.enrollment] }).map((b) => ['POST', '/api/enrollments/bulk', b, owner]),
    ];
    for (const [method, path, body, token] of requests) {
      const r = await scene.call(method, path, body, token);
      const what = `${method} ${path.replace(person.enrollment, ':id')} ${JSON.stringify(body)}`;
      assert.equal(r.status, 400, `${what} → ${r.status} ${JSON.stringify(r.body)}`);
      assert.ok(r.body.error, what);
    }
    assert.equal(await scene.statusOf(person), 'pending');
    assert.equal(await enrolled(projectId), 1);
    for (const query of ['status=a&status=b', 'status[x]=1']) {
      assert.ok((await scene.call('GET', `/api/enrollments/project/${projectId}?${query}`, undefined, owner)).status < 500, query);
    }
    for (const query of ['ngo_id=ngo-1&ngo_id=x', 'ngo_id[x]=1']) {
      assert.ok((await scene.call('GET', `/api/enrollments/ngo?${query}`, undefined, owner)).status < 500, query);
    }
  });

  test('hasta 30 postulaciones por hora y por cuenta, también si llegan juntas; lo mal armado no cuenta, un voluntariado que no existe sí', async () => {
    const { enrollmentLimiter } = require('../../src/routes/enrollments');
    enrollmentLimiter.reset('user-vol-2');
    for (let i = 0; i < 5; i += 1) assert.equal((await enroll({ project_id: projectId, message: {} }, juan)).status, 400);
    assert.equal((await enroll({ project_id: 'no-existe' }, juan)).status, 404);
    const ids = await Promise.all(Array.from({ length: 33 }, () => scene.project()));
    const all = await Promise.all(ids.map((project_id) => enroll({ project_id }, juan)));
    assert.deepEqual([201, 429].map((s) => all.filter((r) => r.status === s).length), [29, 4], JSON.stringify(all.map((r) => r.status)));
    assert.equal(all.find((r) => r.status === 429).body.error, 'Te postulaste a muchos voluntariados seguidos. Esperá un rato e intentá de nuevo.');
    const raw = await fetch(`${server.baseUrl}/api/enrollments`, { method: 'POST', body: JSON.stringify({ project_id: ids[0] }),
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${juan}` } });
    assert.equal(raw.status, 429);
    assert.ok(Number(raw.headers.get('retry-after')) > 3500, 'dice cuánto falta para que se libere un lugar');
    assert.equal((await enroll({ project_id: ids[0] })).status, 201, 'el tope es de cada cuenta');
  });
});
