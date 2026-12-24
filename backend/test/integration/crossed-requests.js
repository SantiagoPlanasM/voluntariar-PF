// test/integration/crossed-requests.js — pedidos que se cruzan en una fila, siempre en el mismo orden.
//
// Otra conexión toma la fila, los pedidos quedan esperando y recién ahí se suelta: cada test prueba siempre el mismo cruce,
// sin depender del azar. Casi siempre alcanza con whileRowLocked(). crossedRequests() es para hacer algo más en el medio:
// open() va antes de cada test y close(), después.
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
    /** Algo más desde esa conexión, antes de soltar la fila. */
    query: (sql, params) => holder.query(sql, params),
    release: () => holder.query('COMMIT'),
    untilWaiting: async (count) => {
      await waitUntil(async () => (await waiting()) >= count);
      assert.equal(await waiting(), count, 'los pedidos quedaron cruzados');
    },
    /** Con una fila tomada, manda el primer pedido hasta que espera y el segundo hasta que espera o contesta. Ahí la suelta y
     *  devuelve las dos respuestas. Para cuando el segundo puede no tener que esperar a nadie. */
    async crossing(sql, params, first, second) {
      await this.hold(sql, params);
      const one = first();
      await this.untilWaiting(1);
      let answered = false;
      const two = second().finally(() => { answered = true; });
      await waitUntil(async () => answered || (await waiting()) >= 2);
      await this.release();
      return Promise.all([one, two]);
    },
  };
}

/** Toma una fila con `sql` desde otra conexión, manda el pedido (`send`), espera a que quede trabado ahí y recién entonces
 *  confirma. Devuelve la respuesta. Con una lista, salen de a uno, cada uno cuando el anterior ya está esperando, y devuelve
 *  todas en ese orden. `finish`: qué hace la otra conexión al final, si no es solo confirmar. */
async function whileRowLocked(db, sql, params, send, finish = (query) => query('COMMIT')) {
  const cross = crossedRequests(db);
  await cross.open();
  try {
    await cross.hold(sql, params);
    const answers = [];
    for (const one of [send].flat()) {
      answers.push(one());
      await cross.untilWaiting(answers.length);
    }
    await finish(cross.query);
    return Array.isArray(send) ? await Promise.all(answers) : await answers[0];
  } finally {
    await cross.close();
  }
}

module.exports = { crossedRequests, whileRowLocked };
