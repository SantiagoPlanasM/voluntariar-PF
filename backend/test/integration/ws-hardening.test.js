// test/integration/ws-hardening.test.js
//
// WebSocket del chat. REVISION B19 (§87) lo reforzó cuando aceptaba envíos (`type: 'send'`): errores internos que
// se reenviaban al cliente, JSON mal formado, `to` no string, sin maxPayload, sin límite de frecuencia. Desde §92 el
// cliente manda siempre por REST, y en §100 (decisión del usuario) el servidor dejó de aceptar envíos por el socket:
// queda SOLO para recibir. Lo que se prueba ahora:
//   - un `type: 'send'` (o cualquier otra cosa que mande el cliente) no se guarda ni se reenvía;
//   - maxPayload: un frame enorme igual cierra la conexión (1009) en vez de procesarse;
//   - un frame inválido cierra esa conexión y nada más, haya sesión o no;
//   - si la base falla al revisar la sesión, el código de cierre es otro que el de la sesión cerrada (el cliente vuelve a probar);
//   - REST valida los errores del usuario (los MessageInputError de §87 siguen ahí).
const { test, describe, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const net = require('node:net');
const WebSocket = require('ws');
const { setupTestServer } = require('./helpers');

describe('WebSocket del chat: solo recepción, tamaño acotado', () => {
  let server, baseUrl, db;
  let maria, juan;
  const sockets = []; // se terminan todos en after(): si una aserción falla antes del close, el server no se cuelga

  const call = (path, { token, method = 'GET', body } = {}) =>
    fetch(`${baseUrl}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
  const login = async (email) => {
    const r = await call('/api/auth/login', { method: 'POST', body: { email, password: 'Password1' } });
    assert.equal(r.status, 200, `login ${email}`);
    return { token: r.body.token, id: r.body.user.id };
  };

  // Abre un socket autenticado y junta lo que el servidor le manda (y cómo se cerró, si se cierra).
  const open = (token) => new Promise((resolve, reject) => {
    const ws = new WebSocket(`${baseUrl.replace('http', 'ws')}/ws?token=${token}`);
    const received = [];
    const state = { ws, received, closed: null };
    sockets.push(ws);
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'connected') resolve(state);
      else received.push(msg);
    });
    ws.on('close', (code) => { state.closed = code; });
    ws.on('error', (e) => { if (!state.closed) reject(e); });
  });
  const until = async (cond, ms = 3000) => {
    const t0 = Date.now();
    while (!cond()) {
      if (Date.now() - t0 > ms) throw new Error('timeout esperando al WebSocket');
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  const errors = (s) => s.received.filter((m) => m.type === 'error').map((m) => m.error);
  const countMessages = async (body) => Number((await db.get('SELECT COUNT(*) AS n FROM messages WHERE body=$1', [body])).n) || 0;

  before(async () => {
    server = await setupTestServer({ seed: true });
    baseUrl = server.baseUrl;
    db = require('../../src/db');
    maria = await login('maria@example.com');
    juan = await login('juan@example.com');
  });
  after(async () => {
    for (const ws of sockets) ws.terminate();
    if (server) await server.close();
  });

  test('un \'send\' por el socket NO se guarda ni se le reenvía al destinatario (el envío es por REST)', async () => {
    const rx = await open(juan.token);
    const tx = await open(maria.token);
    tx.ws.send(JSON.stringify({ type: 'send', to: juan.id, body: 'por el socket' }));
    tx.ws.send('{esto no es json');
    // Un mensaje por REST después: cuando llega, el del socket ya habría llegado si se procesara.
    const r = await call('/api/messages', { token: maria.token, method: 'POST', body: { to: juan.id, body: 'por REST' } });
    assert.equal(r.status, 201);
    await until(() => rx.received.some((m) => m.type === 'message' && m.message.body === 'por REST'));
    assert.deepEqual(rx.received.filter((m) => m.type === 'message').map((m) => m.message.body), ['por REST']);
    assert.equal(await countMessages('por el socket'), 0);
    assert.deepEqual(tx.received, [], 'al que manda tampoco se le contesta nada (ni errores)');
  });

  test('REST sigue respondiendo 400 a los mismos errores del usuario (y "Destinatario inválido" también)', async () => {
    const self = await call('/api/messages', { token: maria.token, method: 'POST', body: { to: maria.id, body: 'x' } });
    assert.deepEqual([self.status, self.body.error], [400, 'No podés enviarte mensajes a vos mismo']);
    const obj = await call('/api/messages', { token: maria.token, method: 'POST', body: { to: { id: juan.id }, body: 'x' } });
    assert.deepEqual([obj.status, obj.body.error], [400, 'Destinatario inválido']);
    const none = await call('/api/messages', { token: maria.token, method: 'POST', body: { to: 'no-existe', body: 'x' } });
    assert.deepEqual([none.status, none.body.error], [400, 'Destinatario no encontrado']);
  });

  test('un mensaje de más de 64 KB cierra la conexión (1009) en vez de procesarse', async () => {
    const s = await open(maria.token);
    s.ws.send(JSON.stringify({ type: 'send', to: juan.id, body: 'x'.repeat(200 * 1024) }));
    await until(() => s.closed !== null);
    assert.equal(s.closed, 1009);
  });

  // Por TCP (el cliente de `ws` no deja mandar frames inválidos) y en un solo envío con el saludo, para que el frame
  // llegue mientras se valida la sesión. Devuelve el código con el que el servidor cierra la conexión.
  const sendRaw = (token, frame) => new Promise((resolve, reject) => {
    const { hostname, port } = new URL(baseUrl);
    const hello = [`GET /ws?token=${token} HTTP/1.1`, 'Host: localhost', 'Connection: Upgrade', 'Upgrade: websocket',
      `Sec-WebSocket-Key: ${crypto.randomBytes(16).toString('base64')}`, 'Sec-WebSocket-Version: 13', '', ''].join('\r\n');
    let got = Buffer.alloc(0);
    const s = net.connect(Number(port), hostname, () => s.write(Buffer.concat([Buffer.from(hello), frame])));
    s.setTimeout(3000, () => s.destroy(new Error('el servidor no cerró la conexión')));
    s.on('error', reject);
    s.on('data', (d) => {
      got = Buffer.concat([got, d]);
      let i = got.indexOf('\r\n\r\n') + 4;
      if (i < 4) return;
      while (got.length >= i + 2 && got.length >= i + 2 + got[i + 1]) {   // los del servidor: cortos y sin máscara
        if (got[i] === 0x88) { resolve(got.readUInt16BE(i + 2)); s.destroy(); return; }
        i += 2 + got[i + 1];
      }
    });
  });

  test('un frame inválido cierra esa conexión y el servidor sigue andando, con sesión o sin ella', async () => {
    const invalid = Buffer.from([0xf1, 0x80, 0, 0, 0, 0]);   // bits reservados prendidos: `ws` lo rechaza
    assert.equal(await sendRaw('', invalid), 4001, 'sin sesión');
    assert.equal(await sendRaw(juan.token, invalid), 1002, 'con sesión');
    assert.equal((await call('/health')).status, 200);
  });

  // Con 4001 (token inválido o sesión cerrada) el cliente no vuelve a probar: por una falla de un momento, esa persona se
  // quedaría sin mensajes en vivo hasta recargar.
  test('si la base falla al revisar la sesión, cierra con 1011, y con la base de vuelta el mismo token entra', async () => {
    const logged = mock.method(console, 'error', () => {});
    const query = mock.method(db, 'get', async () => { throw new Error('la base no contesta'); });
    try {
      assert.equal(await sendRaw(juan.token, Buffer.alloc(0)), 1011, 'con un token que vale');
      assert.match(String(logged.mock.calls.at(-1)?.arguments[0]), /WebSocket/, 'queda en el log');
      assert.equal(await sendRaw('no-es-un-token', Buffer.alloc(0)), 4001, 'el inválido no depende de la base');
    } finally { query.mock.restore(); logged.mock.restore(); }
    assert.equal((await open(juan.token)).closed, null);
  });
});
