// src/db/index.js — el único acceso a la base (PostgreSQL), en desarrollo, en los tests y en producción.
// Importarlo no conecta: la conexión se abre con la primera consulta.
require('dotenv').config();
const { AsyncLocalStorage } = require('node:async_hooks');
const { Pool } = require('pg');

// ── db.transaction(async (tx) => { ... }) ──────────────────────────────────
// Ejecuta el callback dentro de una transacción: si termina bien se hace COMMIT
// y devuelve lo que retorne el callback; si lanza (o rechaza), ROLLBACK y se
// relanza el error. `tx` tiene la misma interfaz que `db` (query/run/get/all).
//
// REGLAS (las dos primeras se hacen cumplir con un error, no son solo una guía):
//  1. Dentro del callback usar SIEMPRE `tx.*`, nunca `db.*`: `db.*` usa OTRA
//     conexión del pool y quedaría fuera de la transacción. Llamar a `db.*` (o
//     anidar `db.transaction`) dentro del callback lanza error.
//  2. No usar `tx` después de que la transacción terminó (lanza error).
//  3. Nada de I/O externo (emails, fetch, Mercado Pago) adentro: mantiene la
//     transacción abierta y una conexión ocupada. Hacerlo DESPUÉS del COMMIT.
//  4. Una query que falla deja la transacción abortada: no envolver `tx.*` en
//     `.catch(() => {})` esperando seguir. Las cosas "best effort" (p. ej.
//     notificaciones) van fuera.
const txStore = new AsyncLocalStorage();

function assertNoActiveTx(method) {
  const ctx = txStore.getStore();
  if (ctx && ctx.active) {
    const err = new Error(
      `db.${method}() se llamó dentro de db.transaction(): usá el objeto "tx" que recibe el callback`
    );
    console.error(err.message); // por si el llamador lo traga con .catch(() => {})
    throw err;
  }
}

// Envuelve un método de `db` (fuera de transacción) con la guarda de arriba.
// Es async a propósito: el error llega como promesa rechazada, así que también
// se puede atrapar con `.catch()`, no solo con try/catch.
const outsideTx = (name, fn) => async (...args) => { assertNoActiveTx(name); return fn(...args); };

// Con DATABASE_URL (producción) la conexión va cifrada. Sin ella, los valores por defecto son los de la base de
// compose.yaml: en una PC alcanza con `docker compose up -d db`.
const pool = new Pool({
  // Cuánto se espera una conexión, nueva o libre. Sin límite, con la base colgada el pedido no vuelve nunca y la pantalla
  // queda cargando; así falla con un error que se puede mostrar. Es holgado para que Neon tenga tiempo de despertarse.
  connectionTimeoutMillis: 10_000,
  ...(process.env.DATABASE_URL
    ? { connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } }
    : {
        host:     process.env.DB_HOST     || 'localhost',
        port:     Number.parseInt(process.env.DB_PORT || '5432'),
        database: process.env.DB_NAME     || 'voluntariar',
        user:     process.env.DB_USER     || 'postgres',
        password: process.env.DB_PASSWORD,
      }),
});

// Postgres puede cortar una conexión (se reinicia, Neon se suspende). `pg` lo avisa con un evento 'error': sin nadie
// escuchándolo, Node termina el proceso. El pool ya la descarta y abre otra.
pool.on('error', (err) => console.error('Postgres cortó una conexión sin uso:', err.message));
pool.on('connect', (client) => client.on('error', () => { /* en uso: la consulta en curso ya falla con este error */ }));

// Las operaciones se definen una sola vez sobre un `exec(sql, params)` y se
// reusan para el pool (db.*) y para el cliente de una transacción (tx.*).
const bind = (exec) => ({
  query: (sql, params = []) => exec(sql, params),

  run: async (sql, params = []) => {
    const res = await exec(sql, params);
    return { lastID: res.rows[0]?.id ?? null, changes: res.rowCount };
  },

  // get(): SELECT que devuelve una sola fila
  // Agrega LIMIT 1 solo si la query no lo tiene ya
  get: async (sql, params = []) => {
    const lower = sql.toLowerCase();
    const hasLimit = lower.includes('limit');
    const finalSql = hasLimit ? sql : `SELECT * FROM (${sql}) __sub LIMIT 1`;
    const res = await exec(finalSql, params);
    return res.rows[0];
  },

  all: async (sql, params = []) => {
    const res = await exec(sql, params);
    return res.rows;
  },
});

const ops = bind((sql, params) => pool.query(sql, params));

module.exports = {
  query: outsideTx('query', ops.query),
  run:   outsideTx('run',   ops.run),
  get:   outsideTx('get',   ops.get),
  all:   outsideTx('all',   ops.all),

  // Toma UN cliente del pool y hace BEGIN/COMMIT/ROLLBACK sobre ese mismo cliente.
  transaction: async (fn) => {
    assertNoActiveTx('transaction'); // no hay transacciones anidadas
    const client = await pool.connect();
    const ctx = { active: true };
    let discardClient = false;
    try {
      await client.query('BEGIN');
      const tx = bind((sql, params) => {
        if (!ctx.active) throw new Error('tx usado después de que la transacción terminó');
        return client.query(sql, params);
      });
      const result = await txStore.run(ctx, () => fn(tx));
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try { await client.query('ROLLBACK'); }
      catch (rbErr) {
        discardClient = true; // conexión en mal estado: que el pool la descarte
        console.error('ROLLBACK falló:', rbErr.message);
      }
      throw err;
    } finally {
      ctx.active = false;
      client.release(discardClient);
    }
  },

  pool,
};
