// test/integration/row-lock.js — dos pedidos que se cruzan en la misma fila, siempre de la misma manera.
const { waitUntil } = require('./helpers');

/** Ejecuta `sql` desde otra conexión sin confirmar, manda el pedido (`send`), espera a que quede trabado en esa fila y
 *  recién ahí confirma. Devuelve la respuesta del pedido. Mandando los dos a la vez, el cruce dependería de los tiempos. */
async function whileRowLocked(db, sql, params, send) {
  const other = await db.pool.connect();
  try {
    await other.query('BEGIN');
    await other.query(sql, params);
    const { rows: [{ pid }] } = await other.query('SELECT pg_backend_pid() AS pid');
    const response = send();
    await waitUntil(async () => Number((await db.get(
      'SELECT COUNT(*) AS n FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))', [pid])).n) > 0);
    await other.query('COMMIT');
    return await response;
  } finally {
    await other.query('ROLLBACK').catch(() => {});   // si algo falló antes del COMMIT
    other.release();
  }
}

module.exports = { whileRowLocked };
