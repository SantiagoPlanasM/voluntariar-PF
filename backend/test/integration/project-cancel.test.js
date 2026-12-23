// test/integration/project-cancel.test.js — cancelar un voluntariado avisa a los inscriptos y frena las aceptaciones.
//
//   - Avisa solo en el paso a `cancelled`: en la app a aceptadas y pendientes (con textos distintos) y por mail a las
//     aceptadas, que son las que iban a ir. Las entrevistas programadas quedan canceladas.
//   - Cancelado, no se puede aceptar (de a una, en lote ni cambiando el rol) ni programar o cambiar una entrevista. Rechazar,
//     cargar horas y cancelar una entrevista, sí.
//   - Volver a activarlo les avisa a las mismas personas.
//   - A la vez: nadie queda aceptado después de la cancelación sin el aviso, y el cupo sigue siendo la cantidad de aceptadas.
const { test, describe, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { setupTestServer, waitUntil } = require('./helpers');
const { whileRowLocked } = require('./row-lock');

const CANCELLED_ACCEPT = 'Este voluntariado está cancelado. Para aceptar gente, volvé a activarlo.';

describe('Cancelar un voluntariado y volver a activarlo', () => {
  let server, db, owner, coord, n = 0;
  const mails = [];
  const PASSWORD_HASH = require('bcryptjs').hashSync('Password1', 4);

  async function call(method, path, body, token = owner) {
    const r = await fetch(`${server.baseUrl}${path}`, {
      method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  }
  const login = async (email) => (await call('POST', '/api/auth/login', { email, password: 'Password1' }, null)).body.token;
  const setStatus = (id, status) => call('PUT', `/api/projects/${id}`, { status });
  const decide = (id, status = 'approved') => call('PATCH', `/api/enrollments/${id}`, { status });

  async function project({ title = 'Merienda del sábado', status = 'active', cupos = 10 } = {}) {
    const id = randomUUID();
    await db.run(`INSERT INTO projects (id, ngo_id, titulo, descripcion, ubicacion, duracion, cupos, cupos_ocupados, status)
      VALUES ($1,'ngo-1',$2,'Preparamos la merienda','Córdoba','1 jornada',$3,0,$4)`, [id, title, cupos, status]);
    return id;
  }
  /** Una persona nueva con su postulación en ese estado. */
  async function person(projectId, status = 'pending') {
    n += 1;
    const p = { id: randomUUID(), enrollment: randomUUID(), name: `Persona ${n}`, email: `cancela-${n}-${Date.now()}@example.com` };
    await db.run(`INSERT INTO users (id, name, email, password, role) VALUES ($1,$2,$3,$4,'volunteer')`, [p.id, p.name, p.email, PASSWORD_HASH]);
    await db.run(`INSERT INTO voluntarios (user_id, nombre, apellido) VALUES ($1,'Persona',$2)`, [p.id, String(n)]);
    await db.run('INSERT INTO enrollments (id, user_id, project_id, status) VALUES ($1,$2,$3,$4)', [p.enrollment, p.id, projectId, status]);
    if (status === 'approved') await db.run('UPDATE projects SET cupos_ocupados = cupos_ocupados + 1 WHERE id=$1', [projectId]);
    return p;
  }
  async function interview(p, projectId, estado = 'programada') {
    const id = randomUUID();
    await db.run(`INSERT INTO reuniones (id, enrollment_id, user_id, project_id, fecha, horario, lugar, estado)
      VALUES ($1,$2,$3,$4,'2030-01-10','10:00','Sede',$5)`, [id, p.enrollment, p.id, projectId, estado]);
    return id;
  }
  const estadoOf = async (id) => (await db.get('SELECT estado FROM reuniones WHERE id=$1', [id]))?.estado;
  const statusOf = async (p) => (await db.get('SELECT status FROM enrollments WHERE id=$1', [p.enrollment]))?.status;
  const occupied = async (id) => Number((await db.get('SELECT cupos_ocupados FROM projects WHERE id=$1', [id])).cupos_ocupados);
  const noticesOf = async (p) => (await db.all('SELECT type, title, body, data FROM notifications WHERE user_id=$1 ORDER BY created_at, id', [p.id]))
    .map((x) => ({ ...x, data: typeof x.data === 'string' ? JSON.parse(x.data) : x.data }));
  const typesOf = async (p) => (await noticesOf(p)).map((x) => x.type);
  const mailsTo = (p) => mails.filter((m) => m.to === p.email).map((m) => m.subject);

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
    owner = await login('admin@sustentando.org');
    coord = await login('sofia@example.com');   // coordinadora activa de Sustentando
  });
  after(async () => {
    mock.restoreAll();
    if (server) await server.close();
  });

  describe('el aviso', () => {
    test('les avisa a las aceptadas y a las pendientes, con textos distintos; a las rechazadas no', async () => {
      const id = await project({ title: 'Merienda "grande"' });
      const [accepted, waiting, withInterview, rejected] = [
        await person(id, 'approved'), await person(id), await person(id), await person(id, 'rejected')];
      await interview(withInterview, id);
      assert.equal((await setStatus(id, 'cancelled')).status, 200);

      const [a, ...restA] = await noticesOf(accepted);
      const [w, ...restW] = await noticesOf(waiting);
      const [i] = await noticesOf(withInterview);
      assert.deepEqual([restA.length, restW.length], [0, 0], 'un solo aviso por persona');
      for (const x of [a, w, i]) {
        assert.equal(x.type, 'project_cancelled');
        assert.equal(x.title, 'Se canceló "Merienda "grande""');
        assert.deepEqual(x.data, { project_id: id, ngo_id: 'ngo-1' });
        assert.match(x.body, /^Sustentando .*canceló el voluntariado: .*\. Si lo vuelve a activar, te avisamos\.$/);
      }
      assert.match(a.body, /ya no hace falta que vayas/);
      assert.match(w.body, /tu postulación no sigue\./);
      assert.match(i.body, /tu postulación no sigue y la entrevista tampoco\./);
      assert.deepEqual(await noticesOf(rejected), []);
    });

    test('el mail sale solo para las aceptadas', async () => {
      const id = await project({ title: 'Ropero comunitario' });
      const [one, two, waiting, rejected] = [await person(id, 'approved'), await person(id, 'approved'), await person(id), await person(id, 'rejected')];
      assert.equal((await setStatus(id, 'cancelled')).status, 200);
      await waitUntil(() => mailsTo(one).length && mailsTo(two).length);
      assert.deepEqual([mailsTo(one), mailsTo(two)], [['Se canceló "Ropero comunitario"'], ['Se canceló "Ropero comunitario"']]);
      assert.deepEqual([mailsTo(waiting), mailsTo(rejected)], [[], []]);
    });

    test('las entrevistas programadas quedan canceladas; las realizadas y las de otro voluntariado, no', async () => {
      const [id, other] = [await project(), await project()];
      const [p, q, r] = [await person(id), await person(id), await person(other)];
      const [scheduled, done, foreign] = [await interview(p, id), await interview(q, id, 'realizada'), await interview(r, other)];
      assert.equal((await setStatus(id, 'cancelled')).status, 200);
      assert.deepEqual([await estadoOf(scheduled), await estadoOf(done), await estadoOf(foreign)], ['cancelada', 'realizada', 'programada']);
      assert.deepEqual(await noticesOf(r), []);
    });

    test('cancelarlo otra vez, después o a la vez, no vuelve a avisar', async () => {
      const id = await project();
      const [accepted, waiting] = [await person(id, 'approved'), await person(id)];
      const rs = await Promise.all([setStatus(id, 'cancelled'), setStatus(id, 'cancelled'), setStatus(id, 'cancelled')]);
      assert.deepEqual(rs.map((r) => r.status), [200, 200, 200]);
      assert.equal((await setStatus(id, 'cancelled')).status, 200);
      assert.equal((await call('PUT', `/api/projects/${id}`, { title: 'Merienda del domingo' })).status, 200);
      assert.deepEqual([await typesOf(accepted), await typesOf(waiting)], [['project_cancelled'], ['project_cancelled']]);
    });

    test('editar otra cosa, finalizarlo o volver a activar uno finalizado no avisa', async () => {
      const id = await project();
      const p = await person(id, 'approved');
      for (const body of [{ title: 'Otra merienda' }, { status: 'active' }, { status: 'completed' }, { status: 'active' }]) {
        assert.equal((await call('PUT', `/api/projects/${id}`, body)).status, 200);
      }
      assert.deepEqual(await noticesOf(p), []);
    });

    test('si la edición se rechaza, no se cancela nada ni sale ningún aviso', async () => {
      const id = await project();
      const p = await person(id);
      const iv = await interview(p, id);
      assert.equal((await call('PUT', `/api/projects/${id}`, { status: 'cancelled', category: 7 })).status, 400);
      assert.deepEqual([await estadoOf(iv), await noticesOf(p)], ['programada', []]);
    });

    test('volver a activarlo les avisa a las mismas personas, con mail a las aceptadas', async () => {
      const id = await project({ title: 'Pintar la escuela' });
      const [accepted, waiting, rejected] = [await person(id, 'approved'), await person(id), await person(id, 'rejected')];
      await setStatus(id, 'cancelled');
      const rs = await Promise.all([setStatus(id, 'active'), setStatus(id, 'active')]);
      assert.deepEqual(rs.map((r) => r.status), [200, 200]);

      const [, a, ...more] = await noticesOf(accepted);
      const [, w] = await noticesOf(waiting);
      assert.equal(more.length, 0, 'una sola vez');
      for (const x of [a, w]) {
        assert.equal(x.type, 'project_reactivated');
        assert.equal(x.title, 'Vuelve "Pintar la escuela"');
        assert.deepEqual(x.data, { project_id: id, ngo_id: 'ngo-1' });
      }
      assert.match(a.body, /seguís teniendo tu lugar/);
      assert.match(w.body, /Tu postulación sigue pendiente\./);
      assert.deepEqual(await noticesOf(rejected), []);
      await waitUntil(() => mailsTo(accepted).length === 2);
      assert.deepEqual(mailsTo(accepted), ['Se canceló "Pintar la escuela"', 'Vuelve "Pintar la escuela"']);
      assert.deepEqual(mailsTo(waiting), []);
    });
  });

  describe('cancelado, frena', () => {
    test('no se puede aceptar de a una: 409, y ni la postulación ni el cupo cambian', async () => {
      const id = await project();
      const p = await person(id);
      await setStatus(id, 'cancelled');
      for (const token of [owner, coord]) {
        const r = await call('PATCH', `/api/enrollments/${p.enrollment}`, { status: 'approved' }, token);
        assert.deepEqual([r.status, r.body.error], [409, CANCELLED_ACCEPT]);
      }
      assert.deepEqual([await statusOf(p), await occupied(id)], ['pending', 0]);
      assert.deepEqual(await typesOf(p), ['project_cancelled'], 'no le llega "te aceptaron"');
    });

    test('en el lote se cuentan aparte de las que no entraron por cupo, y las demás se aprueban', async () => {
      const [cancelled, full, open] = [await project(), await project({ cupos: 1 }), await project()];
      await person(full, 'approved');
      const [a, b, c, d] = [await person(cancelled), await person(cancelled), await person(full), await person(open)];
      await setStatus(cancelled, 'cancelled');
      const r = await call('POST', '/api/enrollments/bulk', { ids: [a, b, c, d].map((p) => p.enrollment), status: 'approved' });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.deepEqual(r.body.results.map((x) => x.outcome), ['cancelled', 'cancelled', 'full', 'applied']);
      assert.deepEqual(r.body.summary, { applied: 1, unchanged: 0, full: 1, cancelled: 2, stale: 0, not_found: 0 });
      assert.deepEqual([await statusOf(a), await statusOf(d), await occupied(cancelled)], ['pending', 'approved', 0]);
    });

    test('ni cambiarle el rol', async () => {
      const id = await project();
      const rol = await db.get('SELECT id FROM roles LIMIT 1');
      await db.run('INSERT INTO project_roles (project_id, rol_id, cantidad) VALUES ($1,$2,3)', [id, rol.id]);
      const p = await person(id);
      await setStatus(id, 'cancelled');
      const r = await call('PATCH', `/api/enrollments/${p.enrollment}/role`, { role_id: rol.id });
      assert.deepEqual([r.status, r.body.error], [409, 'Este voluntariado está cancelado. Para cambiar el rol, volvé a activarlo.']);
      assert.equal((await db.get('SELECT rol_id FROM enrollments WHERE id=$1', [p.enrollment])).rol_id, null);
    });

    test('ni programar una entrevista, ni cambiar la que quedó cancelada', async () => {
      const id = await project();
      const [p, q] = [await person(id), await person(id)];
      await interview(q, id);
      await setStatus(id, 'cancelled');
      const body = { date: '2030-03-10', time: '18:00', place: 'Sede' };
      const add = await call('POST', `/api/enrollments/${p.enrollment}/entrevista`, body);
      assert.deepEqual([add.status, add.body.error], [409, 'Este voluntariado está cancelado. Para programar una entrevista, volvé a activarlo.']);
      const move = await call('PATCH', `/api/enrollments/${q.enrollment}/entrevista`, body);
      assert.deepEqual([move.status, move.body.error], [409, 'Este voluntariado está cancelado. Para cambiar la entrevista, volvé a activarlo.']);
      const { n: programadas } = await db.get(`SELECT COUNT(*) AS n FROM reuniones WHERE project_id=$1 AND estado='programada'`, [id]);
      assert.equal(Number(programadas), 0);
    });

    test('a quien no es de la ONG le sigue respondiendo 404', async () => {
      const id = await project();
      const p = await person(id);
      await setStatus(id, 'cancelled');
      const other = await login('admin@greencba.org');
      const body = { date: '2030-03-10', time: '18:00', place: 'Sede' };
      for (const [method, path, b] of [['PATCH', '', { status: 'approved' }], ['PATCH', '/role', { role_id: null }],
        ['POST', '/entrevista', body], ['PATCH', '/entrevista', body]]) {
        assert.equal((await call(method, `/api/enrollments/${p.enrollment}${path}`, b, other)).status, 404, `${method} ${path}`);
      }
    });

    test('rechazar, cargar horas y cancelar una entrevista siguen andando', async () => {
      const id = await project();
      const [waiting, accepted, worked, late] = [await person(id), await person(id, 'approved'), await person(id, 'approved'), await person(id)];
      await setStatus(id, 'cancelled');
      assert.equal((await decide(waiting.enrollment, 'rejected')).status, 200);
      assert.equal((await decide(accepted.enrollment, 'rejected')).status, 200);
      assert.deepEqual([await statusOf(waiting), await statusOf(accepted), await occupied(id)], ['rejected', 'rejected', 1]);
      assert.equal((await call('PATCH', `/api/enrollments/${worked.enrollment}/horas`, { horas: 4 })).status, 200);
      const iv = await interview(late, id);   // de un voluntariado cancelado antes de que cancelar las cancelara
      assert.equal((await call('PATCH', `/api/enrollments/${late.enrollment}/entrevista`, { status: 'cancelled' })).status, 200);
      assert.equal(await estadoOf(iv), 'cancelada');
    });

    test('en uno finalizado se puede seguir aceptando (para certificar a alguien que fue)', async () => {
      const id = await project();
      const p = await person(id);
      await setStatus(id, 'completed');
      assert.equal((await decide(p.enrollment)).status, 200);
      assert.deepEqual([await statusOf(p), await occupied(id)], ['approved', 1]);
    });

    test('al volver a activarlo se puede aceptar otra vez', async () => {
      const id = await project();
      const p = await person(id);
      await setStatus(id, 'cancelled');
      await setStatus(id, 'active');
      assert.equal((await decide(p.enrollment)).status, 200);
      assert.deepEqual([await statusOf(p), await occupied(id)], ['approved', 1]);
    });

    test('sus pendientes no cuentan como postulaciones por revisar en ningún panel', async () => {
      const counts = async () => {
        const [badge, me, dashboard, team] = await Promise.all([
          call('GET', '/api/enrollments/pending-count'), call('GET', '/api/ngos/me'),
          call('GET', '/api/ngos/ngo-1/dashboard'), call('GET', '/api/equipo/ngo-1/panel', undefined, coord)]);
        return { badge: badge.body.pending, me: me.body.stats.pending_enrollments, meList: me.body.pending_enrollments.length,
          dashboard: dashboard.body.pending_enrollments.length, team: team.body.pending_enrollments.length, projects: team.body.projects };
      };
      const id = await project();
      await person(id); await person(id);
      const before = await counts();
      await setStatus(id, 'cancelled');
      const now = await counts();
      for (const k of ['badge', 'me', 'meList', 'dashboard', 'team']) assert.equal(now[k], before[k] - 2, k);
      assert.deepEqual([before, now].map((c) => c.projects.find((p) => p.id === id).pending), [2, 0]);
    });
  });

  describe('a la vez', () => {
    // Como el PUT: toma la fila con FOR UPDATE y después la cambia.
    const cancelInTheMiddle = (id, send) => whileRowLocked(db,
      `UPDATE projects p SET status='cancelled' FROM (SELECT id FROM projects WHERE id=$1 FOR UPDATE) x WHERE p.id = x.id`, [id], send);

    test('si se cancela mientras se acepta, gana la cancelación: 409, sigue pendiente y sin cupo', async () => {
      const id = await project();
      const p = await person(id);
      const r = await cancelInTheMiddle(id, () => decide(p.enrollment));
      assert.deepEqual([r.status, r.body.error], [409, CANCELLED_ACCEPT]);
      assert.deepEqual([await statusOf(p), await occupied(id)], ['pending', 0]);
    });

    test('si se cancela mientras se programa una entrevista, no queda programada', async () => {
      const id = await project();
      const p = await person(id);
      const r = await cancelInTheMiddle(id, () => call('POST', `/api/enrollments/${p.enrollment}/entrevista`, { date: '2030-03-10', time: '18:00', place: 'Sede' }));
      assert.equal(r.status, 409, JSON.stringify(r.body));
      assert.match(r.body.error, /está cancelado/);
      assert.equal(await db.get('SELECT id FROM reuniones WHERE enrollment_id=$1', [p.enrollment]), undefined);
    });

    test('si se cancela mientras alguien se postula, no queda anotado sin aviso', async () => {
      const id = await project();
      const lucia = await login('lucia@example.com');
      const r = await cancelInTheMiddle(id, () => call('POST', '/api/enrollments', { project_id: id }, lucia));
      assert.deepEqual([r.status, r.body.error], [404, 'Proyecto no encontrado o inactivo']);
      assert.equal(await db.get('SELECT id FROM enrollments WHERE project_id=$1', [id]), undefined);
    });

    test('veinte vueltas de aceptar y cancelar a la vez: el cupo cuenta a las aceptadas y a todas les llega el aviso', async () => {
      for (let i = 1; i <= 20; i++) {
        const id = await project();
        const people = [await person(id), await person(id), await person(id)];
        const [cancel, bulk, one] = await Promise.all([
          setStatus(id, 'cancelled'),
          call('POST', '/api/enrollments/bulk', { ids: people.slice(0, 2).map((p) => p.enrollment), status: 'approved' }),
          decide(people[2].enrollment),
        ]);
        assert.deepEqual([cancel.status, bulk.status], [200, 200], `vuelta ${i}`);
        assert.ok([200, 409].includes(one.status), `vuelta ${i}: ${one.status}`);
        const statuses = await Promise.all(people.map(statusOf));
        assert.equal(await occupied(id), statuses.filter((s) => s === 'approved').length, `vuelta ${i}: ${statuses}`);
        for (const [k, p] of people.entries()) {
          const notice = (await noticesOf(p)).find((x) => x.type === 'project_cancelled');
          assert.match(notice?.body ?? 'sin aviso', statuses[k] === 'approved' ? /ya no hace falta que vayas/ : /tu postulación no sigue/, `vuelta ${i}`);
        }
      }
    });
  });
});
