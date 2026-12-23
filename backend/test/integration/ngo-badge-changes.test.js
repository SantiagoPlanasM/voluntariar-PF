// test/integration/ngo-badge-changes.test.js
//
// La insignia vale para el nombre y el CUIT que se revisaron (decisión del dueño, 22/12/2026). Guardar otros en
// PUT /api/ngos/me, con la validación aprobada:
//   - primero pregunta: 409 con `code: 'badge_loss'`, sin guardar nada;
//   - con `accept_badge_loss: true`, guarda y la validación deja de estar aprobada, juntos. La ONG ve qué cambió y vuelve a
//     mandar la documentación (el reenvío se prueba en ngo-validacion.test.js).
// El logo y los demás datos no cuentan. Guardar y aprobar a la vez: una espera a la otra (toman primero la fila de la ONG).
const { test, describe, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { setupTestServer } = require('./helpers');
const { crossedRequests } = require('./crossed-requests');

const ASK = {
  status: 409,
  body: { error: 'Si cambiás el nombre o el CUIT, la ONG pierde la insignia hasta que volvamos a revisar la documentación.', code: 'badge_loss' },
};
const NAME = 'Sustentando';   // ngo-1 en la semilla
const CUIT = '30-71234567-1', OTHER_CUIT = '30-50000000-3', THIRD_CUIT = '20-12345678-6';

describe('La insignia vale para el nombre y el CUIT que se revisaron', () => {
  let server, baseUrl, db, ngo, admin, maria, cross, savedAdmins;

  const call = (path, { token, method = 'GET', body } = {}) => fetch(`${baseUrl}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
  const login = async (email) => (await call('/api/auth/login', { method: 'POST', body: { email, password: 'Password1' } })).body.token;

  const save = (body) => call('/api/ngos/me', { token: ngo, method: 'PUT', body });
  const mine = async () => (await call('/api/ngos/me/validacion', { token: ngo })).body.validation;
  const profile = () => db.get(`SELECT nombre, cuit, descripcion FROM ngos WHERE id='ngo-1'`);
  const row = () => db.get(`SELECT estado, cuit, motivo, revisado_por, revisado_at FROM ngo_validaciones WHERE ngo_id='ngo-1'`);
  /** La insignia de Sustentando en su perfil, en un voluntariado suyo y en las ONG que alguien sigue. */
  const badges = async () => [
    (await call('/api/ngos/ngo-1')).body.ngo.verified,
    (await call('/api/projects/proj-1')).body.project.ngo_verified,
    (await call('/api/follows/ngo', { token: maria })).body.ngos.find((n) => n.id === 'ngo-1').verified,
  ];
  const HAS = [true, true, true], LOST = [false, false, false];

  /** La validación de Sustentando en ese estado, decidida por el admin (salvo en revisión), y el perfil con ese CUIT. */
  async function validation(estado, profileCuit = null) {
    const decided = estado === 'en_revision' ? [null, null] : ['user-vol-2', '2026-12-01T10:00:00.000Z'];
    await db.run(`UPDATE ngos SET nombre=$1, cuit=$2, descripcion='La de antes' WHERE id='ngo-1'`, [NAME, profileCuit]);
    await db.run(`DELETE FROM ngo_validaciones WHERE ngo_id='ngo-1'`);
    await db.run(
      `INSERT INTO ngo_validaciones (ngo_id, cuit, personeria, estatuto_id, constancia_id, estado, motivo, revisado_por, revisado_at, updated_at)
       VALUES ('ngo-1',$1,'fundacion','doc-e','doc-c',$2,$3,$4,$5,'2026-12-01T10:00:00Z')`,
      [CUIT, estado, estado === 'rechazada' ? 'Falta la firma del estatuto' : null, ...decided]);
  }

  before(async () => {
    savedAdmins = process.env.ADMIN_EMAILS;
    process.env.ADMIN_EMAILS = 'juan@example.com';
    server = await setupTestServer({ seed: true });
    baseUrl = server.baseUrl;
    db = require('../../src/db');
    cross = crossedRequests(db);
    [ngo, maria] = await Promise.all(['admin@sustentando.org', 'maria@example.com'].map(login));
    admin = require('../../src/middleware/auth').signToken({ id: 'user-vol-2', email: 'juan@example.com', role: 'volunteer', name: 'Juan' }, { via: 'google' });
    await db.run(`INSERT INTO ngo_follows (user_id, ngo_id) VALUES ('user-vol-1','ngo-1') ON CONFLICT DO NOTHING`);
    assert.equal((await save({ category: 'Salud' })).status, 200);   // una fila para trabar en los cruces
  });
  after(async () => {
    if (savedAdmins === undefined) delete process.env.ADMIN_EMAILS; else process.env.ADMIN_EMAILS = savedAdmins;
    if (server) await server.close();
  });

  describe('primero pregunta', () => {
    beforeEach(() => validation('aprobada', CUIT));

    for (const [what, body] of [
      ['otro nombre', { name: 'Fundación Luna' }],
      ['el mismo nombre con otras mayúsculas', { name: 'SUSTENTANDO' }],
      ['otro CUIT', { cuit: OTHER_CUIT }],
      ['otro CUIT, escrito sin guiones', { cuit: OTHER_CUIT.replaceAll('-', '') }],
      ['los dos', { name: 'Fundación Luna', cuit: OTHER_CUIT }],
    ]) {
      test(`${what}: 409 y no se guarda nada, tampoco lo demás`, async () => {
        const before = [await profile(), await row()];
        assert.deepEqual(await save({ ...body, description: 'La nueva' }), ASK);
        assert.deepEqual([await profile(), await row()], before);
        assert.deepEqual(await badges(), HAS);
      });
    }

    test('aceptar es `true`, nada más', async () => {
      for (const accept_badge_loss of ['true', 1, {}, [true], false, null]) {
        assert.deepEqual(await save({ name: 'Fundación Luna', accept_badge_loss }), ASK, JSON.stringify(accept_badge_loss));
      }
      assert.equal((await profile()).nombre, NAME);
      assert.deepEqual(await badges(), HAS);
    });
  });

  describe('si acepta', () => {
    for (const [what, body, reason] of [
      ['el nombre', { name: '  Fundación Luna ' }, `Cambiaste el nombre: antes era «${NAME}».`],
      ['el CUIT', { cuit: OTHER_CUIT }, `Cambiaste el CUIT: el que revisamos era ${CUIT}.`],
      ['los dos', { name: 'Fundación Luna', cuit: OTHER_CUIT }, `Cambiaste el nombre: antes era «${NAME}». Cambiaste el CUIT: el que revisamos era ${CUIT}.`],
    ]) {
      test(`cambiar ${what}: se guarda, la insignia desaparece en todos lados y la ONG ve por qué`, async () => {
        await validation('aprobada', CUIT);
        const r = await save({ ...body, description: 'La nueva', accept_badge_loss: true });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.deepEqual(await profile(), {
          nombre: body.name?.trim() ?? NAME, cuit: body.cuit ?? CUIT, descripcion: 'La nueva',
        });
        assert.deepEqual(await badges(), LOST);
        // Sin fecha de revisión: así se distingue de un rechazo, que siempre la lleva.
        assert.deepEqual(await row(), { estado: 'rechazada', cuit: CUIT, motivo: reason, revisado_por: null, revisado_at: null });
        const v = await mine();
        assert.deepEqual([v.status, v.reason, v.reviewed_at], ['outdated', reason, null]);
        assert.ok(Date.parse(v.submitted_at) > Date.parse('2026-12-02'), `desde cuándo: ${v.submitted_at}`);
      });
    }

    test('el perfil no tenía CUIT y pone uno que no es el que se revisó', async () => {
      await validation('aprobada', null);
      assert.deepEqual(await save({ cuit: OTHER_CUIT }), ASK);
      assert.equal((await save({ cuit: OTHER_CUIT, accept_badge_loss: true })).status, 200);
      assert.equal((await row()).motivo, `Cambiaste el CUIT: el que revisamos era ${CUIT}.`);
    });

    test('si el guardado falla a mitad de camino, no cambia el perfil ni pierde la insignia', async (t) => {
      await validation('aprobada', CUIT);
      const { transaction } = db;
      t.mock.method(console, 'error', () => {});
      db.transaction = (fn) => transaction((tx) => fn({
        ...tx, run: (sql, params) => (sql.includes('INSERT INTO ngo_categorias') ? Promise.reject(new Error('falla simulada')) : tx.run(sql, params)),
      }));
      let r;
      try { r = await save({ name: 'Fundación Luna', category: 'Educación', accept_badge_loss: true }); }
      finally { db.transaction = transaction; }
      assert.equal(r.status, 500);
      assert.equal((await profile()).nombre, NAME);
      assert.deepEqual(await badges(), HAS);
    });

    test('ya sin la insignia, vuelve a cambiar: no pregunta, y sigue diciendo el nombre que se había revisado', async () => {
      await validation('aprobada', CUIT);
      assert.equal((await save({ name: 'Fundación Luna', accept_badge_loss: true })).status, 200);
      assert.equal((await save({ name: 'Fundación Marte' })).status, 200);
      assert.equal((await row()).motivo, `Cambiaste el nombre: antes era «${NAME}».`);
      // Volver al nombre de antes tampoco la devuelve: la tienen que revisar.
      assert.equal((await save({ name: NAME })).status, 200);
      assert.equal((await mine()).status, 'outdated');
      assert.deepEqual(await badges(), LOST);
    });
  });

  describe('no la pierde', () => {
    for (const [what, profileCuit, body] of [
      ['el mismo nombre con espacios en los bordes', CUIT, { name: `  ${NAME} ` }],
      ['vaciar el CUIT', CUIT, { cuit: '' }],
      ['borrar el CUIT con null', CUIT, { cuit: null }],
      ['poner el CUIT que se revisó, sin guiones', null, { cuit: CUIT.replaceAll('-', '') }],
      ['el formulario entero, sin tocar ninguno de los dos', CUIT, { name: NAME, cuit: CUIT, mission: 'Otra misión', location: 'Córdoba', category: 'Salud' }],
      ['el formulario entero, si el perfil no tiene CUIT', null, { name: NAME, cuit: '', mission: 'Otra misión' }],
      ['el logo y la portada', CUIT, { logo: 'https://example.com/logo.png', cover_image: 'https://example.com/portada.png' }],
      ['aceptar sin cambiar nada', CUIT, { name: NAME, accept_badge_loss: true }],
      // De antes de esta regla: el perfil ya tenía otro CUIT cuando se validó. Este guardado no lo cambió.
      ['un CUIT que ya era otro', OTHER_CUIT, { name: NAME, cuit: OTHER_CUIT }],
    ]) {
      test(`${what}: se guarda sin preguntar`, async () => {
        await validation('aprobada', profileCuit);
        const r = await save({ ...body, description: 'La nueva' });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal((await profile()).descripcion, 'La nueva');
        assert.deepEqual(await badges(), HAS);
        assert.equal((await mine()).status, 'approved');
      });
    }

    test('un nombre que ya estaba guardado con espacios: ni al mandarlo sin ellos ni al cambiar otro dato', async () => {
      for (const body of [{ name: NAME }, { mission: 'Otra misión' }]) {
        await validation('aprobada', CUIT);
        await db.run(`UPDATE ngos SET nombre=$1 WHERE id='ngo-1'`, [`  ${NAME} `]);
        assert.equal((await save(body)).status, 200, JSON.stringify(body));
        assert.deepEqual(await badges(), HAS);
      }
    });

    test('un CUIT que ya era otro, cambiado por un tercero: pregunta', async () => {
      await validation('aprobada', OTHER_CUIT);
      assert.deepEqual(await save({ cuit: THIRD_CUIT }), ASK);
    });
  });

  for (const [estado, status] of [['en_revision', 'pending'], ['rechazada', 'rejected']]) {
    test(`con la validación ${estado}, cambia los dos sin preguntar y la validación queda como estaba`, async () => {
      await validation(estado, CUIT);
      const before = await row();
      assert.equal((await save({ name: 'Fundación Luna', cuit: OTHER_CUIT })).status, 200);
      assert.deepEqual(await row(), before);
      assert.equal((await mine()).status, status);
    });
  }

  test('sin haber pedido la validación, cambia los dos sin preguntar', async () => {
    await validation('en_revision');
    await db.run(`DELETE FROM ngo_validaciones WHERE ngo_id='ngo-1'`);
    assert.equal((await save({ name: 'Fundación Luna', cuit: OTHER_CUIT })).status, 200);
    assert.deepEqual(await mine(), { status: 'none' });
  });

  describe('a la vez', () => {
    beforeEach(() => cross.open());
    afterEach(() => cross.close());

    /** Aprueba lo que muestra la lista en este momento. */
    const approval = async () => {
      const seen = (await call('/api/admin/validaciones', { token: admin })).body.validations.find((v) => v.ngo_id === 'ngo-1');
      return () => call(`/api/admin/validaciones/${seen.id}/aprobar`, { token: admin, method: 'POST', body: seen });
    };

    test('dos cambios juntos: se guardan los dos, y el motivo dice el nombre que se había revisado', async () => {
      await validation('aprobada', CUIT);
      await cross.hold(`SELECT 1 FROM ngos WHERE id='ngo-1' FOR UPDATE`);
      const answers = [save({ name: 'Fundación Luna', accept_badge_loss: true }), save({ name: 'Fundación Marte', accept_badge_loss: true })];
      await cross.untilWaiting(2);
      await cross.release();
      assert.deepEqual((await Promise.all(answers)).map((r) => r.status), [200, 200]);
      assert.equal((await row()).motivo, `Cambiaste el nombre: antes era «${NAME}».`);
      assert.deepEqual(await badges(), LOST);
    });

    test('la aprobación llega con el cambio de nombre a medio guardar: no se aprueba un nombre que nadie vio', async () => {
      await validation('en_revision', CUIT);
      const approve = await approval();
      await cross.hold(`SELECT 1 FROM ngo_categorias WHERE ngo_id='ngo-1' FOR UPDATE`);   // el guardado queda con el nombre ya escrito
      const change = save({ name: 'Fundación Luna', category: 'Educación' });
      await cross.untilWaiting(1);
      const decision = approve();
      await cross.untilWaiting(2);
      await cross.release();
      assert.deepEqual([(await change).status, (await decision).status], [200, 409]);
      assert.equal((await row()).estado, 'en_revision');
      assert.deepEqual(await badges(), LOST);
    });

    test('el cambio de nombre llega con la aprobación a medio guardar: pregunta, como a cualquier validada', async () => {
      await validation('en_revision', CUIT);
      const approve = await approval();
      await cross.hold(`SELECT 1 FROM ngo_validaciones WHERE ngo_id='ngo-1' FOR UPDATE`);
      const decision = approve();
      await cross.untilWaiting(1);
      const change = save({ name: 'Fundación Luna' });
      await cross.untilWaiting(2);
      await cross.release();
      assert.equal((await decision).status, 200);
      assert.deepEqual(await change, ASK);
      assert.equal((await profile()).nombre, NAME);
      assert.deepEqual(await badges(), HAS);
    });

    test('si la validación deja de estar aprobada en ese momento, el guardado no la pisa', async () => {
      await validation('aprobada', CUIT);
      await cross.hold(`UPDATE ngo_validaciones SET estado='en_revision' WHERE ngo_id='ngo-1'`);
      const change = save({ name: 'Fundación Luna', accept_badge_loss: true });
      await cross.untilWaiting(1);
      await cross.release();
      assert.equal((await change).status, 200);
      const { estado, motivo } = await row();
      assert.deepEqual([estado, motivo], ['en_revision', null]);
    });
  });
});
