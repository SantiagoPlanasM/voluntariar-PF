// test/integration/messages-inbox-summary.test.js
//
// La bandeja (GET /api/messages/conversations) la resume Postgres: de cada conversación manda el último mensaje y cuántos
// hay sin leer, no la historia entera. Acá se compara con la misma cuenta hecha a mano sobre todos los mensajes, para las
// dos puntas de cada charla y con lo que puede confundirla: mensajes de la misma hora, charlas que empatan entre sí,
// "leído" en NULL y una cuenta borrada.
const { test, describe, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const { setupTestServer } = require('./helpers');

const MARIA = 'user-vol-1', JUAN = 'user-vol-2', LUCIA = 'user-vol-3', ONG = 'user-ngo-1', EMPRESA = 'user-comp-1';
const EMAILS = { [MARIA]: 'maria@example.com', [JUAN]: 'juan@example.com', [LUCIA]: 'lucia@example.com', [ONG]: 'admin@sustentando.org', [EMPRESA]: 'admin@techcorp.com' };
const at = (s) => new Date(Date.UTC(2026, 10, 2, 12, 0, s)).toISOString();

// [id, de, para, texto, leído, segundo]. Se insertan en este orden.
const MESSAGES = [
  ['m-01', MARIA, JUAN, 'hola juan', true, 1],
  ['m-06', JUAN, MARIA, 'sin leer', false, 5],
  ['m-07', JUAN, MARIA, 'sin dato de leído', null, 6],
  ['m-08', JUAN, MARIA, 'leído', true, 7],
  // La misma hora que el anterior en llegar: gana el id más alto, como en el chat abierto, y no el último que se guardó.
  ['m-99', JUAN, MARIA, 'la última', false, 9],
  ['m-05', MARIA, JUAN, 'de la misma hora', false, 9],
  // Otra conversación de María que termina a la misma hora.
  ['m-20', ONG, MARIA, 'te esperamos', true, 2],
  ['m-21', MARIA, ONG, 'voy', false, 9],
  // De quien no se habla con María, y una charla de un solo mensaje.
  ['m-30', ONG, JUAN, 'gracias por anotarte', false, 3],
  ['m-31', ONG, JUAN, '¿podés el sábado?', false, 4],
  ['m-40', EMPRESA, ONG, 'queremos patrocinar', false, 8],
];

describe('GET /api/messages/conversations: el resumen de la base', () => {
  let server, db, messages, users;
  const tokens = {};

  const call = async (path, token) => {
    const r = await fetch(`${server.baseUrl}${path}`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(r.status, 200, path);
    return r.json();
  };
  const inbox = async (who) => (await call('/api/messages/conversations', tokens[who])).conversations;

  /** La cuenta a mano: agrupar por la otra persona, quedarse con el último y contar los recibidos sin leer. */
  const byHand = (me) => {
    const chats = {};
    for (const m of messages) {
      if (m.sender_id === me) (chats[m.receiver_id] ??= []).push(m);
      else if (m.receiver_id === me) (chats[m.sender_id] ??= []).push(m);
    }
    return Object.entries(chats).map(([other, list]) => {
      const last = list.sort((a, b) => a.created_at - b.created_at || (a.id < b.id ? -1 : 1)).at(-1);
      const { id, name, avatar, role } = users.find((u) => u.id === other);
      return {
        user: { id, name, avatar, role, ...(role === 'ngo' ? { verified: false } : {}) },
        last_message: last.body,
        last_at: last.created_at.toISOString(),
        last_from_me: last.sender_id === me,
        unread: list.filter((m) => m.receiver_id === me && m.read !== true).length,
      };
    }).sort((a, b) => b.last_at.localeCompare(a.last_at) || a.user.id.localeCompare(b.user.id));
  };

  before(async () => {
    server = await setupTestServer({ seed: true });
    db = require('../../src/db');
    for (const [id, from, to, body, read, s] of MESSAGES) {
      await db.run('INSERT INTO messages (id, sender_id, receiver_id, body, read, created_at) VALUES ($1,$2,$3,$4,$5,$6)', [id, from, to, body, read, at(s)]);
    }
    // Una cuenta borrada: sus mensajes se van con ella y no puede quedar una conversación sin persona.
    await db.run(`INSERT INTO users (id, name, email, password, role) VALUES ('borrada', 'Cuenta Borrada', 'borrada@example.com', 'x', 'volunteer')`);
    await db.run(`INSERT INTO messages (sender_id, receiver_id, body) VALUES ('borrada', $1, 'me voy'), ($1, 'borrada', 'chau')`, [MARIA]);
    await db.run(`DELETE FROM users WHERE id = 'borrada'`);
    messages = await db.all('SELECT id, sender_id, receiver_id, body, read, created_at FROM messages');
    // Una organización sale con el nombre de su perfil (lib/accountName.js).
    users = await db.all(`SELECT u.id, COALESCE(n.nombre, c.nombre, u.name) AS name, u.avatar, u.role
      FROM users u LEFT JOIN ngos n ON n.user_id = u.id LEFT JOIN empresas c ON c.user_id = u.id`);
    for (const [id, email] of Object.entries(EMAILS)) {
      const r = await fetch(`${server.baseUrl}/api/auth/login`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'Password1' }),
      });
      tokens[id] = (await r.json()).token;
    }
  });
  after(async () => { mock.restoreAll(); if (server) await server.close(); });

  for (const [id, email] of Object.entries(EMAILS)) {
    test(`${email}: la misma bandeja que leyendo todos sus mensajes`, async () => {
      assert.deepEqual(await inbox(id), byHand(id));
    });
  }

  test('los datos prueban lo que dicen: empates, no leídos y una charla vacía de no leídos', () => {
    const [juan, ong] = byHand(MARIA).toSorted((a, b) => b.user.id.localeCompare(a.user.id));
    assert.deepEqual([juan.last_message, juan.last_from_me, juan.unread], ['la última', false, 3]);
    assert.deepEqual([ong.last_message, ong.last_from_me, ong.unread], ['voy', true, 0]);
    assert.equal(juan.last_at, ong.last_at);
    assert.deepEqual(byHand(LUCIA), []);
  });

  test('el último de la bandeja es el que queda al final del chat abierto', async () => {
    for (const me of Object.keys(EMAILS)) {
      for (const c of await inbox(me)) {
        const thread = await call(`/api/messages/thread/${c.user.id}`, tokens[me]);
        assert.equal(thread.messages.at(-1).body, c.last_message, `${me} con ${c.user.id}`);
      }
    }
  });

  test('una historia larga no viaja: la base manda una fila por conversación', async () => {
    await db.run(`INSERT INTO messages (sender_id, receiver_id, body, read, created_at)
                  SELECT $1, $2, 'viejo ' || n, true, $3::timestamptz - n * interval '1 minute' FROM generate_series(1, 400) n`, [JUAN, MARIA, at(0)]);
    const query = db.pool.query.bind(db.pool);
    let rows = 0;
    mock.method(db.pool, 'query', async (...args) => {
      const res = await query(...args);
      rows += res.rows.length;
      return res;
    });
    const list = await inbox(MARIA);
    mock.restoreAll();
    assert.equal(list.length, 2);
    assert.ok(rows > 0 && rows <= 5, `la sesión, dos conversaciones y dos personas; vinieron ${rows} filas`);
  });
});
