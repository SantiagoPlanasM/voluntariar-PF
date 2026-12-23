// test/integration/crossed-requests.js — pedidos que se cruzan en una fila, siempre en el mismo orden.
//
// Otra conexión toma la fila, los pedidos quedan esperando y recién ahí se suelta: cada test prueba siempre el mismo cruce,
// sin depender del azar. open() va antes de cada test y close(), después.
const assert = require('node:assert/strict');
const { waitUntil } = require('./helpers');

function crossedRequests(db) {
  let holder;

  /** Cuántos pedidos esperan la fila, o a otro que la espera. */
  async function waiting() {
    const seen = [holder.processID];
    for (let i = 0; i < seen.length; i++) {
      const rows = await db.all('SELECT pid FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))', [seen[i]]);
      for (const { pid } of rows) if (!seen.includes(pid)) seen.push(pid);
    }
    return seen.length - 1;
  }

  return {
    waiting,
    open: async () => { holder = await db.pool.connect(); },
    close: async () => { await holder.query('ROLLBACK'); holder.release(); },
    /** Toma una fila (o la cambia sin confirmar) desde otra conexión, hasta que se llame a release(). */
    hold: async (sql, params) => {
      await holder.query('BEGIN');
      await holder.query(sql, params);
    },
    release: () => holder.query('COMMIT'),
    untilWaiting: async (count) => {
      await waitUntil(async () => (await waiting()) >= count);
      assert.equal(await waiting(), count, 'los pedidos quedaron cruzados');
    },
  };
}

module.exports = { crossedRequests };
