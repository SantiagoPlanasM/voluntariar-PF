// test/integration/push-subscriptions.test.js — notificaciones push en el celular (PWA, §365).
//
// Criterio de aceptación (antes de escribir los casos):
//   - GET /api/push/key: la clave pública VAPID, o null si el servidor no tiene las claves (el frontend oculta la opción);
//   - POST /api/push/subscriptions: pide sesión; guarda el dispositivo. El `endpoint` es una URL a la que el SERVIDOR
//     le va a pegar: solo se aceptan los servicios de push de los navegadores (si no, sería un SSRF);
//   - el mismo dispositivo no se duplica, y si entra otra cuenta pasa a ser de esa; a lo sumo 10 por cuenta;
//   - DELETE: solo el dueño;
//   - notify() manda el push a los dispositivos del destinatario y a nadie más; un 404/410 borra el dispositivo, otro
//     error no, y nada de eso frena a quien llamó;
//   - cerrar las sesiones de la cuenta (§358) borra sus dispositivos: el de un intruso deja de recibir.
// Los tests nunca mandan nada: transport.send de lib/push.js está reemplazado.
const { test, describe, before, after, beforeEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { setupTestServer } = require('./helpers');

const b64 = (n) => crypto.randomBytes(n).toString('base64url');
const VAPID = { publicKey: b64(65), privateKey: b64(32) };
let seq = 0;
const device = (over = {}) => {
  seq += 1;
  return { endpoint: `https://fcm.googleapis.com/fcm/send/disp-${seq}`, keys: { p256dh: b64(65), auth: b64(16) }, ...over };
};

describe('Notificaciones push (§365)', () => {
  let server, baseUrl, db, notify;
  let ngo, maria, juan;
  let sent, fail;

  const call = (p, { token, method = 'GET', body } = {}) =>
    fetch(`${baseUrl}${p}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
  const login = async (email) => {
    const r = await call('/api/auth/login', { method: 'POST', body: { email, password: 'Password1' } });
    assert.equal(r.status, 200, `login ${email}`);
    return { token: r.body.token, id: r.body.user.id };
  };
  const subscribe = (who, body) => call('/api/push/subscriptions', { token: who.token, method: 'POST', body });
  const endpoints = async (who) =>
    (await db.all('SELECT endpoint FROM push_subscriptions WHERE user_id=$1', [who.id])).map((r) => r.endpoint).sort();
  const until = async (cond, ms = 3000) => {
    const t0 = Date.now();
    while (!(await cond())) {
      if (Date.now() - t0 > ms) throw new Error('timeout');
      await new Promise((r) => setTimeout(r, 15));
    }
  };
  const settle = () => new Promise((r) => setTimeout(r, 120));

  before(async () => {
    server = await setupTestServer({ seed: true });
    baseUrl = server.baseUrl;
    db = require('../../src/db');
    ({ notify } = require('../../src/lib/notify'));
    mock.method(require('../../src/lib/push').transport, 'send', async (sub, payload, options) => {
      sent.push({ sub, payload: JSON.parse(payload), options });
      if (fail[sub.endpoint]) throw Object.assign(new Error('rechazado'), { statusCode: fail[sub.endpoint] });
      return { statusCode: 201 };
    });
    ngo = await login('admin@sustentando.org');
    maria = await login('maria@example.com');
    juan = await login('juan@example.com');
  });
  after(async () => {
    mock.restoreAll();
    process.env.VAPID_PUBLIC_KEY = ''; process.env.VAPID_PRIVATE_KEY = '';
    if (server) await server.close();
  });
  beforeEach(async () => {
    sent = []; fail = {};
    process.env.VAPID_PUBLIC_KEY = VAPID.publicKey;
    process.env.VAPID_PRIVATE_KEY = VAPID.privateKey;
    await db.run('DELETE FROM push_subscriptions', []);
  });

  test('clave pública: la del servidor; null si falta cualquiera de las dos', async () => {
    assert.deepEqual(await call('/api/push/key'), { status: 200, body: { key: VAPID.publicKey } });
    process.env.VAPID_PRIVATE_KEY = '';
    assert.deepEqual((await call('/api/push/key')).body, { key: null });
    process.env.VAPID_PRIVATE_KEY = VAPID.privateKey; process.env.VAPID_PUBLIC_KEY = '';
    assert.deepEqual((await call('/api/push/key')).body, { key: null });
  });

  test('activar: sin sesión 401; sin claves en el servidor 503; con todo, 201 y queda guardado', async () => {
    assert.equal((await call('/api/push/subscriptions', { method: 'POST', body: device() })).status, 401);
    process.env.VAPID_PUBLIC_KEY = '';
    assert.equal((await subscribe(maria, device())).status, 503);
    assert.deepEqual(await endpoints(maria), []);
    process.env.VAPID_PUBLIC_KEY = VAPID.publicKey;
    const d = device();
    const r = await subscribe(maria, d);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.deepEqual(Object.keys(r.body), ['message'], 'no devuelve las claves');
    const row = await db.get('SELECT user_id, p256dh, auth FROM push_subscriptions WHERE endpoint=$1', [d.endpoint]);
    assert.deepEqual({ ...row }, { user_id: maria.id, p256dh: d.keys.p256dh, auth: d.keys.auth });
  });

  test('solo servicios de push de navegadores: cualquier otra URL es 400 y no se guarda (SSRF)', async () => {
    for (const ok of ['https://fcm.googleapis.com/fcm/send/a', 'https://updates.push.services.mozilla.com/wpush/v2/a',
      'https://web.push.apple.com/a', 'https://db5p.notify.windows.com/w/?token=a']) {
      assert.equal((await subscribe(juan, device({ endpoint: ok }))).status, 201, ok);
    }
    const before = await endpoints(juan);
    for (const bad of ['http://fcm.googleapis.com/a', 'https://localhost/a', 'https://169.254.169.254/latest',
      'https://evil.com/fcm.googleapis.com', 'https://fcm.googleapis.com.evil.com/a', 'https://evilfcm.googleapis.com/a',
      'https://evilpush.apple.com/a', 'https://fcm.googleapis.com:8443/a', 'https://u:p@fcm.googleapis.com/a', 'https://u@fcm.googleapis.com/a', 'file:///etc/passwd', 'x', '', null, 5, ['a'],
      `https://fcm.googleapis.com/${'a'.repeat(1100)}`]) {
      assert.equal((await subscribe(juan, device({ endpoint: bad }))).status, 400, String(bad).slice(0, 60));
    }
    assert.deepEqual(await endpoints(juan), before);
  });

  test('claves mal formadas: 400', async () => {
    const good = device().keys;
    for (const keys of [undefined, null, 'x', {}, { ...good, auth: undefined }, { ...good, p256dh: 'corta' },
      { ...good, auth: b64(15) }, { ...good, p256dh: b64(64) }, { ...good, p256dh: b64(66) }, { ...good, auth: b64(17) }, { p256dh: [good.p256dh], auth: good.auth }, { ...good, auth: `${good.auth.slice(0, -1)}!` }]) {
      assert.equal((await subscribe(juan, device({ keys }))).status, 400, JSON.stringify(keys));
    }
    assert.equal((await call('/api/push/subscriptions', { token: juan.token, method: 'POST' })).status, 400, 'sin cuerpo');
    assert.deepEqual(await endpoints(juan), []);
  });

  test('el mismo dispositivo no se duplica; si entra otra cuenta, pasa a ser de esa', async () => {
    const d = device();
    await subscribe(maria, d);
    const keys = { p256dh: b64(65), auth: b64(16) };
    assert.equal((await subscribe(maria, { ...d, keys })).status, 201);
    assert.deepEqual(await endpoints(maria), [d.endpoint]);
    assert.equal((await db.get('SELECT auth FROM push_subscriptions WHERE endpoint=$1', [d.endpoint])).auth, keys.auth, 'con las claves nuevas');
    await subscribe(juan, d);
    assert.deepEqual(await endpoints(maria), []);
    assert.deepEqual(await endpoints(juan), [d.endpoint]);
  });

  test('a lo sumo 10 dispositivos por cuenta: sale el más viejo y el nuevo siempre entra', async () => {
    const other = device();
    await subscribe(juan, other);
    const all = Array.from({ length: 10 }, () => device());
    for (const [i, d] of all.entries()) {
      await subscribe(maria, d);
      await db.run('UPDATE push_subscriptions SET created_at=$1 WHERE endpoint=$2', [`2026-01-${String(i + 10)} 10:00:00`, d.endpoint]);
    }
    assert.equal((await endpoints(maria)).length, 10);
    const extra = device();
    await subscribe(maria, extra);
    assert.deepEqual(await endpoints(maria), [...all.slice(1), extra].map((d) => d.endpoint).sort());
    assert.deepEqual(await endpoints(juan), [other.endpoint], 'los de otra cuenta no se tocan');
  });

  test('desactivar: solo el dueño; repetirlo no es un error', async () => {
    const d = device();
    await subscribe(maria, d);
    const del = (token, body = { endpoint: d.endpoint }) => call('/api/push/subscriptions', { token, method: 'DELETE', body });
    assert.equal((await del()).status, 401);
    await del(juan.token);
    assert.deepEqual(await endpoints(maria), [d.endpoint], 'el de otra persona no se borra');
    assert.equal((await del(maria.token, { endpoint: ['x'] })).status, 400);
    assert.equal((await del(maria.token)).status, 200);
    assert.deepEqual(await endpoints(maria), []);
    assert.equal((await del(maria.token)).status, 200);
  });

  test('notify: llega a todos los dispositivos del destinatario y a nadie más', async () => {
    const [a, b, c] = [device(), device(), device()];
    await subscribe(maria, a); await subscribe(maria, b); await subscribe(juan, c);
    await notify(maria.id, 'enrollment_approved', '¡Te aceptaron!', 'En "Huerta"', { project_id: 'p' });
    await until(() => sent.length === 2);
    assert.deepEqual(sent.map((s) => s.sub.endpoint).sort(), [a.endpoint, b.endpoint].sort());
    const one = sent.find((s) => s.sub.endpoint === a.endpoint);
    assert.deepEqual(one.sub.keys, a.keys);
    assert.deepEqual(one.payload, { title: '¡Te aceptaron!', body: 'En "Huerta"', url: '/notifications' });
    assert.equal(one.options.vapidDetails.publicKey, VAPID.publicKey);
    assert.equal(one.options.vapidDetails.privateKey, VAPID.privateKey);
    assert.match(one.options.vapidDetails.subject, /^https:\/\//);
    assert.ok(one.options.TTL > 0 && one.options.timeout > 0);
  });

  test('a la ONG la lleva a su pantalla de notificaciones; un texto largo se corta (el push admite 4 KB)', async () => {
    await subscribe(ngo, device());
    await notify(ngo.id, 'new_enrollment', 'T'.repeat(500), 'ñ'.repeat(5000), {});
    await until(() => sent.length === 1);
    assert.equal(sent[0].payload.url, '/ngo/notifications');
    assert.ok(Buffer.byteLength(JSON.stringify(sent[0].payload)) < 2000);
  });

  test('una notificación sin cuerpo se manda igual', async () => {
    await subscribe(maria, device());
    await notify(maria.id, 'x', 'Solo título', null, {});
    await until(() => sent.length === 1);
    assert.equal(sent[0].payload.body, '');
  });

  test('sin claves en el servidor no se manda nada', async () => {
    await subscribe(maria, device());
    process.env.VAPID_PRIVATE_KEY = '';
    await notify(maria.id, 'x', 'T', 'B', {});
    await settle();
    assert.equal(sent.length, 0);
  });

  test('404 y 410 borran ese dispositivo; un 500 no; los demás reciben y notify no falla', async () => {
    const [gone, missing, broken, ok] = [device(), device(), device(), device()];
    for (const d of [gone, missing, broken, ok]) await subscribe(maria, d);
    fail = { [gone.endpoint]: 410, [missing.endpoint]: 404, [broken.endpoint]: 500 };
    const errors = mock.method(console, 'error', () => {});
    await notify(maria.id, 'x', 'T', 'B', {});
    await until(async () => (await endpoints(maria)).length === 2);
    await settle();
    errors.mock.restore();
    assert.equal(sent.length, 4);
    assert.deepEqual(await endpoints(maria), [broken.endpoint, ok.endpoint].sort());
    // El endpoint identifica al dispositivo: no va a los logs.
    assert.ok(errors.mock.calls.length >= 1);
    assert.ok(!JSON.stringify(errors.mock.calls.map((c) => c.arguments.map(String))).includes('fcm.googleapis.com'));
  });

  test('si no se puede guardar la notificación, no hay push', async () => {
    await subscribe(maria, device());
    await assert.rejects(() => notify(maria.id, 'x', null, 'B', {}));
    await settle();
    assert.equal(sent.length, 0);
  });

  test('cambiar la contraseña cierra las sesiones y saca los dispositivos de esa cuenta, no los de otras', async () => {
    const email = `push-${Date.now()}@example.com`;
    const reg = await call('/api/auth/register', { method: 'POST', body: { name: 'Con Push', email, password: 'Password1', role: 'volunteer' } });
    assert.equal(reg.status, 201, JSON.stringify(reg.body));
    const who = { token: reg.body.token, id: reg.body.user.id };
    const other = device();
    await subscribe(who, device()); await subscribe(juan, other);
    const r = await call('/api/auth/me/password', { token: who.token, method: 'PUT', body: { current_password: 'Password1', new_password: 'Password2' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(await endpoints(who), []);
    assert.deepEqual(await endpoints(juan), [other.endpoint]);
    // Esta sesión sigue con el token nuevo y puede volver a anotar el dispositivo.
    assert.equal((await subscribe({ token: r.body.token }, device())).status, 201);
  });

  test('borrar la cuenta borra sus dispositivos', async () => {
    const id = crypto.randomUUID();
    await db.run(`INSERT INTO users (id, name, email, password, role) VALUES ($1,'Se va',$2,'x','volunteer')`, [id, `${id}@example.com`]);
    await db.run('INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth) VALUES ($1,$2,$3,$4,$5)', [crypto.randomUUID(), id, 'https://fcm.googleapis.com/z', 'a', 'b']);
    await db.run('DELETE FROM users WHERE id=$1', [id]);
    assert.deepEqual(await endpoints({ id }), []);
  });
});
