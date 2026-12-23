// test/integration/messages-retry.test.js
//
// Un mensaje del chat que se manda de nuevo porque se perdió la respuesta: el servidor ya lo había guardado, la persona lo
// ve volver al borrador y aprieta Enviar otra vez. `client_id` es el id que el cliente le pone a ese envío: con el mismo, la
// base no guarda otro y a quien lo recibe le llega una sola vez.
const { test, describe, before, after, beforeEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { setupTestServer } = require('./helpers');
const { whileRowLocked } = require('./crossed-requests');

describe('Chat: mandar de nuevo un mensaje que ya se había guardado', () => {
  let server, db, maria, juan;
  let pushed;   // lo que se empujó por el WebSocket: [a quién, id del mensaje]

  const login = async (email) => {
    const r = await fetch(`${server.baseUrl}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'Password1' }) });
    const { user, token } = await r.json();
    return { id: user.id, token };
  };
  const send = (from, body) => fetch(`${server.baseUrl}/api/messages`, { method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${from.token}` }, body: JSON.stringify(body) })
    .then(async (r) => ({ status: r.status, ...(await r.json()) }));
  const saved = () => db.all('SELECT id, sender_id, receiver_id, body, client_id FROM messages ORDER BY created_at, id');

  before(async () => {
    server = await setupTestServer({ seed: true });
    db = require('../../src/db');
    [maria, juan] = [await login('maria@example.com'), await login('juan@example.com')];
    mock.method(require('../../src/ws'), 'sendToUser', (to, { message }) => { pushed.push([to, message.id]); });
  });
  after(async () => { mock.restoreAll(); if (server) await server.close(); });
  beforeEach(async () => { pushed = []; await db.run('DELETE FROM messages'); });

  test('devuelve el que ya estaba con 200: no guarda otro ni lo empuja de nuevo', async () => {
    const message = { to: juan.id, body: 'Llego 10 y media', client_id: randomUUID() };
    const first = await send(maria, message);
    assert.equal(first.status, 201, JSON.stringify(first));
    const again = await send(maria, message);
    assert.deepEqual(again, { ...first, status: 200 });
    assert.equal((await saved()).length, 1);
    assert.deepEqual(pushed, [[juan.id, first.message.id]]);
  });

  test('si el primero todavía se está guardando, el segundo lo espera y devuelve ese', async () => {
    const [id, clientId] = [randomUUID(), randomUUID()];
    const r = await whileRowLocked(db,
      'INSERT INTO messages (id, sender_id, receiver_id, body, client_id) VALUES ($1,$2,$3,$4,$5)', [id, maria.id, juan.id, 'Hola', clientId],
      () => send(maria, { to: juan.id, body: 'Hola', client_id: clientId }));
    assert.deepEqual([r.status, r.message?.id], [200, id], JSON.stringify(r));
    assert.equal((await saved()).length, 1);
    assert.deepEqual(pushed, []);
  });

  test('muchos a la vez con el mismo id: se guarda uno y se empuja una vez', async () => {
    const message = { to: juan.id, body: 'Hola', client_id: randomUUID() };
    const all = await Promise.all(Array.from({ length: 8 }, () => send(maria, message)));
    assert.deepEqual(all.map((r) => r.status).sort((a, b) => a - b), [...Array(7).fill(200), 201]);
    const rows = await saved();
    assert.equal(rows.length, 1);
    assert.ok(all.every((r) => r.message.id === rows[0].id), 'todas las respuestas traen ese mensaje');
    assert.deepEqual(pushed, [[juan.id, rows[0].id]]);
  });

  test('el id vale por persona: dos que mandan lo mismo, a la misma persona y con el mismo id, ven cada una el suyo', async () => {
    const message = { to: 'user-vol-3', body: 'Hola', client_id: randomUUID() };
    const all = [await send(maria, message), await send(juan, message)];
    assert.deepEqual(all.map((r) => [r.status, r.message.sender_id]), [[201, maria.id], [201, juan.id]]);
    assert.deepEqual(pushed, all.map((r) => ['user-vol-3', r.message.id]));
    assert.equal((await saved()).length, 2);
  });

  // Devolver el de antes haría creer que el nuevo salió.
  test('el mismo id con otro texto o para otra persona: 400, y el de antes queda como estaba', async () => {
    const message = { to: juan.id, body: 'Hola', client_id: randomUUID() };
    await send(maria, message);
    const before = await saved();
    pushed = [];
    for (const other of [{ body: 'Chau' }, { to: 'user-vol-3' }]) {
      const r = await send(maria, { ...message, ...other });
      assert.deepEqual([r.status, r.error], [400, 'Ese client_id ya se usó en otro mensaje'], JSON.stringify(other));
    }
    assert.deepEqual(await saved(), before);
    assert.deepEqual(pushed, []);
  });

  test('sin id, como un cliente de antes, o con otro: el mismo texto dos veces son dos mensajes', async () => {
    for (const extra of [{}, {}, { client_id: null }, { client_id: randomUUID() }, { client_id: randomUUID() }]) {
      const r = await send(maria, { to: juan.id, body: 'ok', ...extra });
      assert.equal(r.status, 201, JSON.stringify(r));
    }
    assert.equal((await saved()).length, 5);
    assert.equal(pushed.length, 5);
  });

  test('un id que no es un UUID: 400, sin guardar nada', async () => {
    for (const client_id of ['', 'abc', 7, true, {}, [randomUUID()], `${randomUUID()}0`, 'x'.repeat(5000)]) {
      const r = await send(maria, { to: juan.id, body: 'Hola', client_id });
      assert.deepEqual([r.status, r.error], [400, 'client_id tiene que ser un UUID'], JSON.stringify(client_id).slice(0, 60));
    }
    assert.deepEqual(await saved(), []);
  });

  test('una base de antes: los mensajes que había quedan, y migrar de nuevo no cambia nada', async () => {
    const migrate = () => execFileSync('node', [path.join(__dirname, '../../scripts/migrate.js')], { env: { ...process.env }, stdio: 'pipe' });
    await db.query('ALTER TABLE messages DROP COLUMN client_id');   // se lleva el índice
    for (const id of ['viejo-1', 'viejo-2']) await db.run('INSERT INTO messages (id, sender_id, receiver_id, body) VALUES ($1,$2,$3,$4)', [id, maria.id, juan.id, 'ok']);
    migrate(); migrate();
    assert.deepEqual((await saved()).map((m) => [m.id, m.client_id]), [['viejo-1', null], ['viejo-2', null]]);
    const message = { to: juan.id, body: 'ok', client_id: randomUUID() };
    assert.deepEqual([(await send(maria, message)).status, (await send(maria, message)).status], [201, 200]);
  });
});
