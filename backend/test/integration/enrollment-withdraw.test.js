// test/integration/enrollment-withdraw.test.js — darse de baja (DELETE /api/enrollments/:id): la ONG se entera.
//
//   - Aceptada: libera el cupo y a la dueña de la ONG le llega "ya no va a …. Quedó un lugar libre". Pendiente: otro texto.
//     Rechazada: ningún aviso. Sin mail en ningún caso.
//   - Con el voluntariado finalizado, una aceptada no se puede dar de baja (409: su participación ya quedó registrada); una
//     pendiente, sí.
//   - A la vez que la aprueban, o que lo finalizan: los cupos ocupados siguen siendo la cantidad de aceptadas.
//   - A la vez que le agendan, le cambian o le cancelan una entrevista: la ONG recibe el motivo y no un error.
const { test, describe, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const { setupTestServer } = require('./helpers');
const { whileRowLocked } = require('./crossed-requests');
const { enrollmentScene } = require('./enrollment-scene');

const FINISHED = 'Este voluntariado ya terminó y tu participación quedó registrada: no te podés dar de baja.';

describe('Darse de baja de un voluntariado', () => {
  let server, db, scene, owner;
  const mails = [];

  const leave = async (p) => scene.call('DELETE', `/api/enrollments/${p.enrollment}`, undefined, await scene.login(p.email));
  const approve = (p) => scene.call('PATCH', `/api/enrollments/${p.enrollment}`, { status: 'approved' }, owner);
  /** Los avisos de baja de ese voluntariado, los reciba quien los reciba. */
  const noticesAbout = async (projectId) => (await db.all(
    `SELECT user_id, title, body, data FROM notifications WHERE type='enrollment_cancelled' ORDER BY created_at, id`))
    .map((x) => ({ ...x, data: typeof x.data === 'string' ? JSON.parse(x.data) : x.data })).filter((x) => x.data.project_id === projectId);

  before(async () => {
    const realFetch = globalThis.fetch;
    mock.method(globalThis, 'fetch', async (url, opts) => {
      if (!String(url).startsWith('https://api.resend.com')) return realFetch(url, opts);
      mails.push(JSON.parse(opts.body).to);
      return { ok: true, status: 200, text: async () => '{"id":"fake"}' };
    });
    server = await setupTestServer({ seed: true });
    // Después de levantar el servidor, que la deja vacía: nada sale de acá, lo recibe el doble de arriba.
    process.env.RESEND_API_KEY = 're_test';
    process.env.EMAIL_REDIRECT_TO = '';
    db = require('../../src/db');
    scene = enrollmentScene(server, db);
    owner = await scene.login('admin@sustentando.org');
  });
  after(async () => {
    mock.restoreAll();
    if (server) await server.close();
  });

  test('aceptada: libera el lugar, y la dueña de la ONG se entera (solo ella, y sin mail)', async () => {
    const id = await scene.project({ title: 'Huerta', cupos: 1 });
    const [p, next] = [await scene.person(id, 'approved'), await scene.person(id)];
    assert.equal((await approve(next)).status, 409, 'el único lugar está tomado');
    mails.length = 0;
    const r = await leave(p);
    assert.deepEqual([r.status, r.body.message], [200, 'Inscripción cancelada']);
    assert.equal(await scene.statusOf(p), undefined);
    assert.deepEqual(await scene.slots(id), { occupied: 0, approved: 0 });
    assert.deepEqual(await noticesAbout(id), [{ user_id: 'user-ngo-1', title: `${p.name} se dio de baja`,
      body: 'Ya no va a "Huerta". Quedó un lugar libre.', data: { project_id: id, user_id: p.id } }]);
    assert.deepEqual(mails, []);
    assert.equal((await approve(next)).status, 200, 'el lugar que dejó lo puede tomar otra persona');
  });

  test('pendiente: el aviso lo dice distinto y ningún cupo cambia', async () => {
    const id = await scene.project({ title: 'Comedor' });
    const [p, accepted] = [await scene.person(id), await scene.person(id, 'approved')];
    assert.equal((await leave(p)).status, 200);
    assert.deepEqual((await noticesAbout(id)).map((x) => [x.user_id, x.title, x.body]),
      [['user-ngo-1', `${p.name} canceló su postulación`, 'Se había postulado a "Comedor".']]);
    assert.equal(await scene.statusOf(accepted), 'approved');
    assert.deepEqual(await scene.slots(id), { occupied: 1, approved: 1 });
  });

  test('rechazada: se borra sin avisar a nadie', async () => {
    const id = await scene.project();
    const p = await scene.person(id, 'rejected');
    assert.equal((await leave(p)).status, 200);
    assert.deepEqual(await noticesAbout(id), []);
  });

  test('la de otra persona: 404, no se borra y no avisa', async () => {
    const id = await scene.project();
    const [p, other] = [await scene.person(id, 'approved'), await scene.person(id)];
    const r = await scene.call('DELETE', `/api/enrollments/${p.enrollment}`, undefined, await scene.login(other.email));
    assert.equal(r.status, 404);
    assert.equal(await scene.statusOf(p), 'approved');
    assert.deepEqual(await scene.slots(id), { occupied: 1, approved: 1 });
    assert.deepEqual(await noticesAbout(id), []);
  });

  test('finalizado: una aceptada no se puede dar de baja (409); una pendiente, sí', async () => {
    const id = await scene.project({ status: 'completed' });
    const [p, waiting] = [await scene.person(id, 'approved'), await scene.person(id)];
    const r = await leave(p);
    assert.deepEqual([r.status, r.body.error], [409, FINISHED]);
    assert.equal(await scene.statusOf(p), 'approved');
    assert.deepEqual(await scene.slots(id), { occupied: 1, approved: 1 });
    assert.deepEqual(await noticesAbout(id), []);
    assert.equal((await leave(waiting)).status, 200);
    assert.deepEqual((await noticesAbout(id)).map((x) => x.title), [`${waiting.name} canceló su postulación`]);
  });

  test('cancelado: una aceptada se puede dar de baja', async () => {
    const id = await scene.project({ status: 'cancelled' });
    const p = await scene.person(id, 'approved');
    assert.equal((await leave(p)).status, 200);
    assert.deepEqual(await scene.slots(id), { occupied: 0, approved: 0 });
  });

  test('si lo finalizan mientras se da de baja, su participación queda', async () => {
    const id = await scene.project();
    const p = await scene.person(id, 'approved');
    const token = await scene.login(p.email);
    const r = await whileRowLocked(db, `UPDATE projects SET status='completed' WHERE id=$1`, [id],
      () => scene.call('DELETE', `/api/enrollments/${p.enrollment}`, undefined, token));
    assert.deepEqual([r.status, r.body.error], [409, FINISHED]);
    assert.equal(await scene.statusOf(p), 'approved');
    assert.deepEqual(await scene.slots(id), { occupied: 1, approved: 1 });
    assert.deepEqual(await noticesAbout(id), []);
  });

  test('si la aprueban justo cuando se baja: 409, y queda aceptada con su lugar', async () => {
    const id = await scene.project();
    const p = await scene.person(id);
    const token = await scene.login(p.email);
    const r = await whileRowLocked(db, `WITH e AS (UPDATE enrollments SET status='approved' WHERE id=$1 RETURNING project_id)
      UPDATE projects SET cupos_ocupados = cupos_ocupados + 1 WHERE id = (SELECT project_id FROM e)`, [p.enrollment],
      () => scene.call('DELETE', `/api/enrollments/${p.enrollment}`, undefined, token));
    assert.deepEqual([r.status, r.body.error], [409, 'La inscripción cambió mientras la cancelabas. Actualizá la pantalla e intentá de nuevo.']);
    assert.equal(await scene.statusOf(p), 'approved');
    assert.deepEqual(await scene.slots(id), { occupied: 1, approved: 1 });
    assert.deepEqual(await noticesAbout(id), []);
  });

  test('si la aprueban mientras se baja, o la baja va dos veces, los cupos ocupados son las aceptadas y avisa una sola vez', async () => {
    const id = await scene.project({ cupos: 3 });
    await scene.person(id, 'approved');   // una fija: si se restara de más, el total bajaría de 1
    for (let round = 0; round < 8; round += 1) {
      const p = await scene.person(id);
      const token = await scene.login(p.email);
      const go = () => scene.call('DELETE', `/api/enrollments/${p.enrollment}`, undefined, token);
      const [decision, first, second] = await Promise.all([approve(p), go(), go()]);
      assert.ok([200, 404, 409].includes(decision.status), `aprobar: ${decision.status}`);
      const deleted = [first, second].filter((r) => r.status === 200).length;
      assert.ok([first, second].every((r) => [200, 404, 409].includes(r.status)), `bajas: ${first.status}, ${second.status}`);
      assert.ok(deleted <= 1, 'una sola de las dos bajas cuenta');
      assert.equal(await scene.statusOf(p), deleted ? undefined : 'approved');
      if (!deleted) assert.equal((await go()).status, 200);
      const { occupied, approved } = await scene.slots(id);
      assert.deepEqual([occupied, approved], [1, 1], `vuelta ${round}`);
      assert.equal((await noticesAbout(id)).filter((x) => x.data.user_id === p.id).length, 1);
    }
  });

  describe('a la vez que la ONG toca su entrevista', () => {
    const GONE = 'Esta postulación ya no está: puede que la persona la haya cancelado. Actualizá la pantalla.';
    const schedule = (p) => scene.call('POST', `/api/enrollments/${p.enrollment}/entrevista`, { date: '2030-03-10', time: '18:00', place: 'Sede' }, owner);
    const change = (p, body) => scene.call('PATCH', `/api/enrollments/${p.enrollment}/entrevista`, body, owner);
    const interviewsOf = async (p) => (await db.all('SELECT id FROM reuniones WHERE user_id=$1', [p.id])).length;
    const noticeTypes = async (p) => (await scene.noticesOf(p)).map((x) => x.type);
    /** Manda el pedido y, justo después de la consulta que contiene `text` (la mande por db.run o por db.all), hace `then`. */
    const rightAfter = async (text, then, send) => {
      const wrapped = ['run', 'all'].map((method) => {
        const real = db[method];
        return mock.method(db, method, async (sql, params) => {
          const result = await real(sql, params);
          if (sql.includes(text)) await then(real);
          return result;
        });
      });
      try { return await send(); } finally { wrapped.forEach((m) => m.mock.restore()); }
    };
    const leaves = (p) => (query) => query('DELETE FROM enrollments WHERE id=$1', [p.enrollment]);

    // Qué hace la ONG, si antes ya había una entrevista, y con qué contesta si la baja llega apenas se guardó.
    const ACTIONS = [
      ['la agenda', { send: schedule, answer: [201, 'scheduled', '2030-03-10'], table: 'INSERT INTO reuniones' }],
      ['la cambia', { had: true, send: (p) => change(p, { date: '2030-04-11', time: '17:00', place: 'Otra' }), answer: [200, 'scheduled', '2030-04-11'], table: 'UPDATE reuniones' }],
      ['la cancela', { had: true, send: (p) => change(p, { status: 'cancelled' }), answer: [200, 'cancelled', '2030-03-10'], table: 'UPDATE reuniones' }],
    ];
    for (const [action, { had, send, answer, table }] of ACTIONS) {
      const invited = async () => {
        const p = await scene.person(await scene.project());
        if (had) assert.equal((await schedule(p)).status, 201);
        return p;
      };

      test(`${action}: si se baja antes de que se guarde, recibe el motivo`, async () => {
        const p = await invited();
        const before = await noticeTypes(p);
        const r = await whileRowLocked(db, 'DELETE FROM enrollments WHERE id=$1', [p.enrollment], () => send(p));
        assert.deepEqual([r.status, r.body.error], [409, GONE]);
        assert.equal(await interviewsOf(p), 0);
        assert.deepEqual(await noticeTypes(p), before, 'sin otro aviso');
      });

      test(`${action}: si se baja apenas se guardó, tampoco es un error`, async () => {
        const p = await invited();
        const { status, body } = await rightAfter(table, leaves(p), () => send(p));
        assert.deepEqual([status, body.interview?.status, body.interview?.date], answer, JSON.stringify(body));
        assert.equal(await interviewsOf(p), 0);
      });
    }

    for (const [action, body] of [['cambia', { date: '2030-04-11', time: '17:00', place: 'Otra' }], ['cancela', { status: 'cancelled' }]]) {
      test(`la ${action}: si otra persona de la ONG la canceló recién, el motivo es ese`, async () => {
        const p = await scene.person(await scene.project());
        assert.equal((await schedule(p)).status, 201);
        const before = await noticeTypes(p);
        const r = await whileRowLocked(db, "UPDATE reuniones SET estado='cancelada' WHERE user_id=$1", [p.id], () => change(p, body));
        assert.deepEqual([r.status, r.body.error], [409, 'La entrevista cambió mientras la editabas. Actualizá la pantalla.']);
        const { fecha, estado } = await db.get('SELECT fecha, estado FROM reuniones WHERE user_id=$1', [p.id]);
        assert.deepEqual([fecha, estado], ['2030-03-10', 'cancelada'], 'no se pisa');
        assert.deepEqual(await noticeTypes(p), before, 'sin otro aviso');
      });
    }
  });

  test('si falla, responde 500 sin detalles y el error queda en el log', async () => {
    const p = await scene.person(await scene.project(), 'approved');
    const token = await scene.login(p.email);
    const log = mock.method(console, 'error', () => {});
    const broken = mock.method(db, 'transaction', async () => { throw new Error('la base no responde'); });
    try {
      const r = await scene.call('DELETE', `/api/enrollments/${p.enrollment}`, undefined, token);
      assert.deepEqual([r.status, r.body], [500, { error: 'Error al cancelar' }]);
      assert.ok(log.mock.calls.some((c) => c.arguments.some((a) => String(a?.message ?? a).includes('la base no responde'))), 'sin rastro en el log');
    } finally {
      broken.mock.restore();
      log.mock.restore();
    }
    assert.equal(await scene.statusOf(p), 'approved');
  });
});
