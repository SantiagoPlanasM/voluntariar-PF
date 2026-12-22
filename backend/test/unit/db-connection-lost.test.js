// test/unit/db-connection-lost.test.js — Postgres corta una conexión (se reinicia, Neon se suspende, se cae la red).
//
// `pg` lo avisa con un evento 'error' en la conexión: sin nadie escuchándolo, Node termina el proceso. Criterio: se
// pierde la consulta que estaba en curso y nada más; la siguiente usa una conexión nueva.
// Va contra un Postgres de mentira (un servidor TCP que contesta lo mínimo del protocolo) para poder cortar en el
// momento justo: no necesita Postgres y corre igual en los dos modos.
const { test, describe, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');

const message = (type, body = Buffer.alloc(0)) => {
  const head = Buffer.alloc(5);
  head.write(type, 0);
  head.writeInt32BE(body.length + 4, 1);
  return Buffer.concat([head, body]);
};
const READY = message('Z', Buffer.from('I'));
const DONE = message('C', Buffer.from('SELECT 0\0'));
const WELCOME = Buffer.concat([message('R', Buffer.alloc(4)), READY]);
// Respuesta a cada mensaje: Q es una consulta simple; P, B, D, E y S, los pasos de una con parámetros.
const REPLY = { Q: [DONE, READY], P: [message('1')], B: [message('2')], D: [message('n')], E: [DONE], S: [READY] };

describe('Postgres corta la conexión', () => {
  const sockets = new Set();
  let server, db, errors;

  const cut = () => { for (const s of sockets) s.destroy(); };
  const until = async (cond) => {
    for (let i = 0; !cond(); i++) {
      if (i > 150) throw new Error('timeout');
      await new Promise((r) => setTimeout(r, 20));
    }
  };

  before(async () => {
    server = net.createServer((s) => {
      let started = false;
      sockets.add(s);
      s.on('close', () => sockets.delete(s));
      s.on('error', () => {});
      s.on('data', (d) => {
        if (!started) { started = true; s.write(WELCOME); return; }
        for (let i = 0; i < d.length; i += 1 + d.readInt32BE(i + 1)) {
          for (const m of REPLY[String.fromCharCode(d[i])] ?? []) s.write(m);
        }
      });
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    // DATABASE_URL vacía, no borrada: dotenv volvería a cargar la de tu .env.
    Object.assign(process.env, {
      USE_POSTGRES: 'true', DATABASE_URL: '', DB_HOST: '127.0.0.1', DB_PORT: String(server.address().port),
      DB_NAME: 'x', DB_USER: 'x', DB_PASSWORD: 'x',
    });
    errors = [];
    mock.method(console, 'error', (...a) => errors.push(a.join(' ')));
    db = require('../../src/db');
  });
  after(async () => {
    await db.pool.end();
    mock.restoreAll();
    server.close();
  });

  test('una conexión sin uso: queda anotado y la consulta siguiente anda', async () => {
    await db.query('SELECT 1');
    assert.ok(db.pool.idleCount > 0);
    cut();
    await until(() => db.pool.totalCount === 0);
    assert.ok(errors.some((l) => l.includes('Connection terminated')), errors.join('\n'));
    await db.query('SELECT 1');
  });

  test('en medio de una transacción: falla esa transacción y la consulta siguiente anda', async () => {
    await assert.rejects(db.transaction(async (tx) => {
      await tx.query('SELECT 1');
      cut();
      await until(() => sockets.size === 0);
      await tx.query('SELECT 2');
    }));
    await db.query('SELECT 1');
  });
});
