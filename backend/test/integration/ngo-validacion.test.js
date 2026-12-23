// test/integration/ngo-validacion.test.js
//
// Validación de ONG (§317; DESIGN.md "Validación de ONGs"; decisiones del usuario del 10/11):
//   ONG dueña:  GET  /api/ngos/me/validacion                     → estado (none | pending | approved | rejected)
//               POST /api/ngos/me/validacion  (multipart)        → cuit, legal_type, statute (PDF), registration (PDF)
//               GET  /api/ngos/me/validacion/documento/:tipo     → link firmado (statute | registration)
//   Admin (ADMIN_EMAILS): GET /api/admin/validaciones, GET /:id/documento/:tipo, POST /:id/aprobar, POST /:id/rechazar
//   Efecto de "aprobada": solo la insignia (`verified` en la ONG, `ngo_verified` en sus voluntariados).
// Los PDF van PRIVADOS a Cloudinary (como el CV, regla 24): acá storage.* se reemplaza; nunca se sube nada.
const { test, describe, before, after, beforeEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const { setupTestServer, waitUntil } = require('./helpers');

const PDF = Buffer.from('%PDF-1.4\n% prueba\n');

describe('Validación de ONG', () => {
  let server, baseUrl, db, storage, email;
  let ngo, ngo2, admin, vol, company;
  let uploads, deleted, uploadImpl, mails, savedAdmins, savedGoogle, configured, cuitOk;

  const login = async (mail) => {
    const r = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: mail, password: 'Password1' }),
    });
    const b = await r.json();
    return { token: b.token, id: b.user.id };
  };
  const loginGoogle = async (mail, sub = `sub-${mail}`) => {
    const r = await fetch(`${baseUrl}/api/auth/google`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ credential: `${sub}|${mail}` }),
    });
    const b = await r.json();
    assert.ok(b.token, JSON.stringify(b));
    return { token: b.token, id: b.user.id };
  };
  const call = (who, path, { method = 'GET', body, form } = {}) => fetch(`${baseUrl}${path}`, {
    method,
    headers: { ...(who ? { Authorization: `Bearer ${who.token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: form ?? (body ? JSON.stringify(body) : undefined),
  }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
  const formOf = ({ cuit = cuitOk, legal_type = 'civil_association', statute = PDF, registration = PDF } = {}) => {
    const f = new FormData();
    if (cuit !== null) f.append('cuit', cuit);
    if (legal_type !== null) f.append('legal_type', legal_type);
    if (statute) f.append('statute', new Blob([statute], { type: 'application/pdf' }), 'estatuto.pdf');
    if (registration) f.append('registration', new Blob([registration], { type: 'application/pdf' }), 'constancia.pdf');
    return f;
  };
  const submit = (who = ngo, opts) => call(who, '/api/ngos/me/validacion', { method: 'POST', form: formOf(opts) });
  const ngoId = async (who = ngo) => (await db.get('SELECT id FROM ngos WHERE user_id=$1', [who.id])).id;
  const setCuit = (cuit) => db.run('UPDATE ngos SET cuit=$1 WHERE user_id=$2', [cuit, ngo.id]);
  const rowOf = async (who = ngo) => db.get('SELECT * FROM ngo_validaciones WHERE ngo_id=$1', [await ngoId(who)]);

  before(async () => {
    savedAdmins = process.env.ADMIN_EMAILS;
    server = await setupTestServer({ seed: true });
    baseUrl = server.baseUrl;
    db = require('../../src/db');
    storage = require('../../src/lib/storage');
    email = require('../../src/lib/email');
    // CUIT válido calculado acá (dígito verificador de AFIP), para no depender de uno escrito a mano.
    const base = '3071234567';
    const sum = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2].reduce((s, w, i) => s + w * Number(base[i]), 0);
    const dv = (11 - (sum % 11)) % 11;
    cuitOk = dv === 10 ? '20-12345678-6' : `${base.slice(0, 2)}-${base.slice(2)}-${dv}`;
    mock.method(storage, 'isConfigured', () => configured);
    mock.method(storage, 'uploadPdf', async (buf) => uploadImpl(buf));
    mock.method(storage, 'deletePdf', async (id) => { deleted.push(id); return true; });
    mock.method(storage, 'pdfDownloadUrl', (id) => ({ url: `https://firmado.example/${id}`, expiresAt: '2030-01-01T00:00:00.000Z' }));
    mock.method(email, 'sendEmail', async (m) => { mails.push(m); return { sent: true }; });
    // El admin tiene que haber entrado con Google (mail verificado): googleAuth simulado, como en auth-google.test.js.
    savedGoogle = process.env.GOOGLE_CLIENT_ID;
    process.env.GOOGLE_CLIENT_ID = 'test-client.apps.googleusercontent.com';
    mock.method(require('../../src/lib/googleAuth'), 'verifyCredential', async (credential) => {
      const [sub, mail] = credential.split('|');
      return { sub, email: mail, emailVerified: true, name: 'Admin', givenName: 'Admin', familyName: '' };
    });
    ngo = await login('admin@sustentando.org');
    ngo2 = await login('admin@greencba.org');
    vol = await login('maria@example.com');
    admin = await loginGoogle('juan@example.com');
    company = await login('admin@techcorp.com');
  });
  after(async () => {
    mock.restoreAll();
    if (savedAdmins === undefined) delete process.env.ADMIN_EMAILS; else process.env.ADMIN_EMAILS = savedAdmins;
    if (savedGoogle === undefined) delete process.env.GOOGLE_CLIENT_ID; else process.env.GOOGLE_CLIENT_ID = savedGoogle;
    if (server) await server.close();
  });
  let seq = 0;
  beforeEach(async () => {
    process.env.ADMIN_EMAILS = ' Juan@Example.com , otro@admin.org ';
    configured = true; uploads = []; deleted = []; mails = [];
    uploadImpl = async () => { seq += 1; uploads.push(seq); return { publicId: `pdf-${seq}` }; };
    await db.run('DELETE FROM ngo_validaciones');
    // El tope de envíos por ONG (10 por hora) se gastaría entre tests.
    const { submitLimiter } = require('../../src/routes/ngoValidacion');
    for (const who of [ngo, ngo2, vol, admin, company]) if (who) submitLimiter.reset(who.id);
    await db.run(`DELETE FROM notifications WHERE type LIKE 'ngo_validation%'`);
    await db.run(`UPDATE ngos SET nombre='Sustentando', cuit=NULL WHERE user_id=$1`, [ngo.id]);
  });

  describe('la ONG carga la validación', () => {
    test('sin pedido: status none', async () => {
      const r = await call(ngo, '/api/ngos/me/validacion');
      assert.equal(r.status, 200);
      assert.deepEqual(r.body, { validation: { status: 'none' }, profile_cuit: null });
    });

    test('el CUIT del perfil viene aparte, para proponerlo en el formulario', async () => {
      await setCuit(cuitOk);
      assert.equal((await call(ngo, '/api/ngos/me/validacion')).body.profile_cuit, cuitOk);
    });

    test('carga completa → 201 en revisión; sube los dos PDF privados y no expone sus ids', async () => {
      const r = await submit();
      assert.equal(r.status, 201, JSON.stringify(r.body));
      assert.equal(r.body.validation.status, 'pending');
      assert.equal(r.body.validation.cuit, cuitOk);
      assert.equal(r.body.validation.legal_type, 'civil_association');
      assert.equal(typeof r.body.validation.submitted_at, 'string');
      assert.equal(uploads.length, 2);
      assert.ok(!JSON.stringify(r.body).includes('pdf-'), 'los public_id no salen');
      // §351: cada tipo de archivo va a su subcarpeta de Cloudinary.
      assert.deepEqual(storage.uploadPdf.mock.calls.slice(-2).map((c) => c.arguments.slice(1)), [['validaciones'], ['validaciones']]);
      const row = await rowOf();
      assert.equal(row.estado, 'en_revision');
      assert.equal(row.personeria, 'asociacion_civil');
      assert.deepEqual([row.estatuto_id, row.constancia_id].sort(), ['pdf-' + uploads[0], 'pdf-' + uploads[1]].sort());
      const g = await call(ngo, '/api/ngos/me/validacion');
      assert.equal(g.body.validation.status, 'pending');
    });

    const bad = [
      [{ cuit: '30-71234567-0' }, 'El CUIT no es válido: son 11 números con el dígito verificador correcto'],
      [{ cuit: null }, 'El CUIT no es válido: son 11 números con el dígito verificador correcto'],
      [{ legal_type: 'sociedad_anonima' }, 'Elegí el tipo de personería'],
      [{ legal_type: null }, 'Elegí el tipo de personería'],
      [{ statute: null }, 'Falta el estatuto (PDF)'],
      [{ registration: null }, 'Falta la constancia de inscripción (PDF)'],
      [{ statute: Buffer.from('no soy un pdf') }, 'El estatuto no es un PDF válido'],
      [{ registration: Buffer.from('GIF89a') }, 'La constancia de inscripción no es un PDF válido'],
    ];
    for (const [opts, msg] of bad) {
      test(`400 sin subir nada: ${msg}`, async () => {
        const r = await submit(ngo, opts);
        assert.equal(r.status, 400);
        assert.equal(r.body.error, msg);
        assert.equal(uploads.length, 0);
        assert.equal(await rowOf(), undefined);
      });
    }

    test('con un CUIT que no es el del perfil: 400 que dice que tienen que ser el mismo, sin subir nada; con el mismo, 201', async () => {
      await setCuit('20-12345678-6');
      const r = await submit();
      assert.deepEqual([r.status, r.body.error],
        [400, 'El CUIT tiene que ser el mismo que el de tu perfil (20-12345678-6). Corregí el que esté mal.']);
      assert.deepEqual([uploads.length, await rowOf()], [0, undefined]);
      assert.equal((await submit(ngo, { cuit: '20123456786' })).status, 201);
    });

    test('el CUIT se acepta sin guiones y se guarda normalizado', async () => {
      const r = await submit(ngo, { cuit: cuitOk.replace(/-/g, '') });
      assert.equal(r.status, 201);
      assert.equal(r.body.validation.cuit, cuitOk);
    });

    test('ya en revisión o aprobada → 409 sin subir nada', async () => {
      assert.equal((await submit()).status, 201);
      uploads = [];
      const r = await submit();
      assert.equal(r.status, 409);
      assert.equal(r.body.error, 'La validación ya está en revisión');
      await db.run(`UPDATE ngo_validaciones SET estado='aprobada'`);
      const r2 = await submit();
      assert.equal(r2.status, 409);
      assert.equal(r2.body.error, 'Tu ONG ya está validada');
      assert.equal(uploads.length, 0);
    });

    test('si falla la segunda subida → 502 y se borra la primera (no quedan huérfanos)', async () => {
      let n = 0;
      uploadImpl = async () => { n += 1; if (n === 2) throw new Error('Cloudinary caído'); return { publicId: 'pdf-primero' }; };
      const r = await submit();
      assert.equal(r.status, 502);
      assert.equal(r.body.error, 'No pudimos subir los documentos. Probá de nuevo en un momento.');
      assert.deepEqual(deleted, ['pdf-primero']);
      assert.equal(await rowOf(), undefined);
    });

    test('sin Cloudinary → 503 sin leer nada', async () => {
      configured = false;
      const r = await submit();
      assert.equal(r.status, 503);
      assert.equal(uploads.length, 0);
    });

    test('un PDF de más de 5 MB → 413', async () => {
      const big = Buffer.concat([PDF, Buffer.alloc(5 * 1024 * 1024)]);
      const r = await submit(ngo, { statute: big });
      assert.equal(r.status, 413);
      assert.equal(uploads.length, 0);
    });

    test('voluntario o sin sesión → 403/401', async () => {
      assert.equal((await submit(vol)).status, 403);
      assert.equal((await call(vol, '/api/ngos/me/validacion')).status, 403);
      assert.equal((await call(null, '/api/ngos/me/validacion')).status, 401);
      assert.equal((await submit(company)).status, 403);
      assert.equal(uploads.length, 0);
    });

    test('la ONG ve sus documentos con un link firmado; tipo desconocido o sin pedido → 404', async () => {
      assert.equal((await call(ngo, '/api/ngos/me/validacion/documento/statute')).status, 404);
      await submit();
      const row = await rowOf();
      const a = await call(ngo, '/api/ngos/me/validacion/documento/statute');
      assert.equal(a.status, 200);
      assert.equal(a.body.url, `https://firmado.example/${row.estatuto_id}`);
      const b = await call(ngo, '/api/ngos/me/validacion/documento/registration');
      assert.equal(b.body.url, `https://firmado.example/${row.constancia_id}`);
      assert.equal((await call(ngo, '/api/ngos/me/validacion/documento/otro')).status, 404);
    });
  });

  describe('los administradores se enteran de que hay algo para revisar', () => {
    const notices = (who) => db.all(
      "SELECT title, body, data FROM notifications WHERE user_id=$1 AND type='ngo_validation_requested' ORDER BY created_at", [who.id]);
    const total = async () => Number((await db.get("SELECT COUNT(*) AS n FROM notifications WHERE type='ngo_validation_requested'")).n);

    test('al enviar y al volver a enviar: un aviso en la app a cada cuenta de ADMIN_EMAILS, y ningún mail', async () => {
      process.env.ADMIN_EMAILS += ',lucia@example.com';
      const other = await loginGoogle('lucia@example.com');
      assert.equal((await submit()).status, 201);
      const first = { title: 'ONG para validar', body: 'Sustentando mandó la documentación.', data: { ngo_id: 'ngo-1' } };
      for (const who of [admin, other]) assert.deepEqual(await notices(who), [first]);
      await db.run("UPDATE ngo_validaciones SET estado='rechazada', motivo='Falta la firma', revisado_at='2026-12-01T10:00:00.000Z'");
      assert.equal((await submit()).status, 201);
      for (const who of [admin, other]) {
        assert.deepEqual(await notices(who), [first, { ...first, body: 'Sustentando volvió a mandar la documentación.' }]);
      }
      assert.deepEqual([await total(), mails], [4, []]);
    });

    test('a nadie más: ni a la ONG, ni a quien registró un mail de la lista sin haber entrado con Google', async () => {
      const reg = await call(null, '/api/auth/register', {
        method: 'POST', body: { name: 'Sin Google', email: 'singoogle@admin.org', password: 'Password1', role: 'volunteer' },
      });
      assert.equal(reg.status, 201, JSON.stringify(reg.body));
      process.env.ADMIN_EMAILS = 'juan@example.com,singoogle@admin.org';
      assert.equal((await submit()).status, 201);
      assert.deepEqual([(await notices(admin)).length, await total()], [1, 1]);
    });

    test('un envío que no se guarda no avisa', async () => {
      assert.equal((await submit(ngo, { statute: null })).status, 400);
      await submit();
      assert.equal((await submit()).status, 409);
      assert.equal(await total(), 1);
    });

    test('sin administradores, o si el aviso falla, el pedido queda guardado igual', async () => {
      process.env.ADMIN_EMAILS = '';
      assert.equal((await submit(ngo2)).status, 201);
      process.env.ADMIN_EMAILS = 'juan@example.com';
      const run = db.run;
      const failing = mock.method(db, 'run', async (sql, params) => {
        if (sql.includes('INSERT INTO notifications')) throw new Error('la base no guardó el aviso');
        return run.call(db, sql, params);
      });
      try { assert.equal((await submit()).status, 201); } finally { failing.mock.restore(); }
      assert.deepEqual([(await rowOf()).estado, await total(), deleted], ['en_revision', 0, []]);
    });
  });

  describe('el admin revisa', () => {
    const list = (who = admin) => call(who, '/api/admin/validaciones');
    /** Aprueba o rechaza lo que muestra la pantalla: `seen`, una validación de la lista (por defecto, la de ahora). */
    const decide = async (id, action, body = {}, seen = undefined) => {
      const { submitted_at = '2026-12-01T10:00:00.000Z', ngo_name = 'Sustentando' } =
        seen ?? (await list()).body.validations.find((v) => v.id === id) ?? {};
      return call(admin, `/api/admin/validaciones/${id}/${action}`, { method: 'POST', body: { submitted_at, ngo_name, ...body } });
    };

    test('solo los mails de ADMIN_EMAILS (sin importar mayúsculas ni espacios); el resto 403, sin sesión 401', async () => {
      await submit();
      const id = (await rowOf()).id;
      for (const who of [ngo, vol]) {
        assert.deepEqual(await list(who), { status: 403, body: { error: 'Solo para administradores' } });
        assert.equal((await call(who, `/api/admin/validaciones/${id}/aprobar`, { method: 'POST' })).status, 403);
        assert.equal((await call(who, `/api/admin/validaciones/${id}/documento/statute`)).status, 403);
      }
      assert.equal((await list(null)).status, 401);
      assert.equal((await list()).status, 200);
      process.env.ADMIN_EMAILS = '';
      assert.equal((await list()).status, 403, 'sin ADMIN_EMAILS no hay admins');
      assert.equal((await rowOf()).estado, 'en_revision');
    });

    test('/auth/me dice si el usuario es admin', async () => {
      assert.equal((await call(admin, '/api/auth/me')).body.is_admin, true);
      assert.equal((await call(vol, '/api/auth/me')).body.is_admin, false);
    });

    test('el mail de ADMIN_EMAILS con sesión de contraseña no es admin: hay que entrar con Google', async () => {
      // Una cuenta con contraseña que nunca entró con Google (juan ya la vinculó en el before: su clave no sirve, §358).
      const reg = await call(null, '/api/auth/register', {
        method: 'POST', body: { name: 'Con clave', email: 'clave@admin.org', password: 'Password1', role: 'volunteer' },
      });
      assert.equal(reg.status, 201, JSON.stringify(reg.body));
      process.env.ADMIN_EMAILS += ',clave@admin.org';
      const conClave = await login('clave@admin.org');
      assert.equal((await call(conClave, '/api/auth/me')).body.is_admin, false);
      const r = await list(conClave);
      assert.equal(r.status, 403);
      assert.equal(r.body.error, 'Para administrar, entrá con Google');
      await submit();
      const id = (await rowOf()).id;
      assert.equal((await call(conClave, `/api/admin/validaciones/${id}/aprobar`, { method: 'POST' })).status, 403);
      assert.equal((await rowOf()).estado, 'en_revision');
    });

    test('quien registra primero un mail de ADMIN_EMAILS con contraseña no es admin, ni después de que el dueño vincule Google', async () => {
      const reg = await call(null, '/api/auth/register', {
        method: 'POST', body: { name: 'Intruso', email: 'otro@admin.org', password: 'Password1', role: 'volunteer' },
      });
      assert.equal(reg.status, 201, JSON.stringify(reg.body));
      const intruso = { token: reg.body.token, id: reg.body.user.id };
      assert.equal((await list(intruso)).status, 403);
      assert.equal((await call(intruso, '/api/auth/me')).body.is_admin, false);
      // El dueño real del mail entra con Google: se vincula a la misma cuenta (comportamiento de §314).
      const dueno = await loginGoogle('otro@admin.org');
      assert.equal(dueno.id, intruso.id);
      assert.equal((await list(dueno)).status, 200);
      // El intruso: su sesión se cerró al vincular (401) y su contraseña ya no sirve (§358).
      assert.equal((await list(intruso)).status, 401);
      const relogin = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'otro@admin.org', password: 'Password1' }),
      });
      assert.equal(relogin.status, 401);
    });

    test('lista las pendientes con la ONG, el CUIT y la personería, sin los ids de los archivos', async () => {
      await submit();
      await submit(ngo2, { legal_type: 'foundation' });
      const r = await list();
      assert.equal(r.status, 200);
      assert.equal(r.body.validations.length, 2);
      const mine = r.body.validations.find((v) => v.ngo_id === 'ngo-1');
      assert.ok(mine, JSON.stringify(r.body));
      assert.deepEqual(Object.keys(mine).sort(), ['cuit', 'id', 'legal_type', 'ngo_id', 'ngo_name', 'profile_cuit', 'reason', 'reviewed_at', 'same_cuit', 'status', 'submitted_at']);
      assert.ok(!JSON.stringify(r.body).includes('pdf-'));
      await db.run(`UPDATE ngo_validaciones SET estado='aprobada' WHERE ngo_id=$1`, [await ngoId(ngo2)]);
      assert.equal((await list()).body.validations.length, 1, 'por defecto, solo las pendientes');
      assert.equal((await call(admin, '/api/admin/validaciones?status=all')).body.validations.length, 2);
    });

    test('dice qué otras ONG validadas tienen el mismo CUIT; se puede aprobar igual', async () => {
      const greenCba = { id: 'ngo-2', name: (await db.get("SELECT nombre FROM ngos WHERE id='ngo-2'")).nombre };
      const sameCuit = async () => Object.fromEntries(
        (await call(admin, '/api/admin/validaciones?status=all')).body.validations.map((v) => [v.ngo_id, v.same_cuit]));
      const second = (estado, cuit = cuitOk) => db.run("UPDATE ngo_validaciones SET estado=$1, cuit=$2 WHERE ngo_id='ngo-2'", [estado, cuit]);

      await submit();
      await submit(ngo2);
      assert.deepEqual(await sameCuit(), { 'ngo-1': [], 'ngo-2': [] }, 'las dos en revisión: ninguna está validada');
      await second('rechazada');
      assert.deepEqual(await sameCuit(), { 'ngo-1': [], 'ngo-2': [] }, 'la otra, rechazada');
      await second('aprobada', '20-12345678-6');
      assert.deepEqual(await sameCuit(), { 'ngo-1': [], 'ngo-2': [] }, 'la otra, validada con otro CUIT');
      await second('aprobada');
      assert.deepEqual(await sameCuit(), { 'ngo-1': [greenCba], 'ngo-2': [] }, 'ni ella misma ni la que está en revisión cuentan');

      const r = await decide((await rowOf()).id, 'aprobar');
      assert.deepEqual([r.status, r.body.validation?.status, r.body.validation?.same_cuit], [200, 'approved', [greenCba]]);
      assert.deepEqual(await sameCuit(), { 'ngo-1': [greenCba], 'ngo-2': [{ id: 'ngo-1', name: 'Sustentando' }] });

      // Es un dato para el administrador: a la ONG no se le cuenta qué otra tiene su CUIT.
      const mine = (await call(ngo, '/api/ngos/me/validacion')).body;
      assert.equal(mine.validation.status, 'approved');
      assert.ok(!('same_cuit' in mine.validation) && !JSON.stringify(mine).includes(greenCba.name), JSON.stringify(mine));
    });

    test('el admin abre los PDF con un link firmado', async () => {
      await submit();
      const row = await rowOf();
      const r = await call(admin, `/api/admin/validaciones/${row.id}/documento/registration`);
      assert.equal(r.status, 200);
      assert.equal(r.body.url, `https://firmado.example/${row.constancia_id}`);
      assert.equal((await call(admin, '/api/admin/validaciones/no-existe/documento/statute')).status, 404);
    });

    test('aprobar → validada, insignia en la ONG y en sus voluntariados, notificación y mail', async () => {
      await submit();
      const id = (await rowOf()).id;
      const before = await call(null, `/api/ngos/${await ngoId()}`);
      assert.equal(before.body.ngo.verified, false);
      const r = await decide(id, 'aprobar');
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.equal(r.body.validation.status, 'approved');
      const row = await rowOf();
      assert.equal(row.estado, 'aprobada');
      assert.equal(row.revisado_por, admin.id);
      assert.equal((await call(ngo, '/api/ngos/me/validacion')).body.validation.status, 'approved');
      assert.equal((await call(null, `/api/ngos/${await ngoId()}`)).body.ngo.verified, true);
      const p = await call(null, '/api/projects/proj-1');
      assert.equal(p.body.project.ngo_verified, true);
      const n = await db.get(`SELECT title FROM notifications WHERE user_id=$1 AND type='ngo_validation_approved'`, [ngo.id]);
      assert.ok(n, 'avisó por notificación');
      assert.equal(mails.length, 1);
      assert.equal(mails[0].to, 'admin@sustentando.org');
      assert.match(mails[0].subject, /validada/i);
    });

    test('rechazar exige un motivo de 10 a 500 caracteres; la ONG lo ve y puede volver a enviar', async () => {
      await submit();
      const row = await rowOf();
      for (const reason of [undefined, '', 'corto', 'x'.repeat(501), 42]) {
        const r = await decide(row.id, 'rechazar', { reason });
        assert.equal(r.status, 400, String(reason));
        assert.equal(r.body.error, 'Escribí el motivo del rechazo (de 10 a 500 caracteres)');
      }
      const r = await decide(row.id, 'rechazar', { reason: '  El estatuto no está firmado  ' });
      assert.equal(r.status, 200);
      assert.equal(r.body.validation.status, 'rejected');
      const mine = (await call(ngo, '/api/ngos/me/validacion')).body.validation;
      assert.equal(mine.status, 'rejected');
      assert.equal(mine.reason, 'El estatuto no está firmado');
      assert.equal(mails.length, 1);
      assert.match(mails[0].html, /El estatuto no está firmado/);
      // Vuelve a enviar: queda en revisión, sin el motivo, y los PDF viejos se borran (después del COMMIT).
      deleted = [];
      const again = await submit();
      assert.equal(again.status, 201);
      assert.equal(again.body.validation.status, 'pending');
      assert.equal(again.body.validation.reason, null);
      assert.deepEqual(deleted.sort(), [row.estatuto_id, row.constancia_id].sort());
      assert.equal((await rowOf()).id, row.id, 'misma fila: una validación por ONG');
    });

    // Lo que hace perder la insignia está en ngo-badge-changes.test.js.
    test('si pierde la insignia por cambiar el nombre, vuelve a enviar como después de un rechazo y la pueden validar de nuevo', async () => {
      await submit();
      const row = await rowOf();
      assert.equal((await decide(row.id, 'aprobar')).status, 200);
      const change = await call(ngo, '/api/ngos/me', { method: 'PUT', body: { name: 'Fundación Luna', accept_badge_loss: true } });
      assert.equal(change.status, 200, JSON.stringify(change.body));
      assert.equal((await call(ngo, '/api/ngos/me/validacion')).body.validation.status, 'outdated');
      assert.deepEqual((await list()).body.validations, [], 'no hay nada para revisar hasta que la mande de nuevo');
      const [shown] = (await call(admin, '/api/admin/validaciones?status=all')).body.validations;
      assert.deepEqual([shown.status, shown.reason], ['outdated', 'Cambiaste el nombre: antes era «Sustentando».']);

      const again = await submit();
      assert.equal(again.status, 201, JSON.stringify(again.body));
      assert.deepEqual([again.body.validation.status, again.body.validation.reason], ['pending', null]);
      assert.deepEqual(deleted.sort(), [row.estatuto_id, row.constancia_id].sort(), 'los PDF de antes se borran');
      assert.equal((await rowOf()).id, row.id, 'misma fila: una validación por ONG');
      assert.equal((await decide(row.id, 'aprobar')).status, 200);
      const { name, verified } = (await call(null, `/api/ngos/${row.ngo_id}`)).body.ngo;
      assert.deepEqual([name, verified], ['Fundación Luna', true]);
    });

    test('decidir una que ya no está en revisión → 409; inexistente → 404', async () => {
      await submit();
      const id = (await rowOf()).id;
      const approved = await decide(id, 'aprobar');
      assert.equal(approved.status, 200);
      for (const seen of [undefined, approved.body.validation]) {   // con la hora de antes, y con la de la decisión
        const again = await decide(id, 'rechazar', { reason: 'Me arrepentí de aprobar' }, seen);
        assert.deepEqual([again.status, again.body.error], [409, 'Esa validación ya no está en revisión']);
      }
      assert.equal((await rowOf()).estado, 'aprobada');
      assert.equal((await decide('no-existe', 'aprobar')).status, 404);
    });

    const RESENT = 'La ONG volvió a enviar los documentos. Revisá los nuevos antes de decidir.';
    const RELOAD = 'Recargá la página para ver lo último que envió la ONG y volvé a decidir';

    test('la decisión es sobre el envío que mostraba la pantalla: si la ONG volvió a enviar, 409 y sigue en revisión', async () => {
      await submit();
      const [seen] = (await list()).body.validations;
      // Otro admin la rechaza y la ONG manda documentos nuevos, con la pantalla del primero todavía abierta.
      assert.equal((await decide(seen.id, 'rechazar', { reason: 'Falta la firma del estatuto' })).status, 200);
      assert.equal((await submit(ngo, { legal_type: 'foundation' })).status, 201);
      mails = [];
      for (const [action, body] of [['aprobar', {}], ['rechazar', { reason: 'Falta la firma del estatuto' }]]) {
        const r = await decide(seen.id, action, body, seen);
        assert.deepEqual([r.status, r.body.error], [409, RESENT], action);
      }
      assert.equal((await rowOf()).estado, 'en_revision');
      assert.equal(mails.length, 0);
      const r = await decide(seen.id, 'aprobar');
      assert.deepEqual([r.status, r.body.validation?.legal_type], [200, 'foundation'], 'con la lista al día, se decide');
    });

    test('también si la ONG vuelve a enviar en el mismo momento en que el admin decide', async () => {
      await submit();
      const [seen] = (await list()).body.validations;
      const other = await db.pool.connect();
      try {
        await other.query('BEGIN');
        await other.query('UPDATE ngo_validaciones SET updated_at = updated_at + INTERVAL \'1 minute\' WHERE id=$1', [seen.id]);
        const answer = decide(seen.id, 'aprobar', {}, seen);
        await waitUntil(async () => (await db.all('SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))', [other.processID])).length > 0);
        await other.query('COMMIT');
        const r = await answer;
        assert.deepEqual([r.status, r.body.error], [409, RESENT]);
      } finally { other.release(true); }   // true: si algo falló, la conexión no vuelve al pool con la transacción abierta
      assert.equal((await rowOf()).estado, 'en_revision');
    });

    test('sin decir qué envío (una pantalla abierta desde antes) o con algo que no es una fecha: 400 con qué hacer', async () => {
      await submit();
      const { id } = await rowOf();
      for (const submitted_at of [undefined, null, '', 'ayer', {}]) {
        for (const [action, body] of [['aprobar', {}], ['rechazar', { reason: 'Falta la firma del estatuto' }]]) {
          const r = await call(admin, `/api/admin/validaciones/${id}/${action}`, { method: 'POST', body: { ...body, submitted_at, ngo_name: 'Sustentando' } });
          assert.deepEqual([r.status, r.body.error], [400, RELOAD], `${action} ${submitted_at}`);
        }
      }
      assert.equal((await rowOf()).estado, 'en_revision');
    });

    test('aprobar sin decir qué nombre mostraba la pantalla: 400; para rechazar no hace falta', async () => {
      await submit();
      const { id } = await rowOf();
      for (const ngo_name of [undefined, null, 42, {}, ['Sustentando']]) {
        const r = await decide(id, 'aprobar', { ngo_name });
        assert.deepEqual([r.status, r.body.error], [400, RELOAD], JSON.stringify(ngo_name));
      }
      assert.equal((await rowOf()).estado, 'en_revision');
      assert.equal((await decide(id, 'rechazar', { ngo_name: undefined, reason: 'Falta la firma del estatuto' })).status, 200);
    });

    // La insignia vale para el nombre y el CUIT que el admin vio (lo que la hace perder después: ngo-badge-changes.test.js).
    describe('si la ONG cambia sus datos mientras la revisan', () => {
      const CHANGED = 'La ONG cambió sus datos mientras la revisabas. Actualizá la lista.';
      const change = async (body) => {
        const r = await call(ngo, '/api/ngos/me', { method: 'PUT', body });
        assert.equal(r.status, 200, JSON.stringify(r.body));
      };
      /** La fila que mostraba la pantalla, con el CUIT del perfil igual al que mandó. */
      const shown = async () => {
        await setCuit(cuitOk);
        await submit();
        return (await list()).body.validations[0];
      };
      const refused = async (seen) => {
        const r = await decide(seen.id, 'aprobar', {}, seen);
        assert.deepEqual([r.status, r.body.error], [409, CHANGED]);
        assert.deepEqual([(await rowOf()).estado, mails.length], ['en_revision', 0]);
      };

      test('el nombre: no se aprueba el que nadie vio; con la lista al día, sí', async () => {
        const seen = await shown();
        await change({ name: 'Fundación Luna' });
        await refused(seen);
        const r = await decide(seen.id, 'aprobar');
        assert.deepEqual([r.status, r.body.validation?.ngo_name, r.body.validation?.status], [200, 'Fundación Luna', 'approved']);
      });

      test('otro CUIT en el perfil: no se puede aprobar mientras no coincida con el que mandó, y la lista trae los dos', async () => {
        const seen = await shown();
        assert.deepEqual([seen.cuit, seen.profile_cuit], [cuitOk, cuitOk]);
        await change({ cuit: '20-12345678-6' });
        await refused(seen);
        const [now] = (await list()).body.validations;
        assert.deepEqual([now.cuit, now.profile_cuit], [cuitOk, '20-12345678-6']);
        await refused(now);
        await change({ cuit: cuitOk });
        assert.equal((await decide(seen.id, 'aprobar')).status, 200);
      });

      test('el perfil sin CUIT, o cualquier otro dato: se puede aprobar', async () => {
        const seen = await shown();
        await change({ cuit: '', mission: 'Otra misión' });
        assert.equal((await list()).body.validations[0].profile_cuit, null);
        assert.equal((await decide(seen.id, 'aprobar', {}, seen)).status, 200);
      });

      test('rechazar se puede igual', async () => {
        const seen = await shown();
        await change({ name: 'Fundación Luna', cuit: '20-12345678-6' });
        assert.equal((await decide(seen.id, 'rechazar', { reason: 'El CUIT no coincide con la constancia' }, seen)).status, 200);
      });
    });

    test('la base guarda la hora del envío con más detalle que la lista, y se decide igual', async () => {
      await submit();
      const { id } = await rowOf();
      for (const [at, action, body] of [['10:00:00.123456', 'rechazar', { reason: 'Falta la firma del estatuto' }], ['10:00:00.999999', 'aprobar', {}]]) {
        await db.run(`UPDATE ngo_validaciones SET estado='en_revision', updated_at=$1 WHERE id=$2`, [`2026-12-01 ${at}+00`, id]);
        assert.equal((await decide(id, action, body)).status, 200, at);
      }
    });

    test('aprobar y rechazar a la vez (regla 21) → uno gana y el otro 409; un solo aviso', async () => {
      await submit();
      const [seen] = (await list()).body.validations;
      const { id } = seen;
      const rs = await Promise.all([
        decide(id, 'aprobar', {}, seen), decide(id, 'rechazar', { reason: 'Falta la firma del estatuto' }, seen),
      ]);
      assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409]);
      assert.equal(mails.length, 1);
      const n = Number((await db.get(`SELECT COUNT(*) AS c FROM notifications WHERE user_id=$1 AND type LIKE 'ngo_validation%'`, [ngo.id])).c);
      assert.equal(n, 1);
    });
  });

  test('borrar la cuenta de la ONG borra también sus PDF de validación', async () => {
    const ngo3 = await login('admin@bancoalimentos.org');
    await submit(ngo3);
    const row = await rowOf(ngo3);
    deleted = [];
    const crypto = require('node:crypto');
    const token = crypto.randomBytes(32).toString('base64url');   // el formato de la app (43 caracteres)
    await db.run('INSERT INTO account_deletion_tokens (token_hash, user_id, expires_at) VALUES ($1,$2,$3)',
      [crypto.createHash('sha256').update(token).digest('hex'), ngo3.id, new Date(Date.now() + 3600e3).toISOString()]);
    const r = await call(null, '/api/auth/delete-account', { method: 'POST', body: { token } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok(deleted.includes(row.estatuto_id) && deleted.includes(row.constancia_id), JSON.stringify(deleted));
  });
});
