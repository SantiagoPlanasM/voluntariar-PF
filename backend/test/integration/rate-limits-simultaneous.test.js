// test/integration/rate-limits-simultaneous.test.js
//
// Los topes de intentos valen también cuando los pedidos llegan juntos: pasan los que entran en el tope y el resto recibe 429.
// Cada tope es de su proceso (lib/rateLimit), y `node --test` corre cada archivo en el suyo: acá todos arrancan en cero.
// Cloudinary y el mail son dobles: no se sube ni se manda nada.
const { test, describe, before, after, beforeEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const { setupTestServer } = require('./helpers');

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00]), Buffer.alloc(200, 1)]);
const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n');
const CUIT = '30-71234567-1';   // dígito verificador correcto

describe('Topes de intentos con pedidos simultáneos', () => {
  let server, db, maria, juan, ngo;
  let uploads = 0, mails = 0, beforeUpload = async () => {};

  const call = (path, { method = 'POST', token, json, form } = {}) => fetch(`${server.baseUrl}${path}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(json ? { 'Content-Type': 'application/json' } : {}) },
    body: form ?? (json ? JSON.stringify(json) : undefined),
  }).then(async (r) => ({ status: r.status, retryAfter: r.headers.get('retry-after'), body: await r.json().catch(() => ({})) }));
  const login = (email, password = 'Password1') => call('/api/auth/login', { json: { email, password } });
  const fileForm = (field, data, type) => { const f = new FormData(); f.append(field, new Blob([data], { type }), 'archivo'); return f; };

  /** Manda `n` pedidos juntos y devuelve cuántos hubo de cada estado; los 429 dicen cuánto esperar. */
  const together = async (n, send) => {
    const answers = await Promise.all(Array.from({ length: n }, (_, i) => send(i)));
    for (const r of answers) if (r.status === 429) assert.ok(Number(r.retryAfter) > 0, 'el 429 trae Retry-After');
    return answers.reduce((acc, r) => ({ ...acc, [r.status]: (acc[r.status] || 0) + 1 }), {});
  };

  before(async () => {
    server = await setupTestServer({ seed: true });
    db = require('../../src/db');
    const storage = require('../../src/lib/storage');
    mock.method(storage, 'isConfigured', () => true);
    mock.method(storage, 'uploadImage', async () => {
      uploads += 1;
      await beforeUpload();
      return { url: `https://res.cloudinary.com/demo/image/upload/v1/test/f-${uploads}.jpg`, publicId: `test/f-${uploads}`, width: 800, height: 800 };
    });
    mock.method(storage, 'uploadPdf', async () => { uploads += 1; await beforeUpload(); return { publicId: `test/p-${uploads}` }; });
    mock.method(storage, 'deleteImage', async () => true);
    mock.method(storage, 'deletePdf', async () => true);
    mock.method(require('../../src/lib/email'), 'sendEmail', async () => { mails += 1; return { ok: true }; });
    [maria, juan, ngo] = await Promise.all(['maria@example.com', 'juan@example.com', 'admin@sustentando.org'].map(async (email) => (await login(email)).body.token));
    assert.ok(maria && juan && ngo);
  });
  after(async () => { mock.restoreAll(); if (server) await server.close(); });
  beforeEach(() => { uploads = 0; mails = 0; beforeUpload = async () => {}; });

  /** Las subidas esperan a que los `n` pedidos hayan pasado por el tope: si no, el primero que guarda cambia la respuesta de los
   *  que faltan. Devuelve `send` envuelta: un 429 también llegó. */
  function uploadsWaitFor(n, send) {
    let open, arrived = 0;
    const gate = new Promise((resolve) => { open = resolve; });
    const arrive = () => { arrived += 1; if (arrived === n) open(); };
    beforeUpload = async () => { arrive(); await gate; };
    return async () => {
      const r = await send();
      if (r.status === 429) arrive();
      return r;
    };
  }

  test('ingreso: 10 claves equivocadas por cuenta, y las demás ni se comparan', async () => {
    const compare = mock.method(bcrypt, 'compare');
    try {
      assert.deepEqual(await together(16, (i) => login('lucia@example.com', `Mala${i}xxx`)), { 401: 10, 429: 6 });
      assert.equal(compare.mock.callCount(), 10);
    } finally { compare.mock.restore(); }
  });

  test('ingreso: los que salen bien no gastan el tope, aunque lleguen juntos', async () => {
    for (let i = 0; i < 7; i++) assert.deepEqual(await together(8, () => login('juan@example.com')), { 200: 8 });
    // 56 ingresos correctos: ni el tope de la cuenta (10) ni el de la dirección (50) los contaron.
    assert.equal((await login('juan@example.com', 'Equivocada1')).status, 401);
  });

  test('ingreso: si falla el servidor, el intento no se le cuenta a la persona', async () => {
    const quiet = mock.method(console, 'error', () => {});
    const compare = mock.method(bcrypt, 'compare', async () => { throw new Error('falla simulada'); });
    try {
      for (let i = 0; i < 12; i++) assert.equal((await login('admin@greencba.org')).status, 500);
    } finally { compare.mock.restore(); quiet.mock.restore(); }
    assert.equal((await login('admin@greencba.org')).status, 200);
  });

  test('cambiar la contraseña: 5 veces la actual equivocada', async () => {
    const answers = await together(9, (i) => call('/api/auth/me/password', { method: 'PUT', token: juan, json: { current_password: `Mala${i}xxx`, new_password: 'Nueva1234' } }));
    assert.deepEqual(answers, { 400: 5, 429: 4 });
  });

  test('cambiar la contraseña: con la actual correcta no se gasta un intento, aunque la nueva no sirva', async () => {
    const weak = () => call('/api/auth/me/password', { method: 'PUT', token: maria, json: { current_password: 'Password1', new_password: 'corta' } });
    for (let i = 0; i < 7; i++) assert.equal((await weak()).body.error, 'Mínimo 8 caracteres');
  });

  test('cambiar la contraseña: si falla el servidor, el intento no se le cuenta a la persona', async () => {
    const change = () => call('/api/auth/me/password', { method: 'PUT', token: ngo, json: { current_password: 'Password1', new_password: 'corta' } });
    const quiet = mock.method(console, 'error', () => {});
    const compare = mock.method(bcrypt, 'compare', async () => { throw new Error('falla simulada'); });
    try {
      for (let i = 0; i < 6; i++) assert.equal((await change()).status, 500);
    } finally { compare.mock.restore(); quiet.mock.restore(); }
    assert.equal((await change()).status, 400);
  });

  test('foto de perfil: 10 subidas por hora', async () => {
    const answers = await together(14, () => call('/api/auth/me/photo', { method: 'PUT', token: maria, form: fileForm('photo', JPEG, 'image/jpeg') }));
    assert.deepEqual(answers, { 200: 10, 429: 4 });
    assert.equal(uploads, 10);
  });

  test('foto del voluntariado: 20 subidas por hora', async () => {
    const answers = await together(25, () => call('/api/projects/proj-1/photo', { method: 'PUT', token: ngo, form: fileForm('photo', JPEG, 'image/jpeg') }));
    assert.deepEqual(answers, { 200: 20, 429: 5 });
    assert.equal(uploads, 20);
  });

  test('CV: 10 subidas por hora', async () => {
    const answers = await together(14, () => call('/api/voluntarios/me/cv', { method: 'PUT', token: maria, form: fileForm('cv', PDF, 'application/pdf') }));
    assert.equal(answers[429], 4);
    assert.equal(uploads, 10);
  });

  test('validación de la ONG: 10 envíos por hora', async () => {
    await db.run('DELETE FROM ngo_validaciones');
    const send = uploadsWaitFor(14, () => {
      const f = fileForm('statute', PDF, 'application/pdf');
      f.append('registration', new Blob([PDF], { type: 'application/pdf' }), 'constancia');
      f.append('cuit', CUIT);
      f.append('legal_type', 'civil_association');
      return call('/api/ngos/me/validacion', { token: ngo, form: f });
    });
    assert.deepEqual(await together(14, send), { 201: 1, 409: 9, 429: 4 });
    assert.equal(uploads, 20, 'dos archivos por envío');
  });

  test('Momentos: 10 por hora por cuenta, y lo que no se acepta no cuenta', async () => {
    const TOO_MANY = 'Publicaste demasiadas veces seguidas. Esperá un rato e intentá de nuevo.';
    const publish = (token, project, data = JPEG) => {
      const f = fileForm('photos', data, 'image/jpeg');
      f.append('project_id', project);
      return call('/api/posts', { token, form: f });
    };
    const saved = async () => Number((await db.get(`SELECT COUNT(*) AS n FROM posts WHERE user_id='user-vol-1'`)).n);
    for (let i = 0; i < 3; i++) assert.deepEqual([(await publish(maria, 'no-existe')).status, (await publish(maria, 'proj-1', PDF)).status], [404, 400]);
    assert.deepEqual(await together(14, uploadsWaitFor(14, () => publish(maria, 'proj-1'))), { 201: 10, 429: 4 });
    assert.deepEqual([uploads, await saved()], [10, 10], 'las otras cuatro no subieron ni guardaron nada');
    assert.equal((await publish(maria, 'proj-1')).body.error, TOO_MANY);
    // Reiniciar el servidor pone este tope en cero: siguen contando las guardadas.
    require('../../src/routes/posts').postLimiter.reset('user-vol-1');
    const r = await publish(maria, 'proj-1');
    assert.deepEqual([r.status, r.body.error, await saved()], [429, TOO_MANY, 10]);
    beforeUpload = async () => {};
    assert.equal((await publish(juan, 'proj-3')).status, 201, 'el tope es de cada cuenta');
  });

  // Cuentan también las que no encuentran a nadie; un mail mal escrito (400), no.
  for (const [title, path, email, extra] of [
    ['al equipo de una ONG', '/api/equipo/miembros', 'admin@techsocial.org', { role: 'coordinator' }],
    ['a los empleados de una empresa', '/api/empleados', 'admin@techcorp.com', {}],
  ]) {
    test(`invitar ${title}: 20 por hora por cuenta`, async () => {
      const token = (await login(email)).body.token;
      const invite = (mail) => call(path, { token, json: { email: mail, ...extra } });
      for (let i = 0; i < 3; i++) assert.equal((await invite('no-es-un-mail')).status, 400);
      assert.deepEqual(await together(24, (i) => invite(`nadie-${i}@example.com`)), { 404: 20, 429: 4 });
      const r = await invite('lucia@example.com');
      assert.deepEqual([r.status, r.body.error], [429, 'Mandaste muchas invitaciones seguidas. Esperá un rato e intentá de nuevo.']);
    });
  }

  test('comentarios: 30 cada 10 minutos por cuenta; los que no se aceptan no cuentan', async () => {
    const comment = (text, token = juan) => call('/api/projects/proj-1/comments', { token, json: { comment: text } });
    for (let i = 0; i < 3; i++) assert.equal((await comment('no')).status, 400);
    assert.deepEqual(await together(34, (i) => comment(`Comentario número ${i}`)), { 201: 30, 429: 4 });
    assert.equal((await comment('Uno más')).body.error, 'Comentaste muchas veces seguidas. Esperá un rato e intentá de nuevo.');
    assert.equal(Number((await db.get(`SELECT COUNT(*) AS n FROM comments WHERE comment LIKE 'Comentario número%'`)).n), 30);
    assert.equal((await comment('Desde otra cuenta', maria)).status, 201);
  });

  test('mensajes: 60 por minuto por cuenta', async () => {
    const to = (await db.get("SELECT id FROM users WHERE email='lucia@example.com'")).id;
    const send = (body, token = juan) => call('/api/messages', { token, json: { to, body } });
    assert.deepEqual(await together(65, (i) => send(`Mensaje número ${i}`)), { 201: 60, 429: 5 });
    assert.equal((await send('Uno más')).body.error, 'Mandaste muchos mensajes seguidos. Esperá un momento e intentá de nuevo.');
    assert.equal(Number((await db.get(`SELECT COUNT(*) AS n FROM messages WHERE body LIKE 'Mensaje número%'`)).n), 60);
    assert.equal((await send('Desde otra cuenta', maria)).status, 201);
  });

  test('mensajes de un acuerdo: 60 por minuto por cuenta; los que no se aceptan no cuentan', async () => {
    const company = (await login('admin@techcorp.com')).body.token;
    const { id } = await db.get(`SELECT id FROM empresas WHERE user_id='user-comp-1'`);
    await db.run(`INSERT INTO empresa_voluntariados (empresa_id, project_id, estado) VALUES ($1,'proj-5','propuesto')
      ON CONFLICT (empresa_id, project_id) DO UPDATE SET estado='propuesto'`, [id]);
    const send = (body, token = company) => call(`/api/patrocinios/${id}/proj-5/mensajes`, { token, json: { body } });
    for (let i = 0; i < 3; i++) assert.equal((await send(' ')).status, 400);
    assert.deepEqual(await together(65, (i) => send(`Del acuerdo ${i}`)), { 201: 60, 429: 5 });
    assert.equal((await send('Uno más')).body.error, 'Mandaste muchos mensajes seguidos. Esperá un momento e intentá de nuevo.');
    assert.equal(Number((await db.get(`SELECT COUNT(*) AS n FROM patrocinio_mensajes WHERE cuerpo LIKE 'Del acuerdo%'`)).n), 60);
    assert.equal((await send('De la otra parte', ngo)).status, 201);
  });

  // Cada guardado también le avisa a la otra parte.
  test('cambios de un acuerdo: gastan del mismo tope que los mensajes', async () => {
    const greencba = (await login('admin@greencba.org')).body.token;
    const { id } = await db.get(`SELECT id FROM empresas WHERE user_id='user-comp-1'`);
    const { id: project } = await db.get(`SELECT id FROM projects WHERE ngo_id='ngo-2' AND status='active' ORDER BY id LIMIT 1`);
    await db.run(`INSERT INTO empresa_voluntariados (empresa_id, project_id, estado) VALUES ($1,$2,'propuesto')`, [id, project]);
    const post = (what, json) => call(`/api/patrocinios/${id}/${project}/${what}`, { token: greencba, json });
    const save = (version, change) => post('cambios', { version, changes: [change] });

    assert.equal((await save(1, { action: 'add', type: 'other' })).status, 400, 'uno mal escrito no cuenta');
    const { agreement } = (await save(1, { action: 'add', type: 'other', detail: 'Agua' })).body;
    const edit = (version) => save(version, { action: 'edit', point_id: agreement.points[0].id, detail: `Agua ${version}` });
    for (let version = 2; version < 60; version++) assert.equal((await edit(version)).status, 200, `versión ${version}`);
    assert.equal((await post('mensajes', { body: 'Listo' })).status, 201);

    const r = await edit(60);
    assert.deepEqual([r.status, r.body.error], [429, 'Guardaste muchos cambios seguidos. Esperá un momento e intentá de nuevo.']);
    assert.ok(Number(r.retryAfter) > 0);
    const notices = await db.all(`SELECT 1 FROM notifications WHERE type='sponsorship_changed' AND data->>'project_id'=$1`, [project]);
    assert.equal(notices.length, 59, 'un aviso por guardado, y ninguno más');
  });

  test('pedir el link para borrar la cuenta: 3 por hora', async () => {
    const answers = await together(8, () => call('/api/auth/me/delete-request', { token: maria }));
    assert.deepEqual(answers, { 200: 3, 429: 5 });
    assert.equal(mails, 3);
  });
});
