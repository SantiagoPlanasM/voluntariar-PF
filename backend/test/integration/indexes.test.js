// test/integration/indexes.test.js
//
// Las listas que crecen con el uso (avisos, postulaciones con su entrevista) tienen un índice que las sirve. Se toma la
// consulta que manda la ruta de verdad y se le pide el plan a Postgres: si alguien cambia el orden o el filtro y el índice
// deja de servir, se ve acá y no cuando haya miles de filas.
// Las tablas de los tests son chicas y Postgres prefiere recorrerlas enteras y ordenar: se le pide que lo evite. Si un índice
// puede servirlo, lo usa; si no puede, el plan recorre u ordena igual.
const { test, describe, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const { setupTestServer } = require('./helpers');

describe('Las listas que crecen usan un índice', () => {
  let server, db;
  const tokens = {};

  before(async () => {
    server = await setupTestServer({ seed: true });
    db = require('../../src/db');
    for (const email of ['maria@example.com', 'admin@sustentando.org']) {
      const r = await fetch(`${server.baseUrl}/api/auth/login`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'Password1' }),
      });
      tokens[email] = (await r.json()).token;
    }
  });
  after(async () => { mock.restoreAll(); if (server) await server.close(); });

  /** Pide `path` y devuelve los nodos del plan de la consulta que mandó la ruta (la que cumple `matches`). */
  const planOf = async (path, email, matches) => {
    const query = db.pool.query.bind(db.pool);
    let sent;
    mock.method(db.pool, 'query', (text, params) => {
      if (matches.test(text)) sent = [text, params];
      return query(text, params);
    });
    const r = await fetch(`${server.baseUrl}${path}`, { headers: { Authorization: `Bearer ${tokens[email]}` } });
    mock.restoreAll();
    assert.equal(r.status, 200);
    assert.ok(sent, `${path} no mandó la consulta que se busca`);
    return db.transaction(async (tx) => {
      await tx.run('SET LOCAL enable_seqscan = off');
      await tx.run('SET LOCAL enable_sort = off');
      const { rows } = await tx.query(`EXPLAIN (FORMAT JSON) ${sent[0]}`, sent[1]);
      const nodes = [];
      const walk = (n) => { nodes.push(n); (n.Plans || []).forEach(walk); };
      walk(rows[0]['QUERY PLAN'][0].Plan);
      return nodes;
    });
  };

  test('los últimos avisos salen del índice ya ordenados: no se ordenan todos los de la persona', async () => {
    const nodes = await planOf('/api/notifications', 'maria@example.com', /FROM notifications.*ORDER BY/s);
    assert.ok(nodes.some((n) => n['Index Name'] === 'idx_notifications_user_created'), nodes.map((n) => n['Index Name'] || n['Node Type']).join(', '));
    assert.ok(!nodes.some((n) => /Sort/.test(n['Node Type'])));
  });

  for (const [path, email] of [['/api/enrollments/my', 'maria@example.com'], ['/api/enrollments/ngo', 'admin@sustentando.org']]) {
    test(`${path}: la entrevista de cada postulación se busca por índice`, async () => {
      const nodes = await planOf(path, email, /FROM reuniones r2/);
      assert.ok(nodes.some((n) => n['Index Name'] === 'idx_reuniones_enrollment'), nodes.map((n) => n['Index Name'] || n['Node Type']).join(', '));
    });
  }
});
