// test/integration/donaciones-migracion.test.js
//
// migrate.js sobre una base de antes que ya tiene donaciones. Corre en cada arranque de la API (y si falla, no arranca):
// no puede caerse por los datos que encuentre, no puede cambiarlos, y correrlo de nuevo tiene que dar lo mismo.
const { test, describe, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { setupTestDb } = require('./helpers');

const MIGRATE = path.join(__dirname, '../../scripts/migrate.js');

describe('migrate.js sobre una base con donaciones', () => {
  let db, close;

  const migrate = () => {
    const r = spawnSync('node', [MIGRATE], { env: { ...process.env }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout + r.stderr;
  };
  const donations = () => db.all('SELECT id, user_id, monto, estado, external_payment_id FROM donaciones ORDER BY id');
  const donate = (id, paymentId) => db.run(
    `INSERT INTO donaciones (id, user_id, monto, estado, external_payment_id) VALUES ($1,'mig-user',1500,'completada',$2)`, [id, paymentId]);

  before(async () => {
    ({ db, close } = await setupTestDb());
    migrate();
    await db.run(`INSERT INTO users (id, name, email, password, role) VALUES ('mig-user','Migra','migra@example.com','x','volunteer')`);
  });
  after(async () => { if (close) await close(); });

  describe('un pago, una sola fila', () => {
    const hasIndex = async () => (await db.all(
      `SELECT 1 FROM pg_indexes WHERE schemaname = current_schema() AND indexname = 'idx_donaciones_pago'`)).length === 1;
    // Como estaba antes de que cada pago tuviera su fila.
    beforeEach(async () => {
      await db.run('DELETE FROM donaciones');
      await db.run('DROP INDEX IF EXISTS idx_donaciones_pago');
      await db.run('ALTER TABLE donaciones DROP COLUMN IF EXISTS donacion_original_id');
    });

    test('con donaciones sin pago (NULL) y pagadas: agrega el índice y la columna, y no cambia ninguna', async () => {
      for (const [id, pago] of [['m-1', null], ['m-2', null], ['m-3', '100'], ['m-4', '101']]) await donate(id, pago);
      const saved = await donations();
      migrate();
      assert.equal(await hasIndex(), true);
      assert.deepEqual(await donations(), saved);
      assert.deepEqual(await db.all('SELECT DISTINCT donacion_original_id FROM donaciones'), [{ donacion_original_id: null }]);
      await assert.rejects(donate('m-5', '100'), { code: '23505' }, 'el mismo pago no entra dos veces');
      migrate();
      assert.deepEqual(await donations(), saved, 'correrlo de nuevo no cambia nada');
    });

    test('con el mismo pago en dos donaciones: no se cae, dice cuál es y termina; sin la repetida, arma el índice', async () => {
      for (const [id, pago] of [['m-1', '200'], ['m-2', '200'], ['m-3', '201'], ['m-4', null], ['m-5', null]]) await donate(id, pago);
      const saved = await donations();
      const out = migrate();
      assert.match(out, /Falta el índice idx_donaciones_pago.*: 200 \(2 filas\)\s/);
      assert.doesNotMatch(out, /201/, 'los que están una sola vez no se nombran');
      assert.match(out, /Migraciones completadas/);
      assert.equal(await hasIndex(), false);
      assert.deepEqual(await donations(), saved, 'no borra ni cambia nada por su cuenta');

      await db.run(`DELETE FROM donaciones WHERE id='m-2'`);
      assert.doesNotMatch(migrate(), /Falta el índice/);
      assert.equal(await hasIndex(), true);
    });
  });

  describe('la donación queda aunque se borre la cuenta de quien donó', () => {
    const userLink = async () => {
      const found = await db.all(
        `SELECT c.oid, c.conname, pg_get_constraintdef(c.oid) AS definition, a.attnotnull AS required
         FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attname = 'user_id'
         WHERE c.contype = 'f' AND c.conrelid = 'donaciones'::regclass AND c.confrelid = 'users'::regclass`);
      assert.equal(found.length, 1);
      const [{ oid, ...link }] = found;
      return { oid, link };
    };
    const KEEPS = { conname: 'donaciones_user_id_fkey', definition: 'FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL', required: false };
    // Como la creaba migrate.js hasta el 2026-12-22, con el nombre que le hubiera puesto Postgres.
    const goBack = (name) => db.query(
      `ALTER TABLE donaciones DROP CONSTRAINT donaciones_user_id_fkey, ALTER COLUMN user_id SET NOT NULL,
         ADD CONSTRAINT "${name}" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE`);

    beforeEach(async () => {
      await db.run('DELETE FROM donaciones');
      await db.run(`INSERT INTO users (id, name, email, password, role) VALUES ('mig-user','Migra','migra@example.com','x','volunteer') ON CONFLICT DO NOTHING`);
    });

    test('una base nueva ya nace así', async () => assert.deepEqual((await userLink()).link, KEEPS));

    for (const name of ['donaciones_user_id_fkey', 'Otro nombre']) {
      test(`una base de antes, con donaciones ("${name}"): cambia una sola vez, y no toca ninguna`, async () => {
        await goBack(name);
        for (const [id, pago] of [['m-1', null], ['m-2', '300']]) await donate(id, pago);
        const saved = await donations();
        migrate();
        const { oid, link } = await userLink();
        assert.deepEqual(link, KEEPS, 'igual que una base nueva');
        assert.deepEqual(await donations(), saved);
        migrate();
        assert.equal((await userLink()).oid, oid, 'la segunda vez no la vuelve a cambiar');

        await db.run(`DELETE FROM users WHERE id='mig-user'`);
        const kept = saved.map((d) => ({ ...d, user_id: null }));
        assert.deepEqual(await donations(), kept);
        migrate();
        assert.deepEqual(await donations(), kept, 'con donaciones sin persona también corre');
      });
    }
  });
});
