// test/integration/sessions-revoke.test.js
//
// Cerrar las sesiones de una cuenta (§358): `users.sesiones_desde` (ms). Un token emitido antes no sirve más, ni en la
// API (requireAuth → 401; optionalAuth → como sin sesión) ni en el WebSocket (4001). Se cierran al:
//   - vincular Google a una cuenta que existía con contraseña (POST /auth/google): quien la registró antes que el dueño
//     del mail pierde la sesión, no solo la contraseña;
//   - cambiar la contraseña (PUT /auth/me/password): la respuesta trae un token nuevo para seguir;
//   - recuperarla (POST /auth/reset-password).
const { test, describe, before, after, beforeEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const WebSocket = require('ws');
const jwt = require('jsonwebtoken');
const { setupTestServer } = require('./helpers');

describe('Cerrar las sesiones de una cuenta', () => {
  let server, baseUrl, db, saved, seq = 0;
  const sockets = [];

  const call = (path, { token, method = 'GET', body } = {}) =>
    fetch(`${baseUrl}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
  const login = async (email, password = 'Password1') => {
    const r = await call('/api/auth/login', { method: 'POST', body: { email, password } });
    assert.equal(r.status, 200, `login ${email}`);
    return r.body.token;
  };
  const register = async () => {
    seq += 1;
    const email = `sesion${seq}@example.com`;
    const r = await call('/api/auth/register', { method: 'POST', body: { name: 'Sesión', email, password: 'Password1', role: 'volunteer' } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return { email, id: r.body.user.id, token: r.body.token };
  };
  const meStatus = async (token) => (await call('/api/auth/me', { token })).status;
  // Abre el socket y resuelve con 'connected' o con el código de cierre.
  const wsResult = (token) => new Promise((resolve) => {
    const ws = new WebSocket(`${baseUrl.replace('http', 'ws')}/ws?token=${token}`);
    sockets.push(ws);
    ws.on('message', (raw) => { if (JSON.parse(raw.toString()).type === 'connected') resolve('connected'); });
    ws.on('close', (code) => resolve(code));
    ws.on('error', () => {});
  });

  before(async () => {
    saved = process.env.GOOGLE_CLIENT_ID;
    process.env.GOOGLE_CLIENT_ID = 'test-client.apps.googleusercontent.com';
    server = await setupTestServer({ seed: true });
    baseUrl = server.baseUrl;
    db = require('../../src/db');
    mock.method(require('../../src/lib/googleAuth'), 'verifyCredential', async (credential) => {
      const [sub, email] = credential.split('|');
      return { sub, email, emailVerified: true, name: 'Dueño', givenName: 'Dueño', familyName: '' };
    });
    mock.method(require('../../src/lib/email'), 'sendEmail', async () => ({ sent: true }));
  });
  after(async () => {
    for (const ws of sockets) ws.terminate();
    mock.restoreAll();
    if (saved === undefined) delete process.env.GOOGLE_CLIENT_ID; else process.env.GOOGLE_CLIENT_ID = saved;
    if (server) await server.close();
  });
  beforeEach(() => { process.env.GOOGLE_CLIENT_ID = 'test-client.apps.googleusercontent.com'; });

  test('sin cerrar nada, las sesiones siguen valiendo (control)', async () => {
    const u = await register();
    assert.equal(await meStatus(u.token), 200);
    assert.equal(await meStatus(await login(u.email)), 200);
    assert.equal((await db.get('SELECT sesiones_desde FROM users WHERE id=$1', [u.id])).sesiones_desde, null);
  });

  test('vincular Google cierra las sesiones de antes (API y WebSocket); la de Google sirve', async () => {
    const intruso = await register();
    assert.equal(await wsResult(intruso.token), 'connected', 'control');
    const r = await call('/api/auth/google', { method: 'POST', body: { credential: `sub-${intruso.email}|${intruso.email}` } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(await call('/api/auth/me', { token: intruso.token }),
      { status: 401, body: { error: 'Tu sesión se cerró. Volvé a entrar.' } });
    assert.equal(await wsResult(intruso.token), 4001);
    assert.equal(await meStatus(r.body.token), 200);
    assert.equal(await wsResult(r.body.token), 'connected');
  });

  // Abre un socket y devuelve una promesa del código con que el servidor lo cierre.
  const openSocket = (token) => new Promise((resolve) => {
    const ws = new WebSocket(`${baseUrl.replace('http', 'ws')}/ws?token=${token}`);
    sockets.push(ws);
    const closed = new Promise((r) => ws.on('close', (code) => r(code)));
    ws.on('message', (raw) => { if (JSON.parse(raw.toString()).type === 'connected') resolve({ ws, closed }); });
    ws.on('error', () => {});
  });

  test('los sockets ya abiertos con un token viejo se cortan (4001); los nuevos siguen', { timeout: 5000 }, async () => {
    const intruso = await register();
    const viejo = await openSocket(intruso.token);
    const r = await call('/api/auth/google', { method: 'POST', body: { credential: `sub-${intruso.email}|${intruso.email}` } });
    assert.equal(await viejo.closed, 4001);
    const nuevo = await openSocket(r.body.token);
    const otra = await login(intruso.email).catch(() => null);
    assert.equal(otra, null, 'la contraseña ya no sirve');
    // Cambiar la contraseña corta los sockets de antes, no el que se abre con el token nuevo.
    await db.run('UPDATE users SET password=$1 WHERE id=$2', [await require('bcryptjs').hash('Password1', 10), intruso.id]);
    const conClave = await login(intruso.email);
    const s2 = await openSocket(conClave);
    const ch = await call('/api/auth/me/password', {
      method: 'PUT', token: conClave, body: { current_password: 'Password1', new_password: 'NuevaClave9' },
    });
    assert.equal(ch.status, 200);
    assert.equal(await s2.closed, 4001);
    assert.equal(await nuevo.closed, 4001, 'la de Google también era de antes del cambio');
    const s3 = await openSocket(ch.body.token);
    assert.equal(s3.ws.readyState, WebSocket.OPEN);
  });

  test('entrar con Google a una cuenta ya vinculada no cierra las otras sesiones', async () => {
    const u = await register();
    const cred = { credential: `sub-${u.email}|${u.email}` };
    const primera = (await call('/api/auth/google', { method: 'POST', body: cred })).body.token;
    await call('/api/auth/google', { method: 'POST', body: cred });
    assert.equal(await meStatus(primera), 200);
  });

  test('con un token cerrado, optionalAuth lo trata como sin sesión (no da 401)', async () => {
    const u = await register();
    assert.equal((await call('/api/follows/ngo/ngo-1', { method: 'POST', token: u.token })).status < 300, true);
    const status = (token) => call('/api/follows/ngo/ngo-1/status', { token });
    assert.deepEqual(await status(u.token), { status: 200, body: { following: true } }, 'control');
    await call('/api/auth/google', { method: 'POST', body: { credential: `sub-${u.email}|${u.email}` } });
    assert.deepEqual(await status(u.token), { status: 200, body: { following: false } });
  });

  test('cambiar la contraseña con sesión de Google: el token nuevo sigue siendo de Google', async () => {
    const u = await register();
    const google = (await call('/api/auth/google', { method: 'POST', body: { credential: `sub-${u.email}|${u.email}` } })).body.token;
    const hash = await require('bcryptjs').hash('Password1', 10);   // como si después hubiera creado una con "Olvidé mi contraseña"
    await db.run('UPDATE users SET password=$1 WHERE id=$2', [hash, u.id]);
    const r = await call('/api/auth/me/password', {
      method: 'PUT', token: google, body: { current_password: 'Password1', new_password: 'NuevaClave9' },
    });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(jwt.decode(r.body.token).via, 'google');
    const conClave = await call('/api/auth/me/password', {
      method: 'PUT', token: await login(u.email, 'NuevaClave9'), body: { current_password: 'NuevaClave9', new_password: 'OtraClave10' },
    });
    assert.equal(jwt.decode(conClave.body.token).via, undefined, 'con contraseña no se vuelve de Google');
  });

  test('cambiar la contraseña cierra las demás sesiones y devuelve un token nuevo', async () => {
    const u = await register();
    const otra = await login(u.email);
    const r = await call('/api/auth/me/password', {
      method: 'PUT', token: u.token, body: { current_password: 'Password1', new_password: 'NuevaClave9' },
    });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(typeof r.body.token, 'string');
    assert.equal(await meStatus(otra), 401);
    assert.equal(await meStatus(u.token), 401, 'el token con el que se cambió también: se sigue con el nuevo');
    assert.equal(await meStatus(r.body.token), 200);
    assert.equal(jwt.decode(r.body.token).id, u.id);
  });

  test('si el cambio de contraseña falla, no cierra nada', async () => {
    const u = await register();
    const r = await call('/api/auth/me/password', {
      method: 'PUT', token: u.token, body: { current_password: 'Mal12345', new_password: 'NuevaClave9' },
    });
    assert.equal(r.status, 400);
    assert.equal(r.body.token, undefined);
    assert.equal(await meStatus(u.token), 200);
  });

  test('recuperar la contraseña cierra las sesiones (y corta los sockets abiertos)', { timeout: 5000 }, async () => {
    const u = await register();
    const raw = crypto.randomBytes(32).toString('base64url');
    await db.run('INSERT INTO password_reset_tokens (token_hash, user_id, expires_at) VALUES ($1,$2,$3)',
      [crypto.createHash('sha256').update(raw).digest('hex'), u.id, new Date(Date.now() + 60 * 60 * 1000).toISOString()]);
    const abierto = await openSocket(u.token);
    const r = await call('/api/auth/reset-password', { method: 'POST', body: { token: raw, new_password: 'NuevaClave9' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(await abierto.closed, 4001);
    assert.equal(await meStatus(u.token), 401);
    assert.equal(await meStatus(await login(u.email, 'NuevaClave9')), 200);
  });

  test('un token sin la hora de emisión en ms (de antes de §358) vale por su iat', async () => {
    const u = await register();
    const { resolveJwtSecret } = require('../../src/lib/jwtSecret');
    const viejo = (iat) => jwt.sign({ id: u.id, email: u.email, role: 'volunteer', name: 'Sesión', iat }, resolveJwtSecret());
    const ahora = Math.floor(Date.now() / 1000);
    await db.run('UPDATE users SET sesiones_desde=$1 WHERE id=$2', [ahora * 1000, u.id]);
    assert.equal(await meStatus(viejo(ahora - 10)), 401);
    assert.equal(await meStatus(viejo(ahora + 1)), 200);
  });
});
