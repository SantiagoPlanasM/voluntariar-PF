// test/integration/account-deletion-notices.test.js — borrar la cuenta les avisa a quienes contaban con esa persona o con esa ONG.
//
//   - Una persona: a la dueña de la ONG, por cada voluntariado activo donde la habían aceptado. No dice quién era.
//   - Una ONG: a las personas aceptadas y pendientes de sus voluntariados activos, y un mail a las aceptadas. El voluntariado ya
//     no existe: el aviso no lleva a él ni promete volver a avisar.
//   - A la vez que la ONG decide o que alguien se postula: nadie recibe un 500, no queda nada a medias y el aviso dice cómo
//     quedó cada persona.
const { test, describe, before, after, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { setupTestServer, waitUntil } = require('./helpers');
const { crossedRequests } = require('./crossed-requests');
const { enrollmentScene } = require('./enrollment-scene');

describe('Borrar la cuenta le avisa a quien contaba con esa persona o esa ONG', () => {
  let server, db, scene, cross, n = 0;
  let project, person, interview, noticesOf;   // las ayudas de enrollment-scene.js
  let mails;

  const call = (method, path, body, token) => scene.call(method, path, body, token);
  const mailsTo = (p) => mails.filter((m) => m.to === p.email);

  async function account(name, role = 'volunteer') {
    n += 1;
    const user = { id: crypto.randomUUID(), name, email: `cuenta-${n}@example.com`, role };
    await db.run('INSERT INTO users (id, name, email, password, role) VALUES ($1,$2,$3,$4,$5)', [user.id, name, user.email, 'x', role]);
    return { ...user, token: require('../../src/middleware/auth').signToken(user) };
  }
  /** Una ONG nueva con su dueña y una coordinadora: borrarla no toca a las de los demás tests. */
  async function newNgo() {
    const [owner, coord] = [await account('Dueña', 'ngo'), await account('Coordinadora')];
    const ngo = { id: crypto.randomUUID(), name: `Huerta ${n}`, owner, coord };
    await db.run('INSERT INTO ngos (id, user_id, nombre) VALUES ($1,$2,$3)', [ngo.id, owner.id, ngo.name]);
    await db.run(`INSERT INTO ngo_miembros (ngo_id, user_id, rol, estado) VALUES ($1,$2,'coordinador','activo')`, [ngo.id, coord.id]);
    return ngo;
  }
  async function enroll(p, projectId, status) {
    await db.run('INSERT INTO enrollments (user_id, project_id, status) VALUES ($1,$2,$3)', [p.id, projectId, status]);
    if (status === 'approved') await db.run('UPDATE projects SET cupos_ocupados = cupos_ocupados + 1 WHERE id=$1', [projectId]);
  }
  /** Lo que confirma el borrado, con un código recién hecho (como el que llega por mail). */
  async function deletionOf({ id }) {
    const raw = crypto.randomBytes(32).toString('base64url');
    await db.run('INSERT INTO account_deletion_tokens (token_hash, user_id, expires_at) VALUES ($1,$2,$3)',
      [crypto.createHash('sha256').update(raw).digest('hex'), id, new Date(Date.now() + 3600_000).toISOString()]);
    return () => call('POST', '/api/auth/delete-account', { token: raw });
  }
  const deleteAccount = async (who) => (await deletionOf(who))();
  const leftOf = async (ngo) => (await db.get(
    `SELECT (SELECT COUNT(*) FROM users WHERE id=$2) + (SELECT COUNT(*) FROM ngos WHERE id=$1) + (SELECT COUNT(*) FROM projects WHERE ngo_id=$1) AS n`,
    [ngo.id, ngo.owner.id])).n;

  before(async () => {
    server = await setupTestServer({ seed: true });
    db = require('../../src/db');
    require('../../src/routes/enrollments').bulkEmailGapMs = 1;
    scene = enrollmentScene(server, db);
    ({ project, person, interview, noticesOf } = scene);
    cross = crossedRequests(db);
    mock.method(require('../../src/lib/email'), 'sendEmail', async (m) => { mails.push(m); return { ok: true }; });
  });
  after(async () => { mock.restoreAll(); if (server) await server.close(); });
  beforeEach(() => { mails = []; });

  describe('una persona', () => {
    const TITLE = 'Una persona que habías aceptado borró su cuenta';

    test('a la dueña de la ONG, por cada voluntariado activo donde la habían aceptado, sin decir quién es', async () => {
      const ngo = await newNgo();
      const [merienda, ropero, done, cancelled, waiting] = [
        await project({ ngo: ngo.id, title: 'Merienda' }), await project({ ngo: ngo.id, title: 'Ropero "grande"' }),
        await project({ ngo: ngo.id, status: 'completed' }), await project({ ngo: ngo.id, status: 'cancelled' }), await project({ ngo: ngo.id })];
      const p = await person(merienda, 'approved');
      for (const [id, status] of [[ropero, 'approved'], [done, 'approved'], [cancelled, 'approved'], [waiting, 'pending']]) await enroll(p, id, status);
      assert.equal((await deleteAccount(p)).status, 200);

      const notices = (await noticesOf(ngo.owner)).sort((a, b) => a.body.localeCompare(b.body));
      assert.deepEqual(notices, [
        { type: 'enrollment_cancelled', title: TITLE, body: 'Ya no va a "Merienda". Quedó un lugar libre.', data: { project_id: merienda } },
        { type: 'enrollment_cancelled', title: TITLE, body: 'Ya no va a "Ropero "grande"". Quedó un lugar libre.', data: { project_id: ropero } },
      ]);
      assert.equal((await scene.slots(merienda)).occupied, 0);
      assert.deepEqual([await noticesOf(ngo.coord), mails], [[], []], 'solo a la dueña y sin mail');
    });

    test('si el aviso no se puede guardar, la cuenta igual queda borrada', async () => {
      const ngo = await newNgo();
      const p = await person(await project({ ngo: ngo.id }), 'approved');
      const logged = mock.method(console, 'error', () => {});
      const run = db.run;
      mock.method(db, 'run', (sql, params) => (sql.includes('INTO notifications') ? Promise.reject(new Error('falla simulada')) : run(sql, params)));
      const r = await deleteAccount(p);
      db.run.mock.restore();
      logged.mock.restore();
      assert.deepEqual([r.status, await noticesOf(ngo.owner)], [200, []]);
      assert.match(logged.mock.calls.map((c) => c.arguments.join(' ')).join('\n'), /enrollment_cancelled: no se pudo avisar: falla simulada/);
      assert.equal(await db.get('SELECT 1 AS x FROM users WHERE id=$1', [p.id]), undefined);
    });
  });

  describe('una ONG', () => {
    test('a las aceptadas y a las pendientes de sus voluntariados activos, con un texto para cada caso', async () => {
      const ngo = await newNgo();
      const id = await project({ ngo: ngo.id, title: 'Merienda "grande"' });
      const [accepted, waiting, withInterview, rejected] = [
        await person(id, 'approved'), await person(id), await person(id), await person(id, 'rejected')];
      await interview(withInterview, id);
      const elsewhere = [await person(await project({ ngo: ngo.id, status: 'cancelled' }), 'approved'),
        await person(await project({ ngo: ngo.id, status: 'completed' }), 'approved'), await person(await project(), 'approved')];
      assert.equal((await deleteAccount(ngo.owner)).status, 200);

      const notice = (body) => [{ type: 'project_cancelled', title: 'Se canceló "Merienda "grande""', body, data: {} }];
      assert.deepEqual(await noticesOf(accepted), notice(`${ngo.name} ya no está en Sumate: ya no hace falta que vayas.`));
      assert.deepEqual(await noticesOf(waiting), notice(`${ngo.name} ya no está en Sumate: tu postulación no sigue.`));
      assert.deepEqual(await noticesOf(withInterview), notice(`${ngo.name} ya no está en Sumate: tu postulación no sigue y la entrevista tampoco.`));
      for (const p of [rejected, ...elsewhere]) assert.deepEqual(await noticesOf(p), []);
      assert.equal(Number(await leftOf(ngo)), 0);
    });

    test('el mail sale solo para las aceptadas, y no promete volver a avisar', async () => {
      const ngo = await newNgo();
      const [one, other] = [await project({ ngo: ngo.id, title: 'Ropero' }), await project({ ngo: ngo.id, title: 'Merienda' })];
      const [a, b, waiting] = [await person(one, 'approved'), await person(other, 'approved'), await person(one)];
      assert.equal((await deleteAccount(ngo.owner)).status, 200);
      await waitUntil(() => mails.length >= 2);
      assert.deepEqual([a, b, waiting].map((p) => mailsTo(p).map((m) => m.subject)), [['Se canceló "Ropero"'], ['Se canceló "Merienda"'], []]);
      const [{ html }] = mailsTo(a);
      assert.match(html, new RegExp(`<strong>${ngo.name}</strong> ya no está en Sumate`));
      assert.match(html, /ya no hace falta que\s+vayas/);
      assert.doesNotMatch(html, /volver? a activar|te avisamos/);
      assert.equal(mails.length, 2);
    });

    test('si fallan los avisos y los mails, la cuenta igual queda borrada', async () => {
      const ngo = await newNgo();
      const p = await person(await project({ ngo: ngo.id }), 'approved');
      const logged = mock.method(console, 'error', () => {});
      const run = db.run;
      mock.method(db, 'run', (sql, params) => (sql.includes('INTO notifications') ? Promise.reject(new Error('falla simulada')) : run(sql, params)));
      const email = require('../../src/lib/email');
      let tried = 0;
      const send = mock.method(email, 'sendEmail', () => { tried += 1; throw new Error('sin mails'); });
      const r = await deleteAccount(ngo.owner);
      await waitUntil(() => tried === 1);
      send.mock.restore();
      mock.method(email, 'sendEmail', async (m) => { mails.push(m); return { ok: true }; });
      db.run.mock.restore();
      logged.mock.restore();
      assert.deepEqual([r.status, tried, await noticesOf(p), Number(await leftOf(ngo))], [200, 1, [], 0]);
    });

    test('si la cuenta no se pudo borrar, no sale ningún aviso', async () => {
      const ngo = await newNgo();
      const p = await person(await project({ ngo: ngo.id }), 'approved');
      const logged = mock.method(console, 'error', () => {});
      const transaction = db.transaction;
      mock.method(db, 'transaction', (fn) => transaction((tx) => fn({ ...tx,
        run: (sql, params) => (sql.startsWith('DELETE FROM users') ? Promise.reject(new Error('falla simulada')) : tx.run(sql, params)) })));
      const r = await deleteAccount(ngo.owner);
      db.transaction.mock.restore();
      logged.mock.restore();
      assert.deepEqual([r.status, await noticesOf(p), mails], [500, [], []]);
    });
  });

  describe('una ONG, a la vez que otro pedido', () => {
    beforeEach(() => cross.open());
    afterEach(() => cross.close());

    /** Los dos pedidos cruzados en el voluntariado: `first` llega antes. Devuelve las dos respuestas, en ese orden. */
    async function crossed(projectId, first, second) {
      await cross.hold('SELECT 1 FROM projects WHERE id=$1 FOR UPDATE', [projectId]);
      const one = first();
      await cross.untilWaiting(1);
      const two = second();
      await cross.untilWaiting(2);
      await cross.release();
      return Promise.all([one, two]);
    }
    const decide = (p, status, ngo) => call('PATCH', `/api/enrollments/${p.enrollment}`, { status }, ngo.coord.token);
    const GOES = /ya no hace falta que vayas/, WAITS = /tu postulación no sigue/;
    const decisions = {
      'acepta a alguien': { from: 'pending', run: (p, ngo) => decide(p, 'approved', ngo), late: 409, notice: GOES },
      'rechaza a alguien que había aceptado': { from: 'approved', run: (p, ngo) => decide(p, 'rejected', ngo), late: 409, notice: null },
      'acepta en un lote': {
        from: 'pending', late: 200, notice: GOES,
        run: (p, ngo) => call('POST', '/api/enrollments/bulk', { ids: [p.enrollment], status: 'approved' }, ngo.coord.token),
      },
    };
    for (const [what, { from, run, late, notice }] of Object.entries(decisions)) {
      test(`la coordinadora ${what} antes: el borrado la espera y avisa lo que quedó`, async () => {
        const ngo = await newNgo();
        const id = await project({ ngo: ngo.id });
        const p = await person(id, from);
        const confirm = await deletionOf(ngo.owner);
        const [decision, deletion] = await crossed(id, () => run(p, ngo), confirm);
        assert.deepEqual([decision.status, deletion.status], [200, 200], JSON.stringify([decision.body, deletion.body]));
        const told = (await noticesOf(p)).filter((x) => x.type === 'project_cancelled');
        assert.equal(told.length, notice ? 1 : 0);
        if (notice) assert.match(told[0].body, notice);
        assert.equal(Number(await leftOf(ngo)), 0);
      });

      test(`la coordinadora ${what} cuando el borrado ya empezó: recibe un aviso claro y no un error`, async () => {
        const ngo = await newNgo();
        const id = await project({ ngo: ngo.id });
        const p = await person(id, from);
        const confirm = await deletionOf(ngo.owner);
        const [deletion, decision] = await crossed(id, confirm, () => run(p, ngo));
        assert.deepEqual([deletion.status, decision.status], [200, late], JSON.stringify([deletion.body, decision.body]));
        const told = await noticesOf(p);
        assert.equal(told.length, 1, 'no le llega también la decisión');
        assert.match(told[0].body, from === 'approved' ? GOES : WAITS);
        assert.equal(Number(await leftOf(ngo)), 0);
      });
    }

    test('una postulación que estaba entrando también recibe el aviso', async () => {
      const ngo = await newNgo();
      const id = await project({ ngo: ngo.id });
      const p = await account('Persona que se postula');
      const confirm = await deletionOf(ngo.owner);
      // Como POST /api/enrollments antes de confirmar: ya insertó su fila, y el borrado todavía no la puede ver.
      await cross.hold(`INSERT INTO enrollments (user_id, project_id, status) SELECT $1, id, 'pending' FROM projects WHERE id=$2 FOR KEY SHARE`, [p.id, id]);
      const deletion = confirm();
      await cross.untilWaiting(1);
      await cross.release();
      assert.equal((await deletion).status, 200);
      const told = await noticesOf(p);
      assert.equal(told.length, 1);
      assert.match(told[0].body, WAITS);
    });

    test('una postulación que llega después espera, y le dicen que ya no está', async () => {
      const ngo = await newNgo();
      const id = await project({ ngo: ngo.id });
      const p = await account('Persona que llega tarde');
      const confirm = await deletionOf(ngo.owner);
      const [deletion, application] = await crossed(id, confirm, () => call('POST', '/api/enrollments', { project_id: id }, p.token));
      assert.deepEqual([deletion.status, application.status, application.body.error], [200, 404, 'Proyecto no encontrado o inactivo']);
      assert.deepEqual(await noticesOf(p), []);
    });

    test('alguien que la seguía borra su cuenta a la vez: se borran las dos', async () => {
      const ngo = await newNgo();
      const id = await project({ ngo: ngo.id });
      const fan = await account('Persona que la sigue');
      await db.run('INSERT INTO ngo_follows (user_id, ngo_id) VALUES ($1,$2)', [fan.id, ngo.id]);
      await db.run('INSERT INTO project_follows (user_id, project_id) VALUES ($1,$2)', [fan.id, id]);
      await db.run('UPDATE ngos SET followers=1 WHERE id=$1', [ngo.id]);
      await db.run('UPDATE projects SET followers=1 WHERE id=$1', [id]);
      const [confirm, confirmFan] = [await deletionOf(ngo.owner), await deletionOf(fan)];
      const rs = await crossed(id, confirm, confirmFan);
      assert.deepEqual(rs.map((r) => r.status), [200, 200]);
      assert.equal(Number(await leftOf(ngo)), 0);
    });

    test('diez vueltas de todo junto: nadie recibe un 500 y a cada persona le llega el aviso que corresponde', async () => {
      for (let i = 1; i <= 10; i++) {
        const ngo = await newNgo();
        const id = await project({ ngo: ngo.id });
        const [one, two, three] = [await person(id), await person(id), await person(id, 'approved')];
        const late = await account('Persona que se postula');
        const confirm = await deletionOf(ngo.owner);
        const [deletion, bulk, single, reject, application] = await Promise.all([
          confirm(),
          call('POST', '/api/enrollments/bulk', { ids: [one.enrollment], status: 'approved' }, ngo.coord.token),
          decide(two, 'approved', ngo), decide(three, 'rejected', ngo),
          call('POST', '/api/enrollments', { project_id: id }, late.token),
        ]);
        assert.equal(deletion.status, 200, `vuelta ${i}`);
        for (const r of [bulk, single, reject, application]) assert.ok(r.status < 500, `vuelta ${i}: ${r.status} ${JSON.stringify(r.body)}`);
        assert.equal(Number(await leftOf(ngo)), 0, `vuelta ${i}: no queda nada`);

        const told = async (p) => (await noticesOf(p)).filter((x) => x.type === 'project_cancelled').map((x) => x.body);
        const expected = {
          one: bulk.body.summary?.applied === 1 ? GOES : WAITS, two: single.status === 200 ? GOES : WAITS,
          three: reject.status === 200 ? null : GOES, late: application.status === 201 ? WAITS : null,
        };
        for (const [key, p] of Object.entries({ one, two, three, late })) {
          const bodies = await told(p);
          assert.equal(bodies.length, expected[key] ? 1 : 0, `vuelta ${i}, ${key}: ${bodies}`);
          if (expected[key]) assert.match(bodies[0], expected[key], `vuelta ${i}, ${key}`);
        }
      }
    });
  });
});
