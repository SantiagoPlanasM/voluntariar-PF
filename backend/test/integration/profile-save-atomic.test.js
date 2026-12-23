// test/integration/profile-save-atomic.test.js
//
// Guardar el perfil de la ONG o de la empresa (PUT /api/ngos/me y PUT /api/empresas/me) es una sola operación: los datos y
// la categoría quedan juntos o no queda nada, y dos guardados a la vez van uno después del otro.
const { test, describe, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { setupTestServer, waitUntil } = require('./helpers');

let server, db;
before(async () => {
  server = await setupTestServer({ seed: true });
  db = require('../../src/db');
});
after(async () => { if (server) await server.close(); });

const call = (path, { token, method = 'GET', body } = {}) => fetch(`${server.baseUrl}${path}`, {
  method,
  headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  body: body ? JSON.stringify(body) : undefined,
}).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));

/** Cuántas conexiones esperan a `pid`, directamente o detrás de otra que lo espera. */
const waiting = async (pid) => Number((await db.get(
  `WITH RECURSIVE w(pid) AS (
     SELECT $1::int UNION SELECT a.pid FROM pg_stat_activity a JOIN w ON w.pid = ANY(pg_blocking_pids(a.pid))
   ) SELECT COUNT(*) - 1 AS n FROM w`, [pid])).n);

const profiles = {
  'la ONG': { path: '/api/ngos', email: 'admin@sustentando.org', key: 'ngos', table: 'ngos', categories: 'ngo_categorias', owner: 'ngo_id' },
  'la empresa': { path: '/api/empresas', email: 'admin@techcorp.com', key: 'empresas', table: 'empresas', categories: 'empresa_categorias', owner: 'empresa_id' },
};
for (const [who, { path, email, key, table, categories, owner }] of Object.entries(profiles)) {
  describe(`El perfil de ${who}`, () => {
    let token, id;
    const save = (body) => call(`${path}/me`, { token, method: 'PUT', body });
    const row = () => db.get(`SELECT nombre, descripcion FROM ${table} WHERE id=$1`, [id]);
    const saved = async () => (await db.all(
      `SELECT c.nombre FROM ${categories} x JOIN categorias c ON c.id = x.categoria_id WHERE x.${owner}=$1`, [id])).map((r) => r.nombre);

    /** Dos guardados que se encuentran con las filas de `sql` tomadas por otra conexión, y siguen los dos cuando las suelta. */
    const together = async (sql, first, second) => {
      const other = await db.pool.connect();
      try {
        await other.query('BEGIN');
        await other.query(sql, [id]);
        const answers = [save(first), save(second)];
        await waitUntil(async () => (await waiting(other.processID)) === 2);
        await other.query('ROLLBACK');
        return (await Promise.all(answers)).map((r) => r.status);
      } finally { other.release(true); }   // true: si algo falló, la conexión no vuelve al pool con la transacción abierta
    };
    const CATEGORY_ROWS = `SELECT 1 FROM ${categories} WHERE ${owner}=$1 FOR UPDATE`;

    before(async () => {
      token = (await call('/api/auth/login', { method: 'POST', body: { email, password: 'Password1' } })).body.token;
      id = (await db.get(`SELECT p.id FROM ${table} p JOIN users u ON u.id = p.user_id WHERE u.email=$1`, [email])).id;
    });
    beforeEach(async () => {
      const r = await save({ name: 'Nombre de antes', description: 'Descripción de antes', category: 'Salud' });
      assert.equal(r.status, 200, JSON.stringify(r.body));
    });

    test('dos categorías a la vez: queda una sola, y el perfil sale una vez en el listado', async () => {
      assert.deepEqual(await together(CATEGORY_ROWS, { category: 'Educación' }, { category: 'Medio Ambiente' }), [200, 200]);
      assert.equal((await saved()).length, 1);
      assert.equal((await call(path)).body[key].filter((p) => p.id === id).length, 1);
    });

    test('la misma categoría dos veces a la vez (doble click en Guardar): los dos salen bien', async () => {
      assert.deepEqual(await together(CATEGORY_ROWS, { category: 'Educación' }, { category: 'Educación' }), [200, 200]);
      assert.deepEqual(await saved(), ['Educación']);
    });

    test('dos datos distintos a la vez: quedan los dos', async () => {
      const profileRow = `SELECT 1 FROM ${table} WHERE id=$1 FOR UPDATE`;
      assert.deepEqual(await together(profileRow, { name: 'Nombre nuevo' }, { description: 'Descripción nueva' }), [200, 200]);
      assert.deepEqual(await row(), { nombre: 'Nombre nuevo', descripcion: 'Descripción nueva' });
    });

    test('si no se puede guardar la categoría, tampoco cambia el resto', async () => {
      const { run, transaction } = db;
      const failing = (original) => (sql, params) => (sql.includes(`INSERT INTO ${categories}`)
        ? Promise.reject(new Error('falla simulada')) : original(sql, params));
      db.run = failing(run);
      db.transaction = (fn) => transaction((tx) => fn({ ...tx, run: failing(tx.run) }));
      let r;
      try { r = await save({ name: 'No debería quedar', category: 'Educación' }); }
      finally { Object.assign(db, { run, transaction }); }
      assert.equal(r.status, 500);
      assert.deepEqual([await row(), await saved()], [{ nombre: 'Nombre de antes', descripcion: 'Descripción de antes' }, ['Salud']]);
    });

    test('una categoría que no existe no cambia la que había, y el resto se guarda', async () => {
      assert.equal((await save({ name: 'Nombre nuevo', category: 'No existe' })).status, 200);
      assert.deepEqual([(await row()).nombre, await saved()], ['Nombre nuevo', ['Salud']]);
    });

    test('una cuenta sin ese perfil: 404', async () => {
      const { user_id: userId } = await db.get(`SELECT user_id FROM ${table} WHERE id=$1`, [id]);
      await db.run(`INSERT INTO users (id, name, email, password, role) VALUES ($1,'Otra cuenta',$2,'x','volunteer')`, [`otra-${table}`, `${table}@example.com`]);
      await db.run(`UPDATE ${table} SET user_id=$1 WHERE id=$2`, [`otra-${table}`, id]);
      try { assert.equal((await save({ name: 'Nombre nuevo' })).status, 404); }
      finally { await db.run(`UPDATE ${table} SET user_id=$1 WHERE id=$2`, [userId, id]); }
      assert.equal((await row()).nombre, 'Nombre de antes');
    });
  });
}
