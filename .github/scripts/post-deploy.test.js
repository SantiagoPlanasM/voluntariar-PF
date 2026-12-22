// .github/scripts/post-deploy.test.js — lógica del smoke y del E2E post-deploy (TP de Calidad, T9; §193).
// Criterios de aceptación (escritos antes del código):
//  - el deploy está listo cuando /health responde 200, status 'ok' y el commit esperado;
//  - smoke (solo lectura): /api/projects devuelve { projects: [] } (array), /api/stats tres números ≥ 0, y la
//    portada del sitio es el HTML del SPA (tiene <div id="root">);
//  - las dos partes se encuentran: la API acepta el origen del sitio (CORS) y el JavaScript del sitio apunta a esa API;
//  - E2E de donación: POST /api/donaciones responde 201 con donation_id y un checkout_url https de Mercado Pago;
//    GET /api/donaciones/:id devuelve esa misma donación en estado 'pending' (no se paga);
//  - cada chequeo devuelve la lista de errores (vacía = pasa); los reintentos tienen tope.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const {
  checkHealth, checkProjects, checkStats, checkIndexHtml, checkDonationCreated, checkDonationStatus, retry, checkLogin,
  checkE2EProject, checkCors, scriptsOf, checkSiteApi,
} = require('./post-deploy');

// §220: el E2E dona SIEMPRE al proyecto de prueba (E2E_PROJECT_ID, "Test" de la ONG SANTI), nunca al primero de la
// lista, que era un proyecto real. Desde el Marketplace (§217) además la ONG tiene que tener su cuenta de Mercado Pago
// vinculada: si no, la donación da 409. Antes de donar se comprueba con GET /api/projects/:id, con un mensaje claro.
describe('checkE2EProject (el proyecto de prueba)', () => {
  const ok = { project: { id: 'p-test', status: 'active', accepts_donations: true } };
  test('200, activo y acepta donaciones: pasa', () => {
    assert.deepEqual(checkE2EProject(200, ok, 'p-test'), []);
  });
  test('404 u otro código: falla diciendo que revise E2E_PROJECT_ID', () => {
    const errs = checkE2EProject(404, { error: 'Proyecto no encontrado' }, 'p-test');
    assert.equal(errs.length, 1);
    assert.match(errs[0], /404/);
    assert.match(errs[0], /E2E_PROJECT_ID/);
  });
  test('otro id en la respuesta, o sin proyecto: falla', () => {
    assert.equal(checkE2EProject(200, ok, 'otro').length, 1);
    assert.equal(checkE2EProject(200, {}, 'p-test').length, 1);
    assert.equal(checkE2EProject(200, null, 'p-test').length, 1);
  });
  test('no activo: falla', () => {
    const errs = checkE2EProject(200, { project: { ...ok.project, status: 'completed' } }, 'p-test');
    assert.equal(errs.length, 1);
    assert.match(errs[0], /activo/);
  });
  test('la ONG no vinculó Mercado Pago (false o ausente): falla y lo dice', () => {
    for (const accepts of [false, undefined, 'true']) {
      const errs = checkE2EProject(200, { project: { ...ok.project, accepts_donations: accepts } }, 'p-test');
      assert.equal(errs.length, 1, String(accepts));
      assert.match(errs[0], /Mercado Pago/);
    }
  });
});

describe('checkHealth', () => {
  const body = { status: 'ok', timestamp: '2026-10-17T00:00:00Z', commit: 'abc123' };
  test('200, ok y el commit esperado: pasa', () => {
    assert.deepEqual(checkHealth(200, body, 'abc123'), []);
  });
  test('commit distinto: todavía no es este deploy', () => {
    assert.equal(checkHealth(200, body, 'zzz999').length, 1);
  });
  test('sin commit esperado, solo mira status', () => {
    assert.deepEqual(checkHealth(200, { status: 'ok', commit: null }, undefined), []);
  });
  test('no 200 o status distinto de ok: falla', () => {
    assert.equal(checkHealth(502, null, 'abc123').length > 0, true);
    assert.equal(checkHealth(200, { status: 'down', commit: 'abc123' }, 'abc123').length, 1);
    // un 500 con un cuerpo que igual dice ok (proxy, caché) no es un deploy sano
    assert.equal(checkHealth(500, { status: 'ok', commit: 'abc123' }, 'abc123').length, 1);
  });
});

describe('checkProjects / checkStats / checkIndexHtml', () => {
  test('projects: 200 con un array (vacío también vale)', () => {
    assert.deepEqual(checkProjects(200, { projects: [] }), []);
    assert.deepEqual(checkProjects(200, { projects: [{ id: 'p1' }] }), []);
  });
  test('projects: otra forma o error: falla', () => {
    assert.equal(checkProjects(200, { items: [] }).length, 1);
    assert.equal(checkProjects(500, { error: 'x' }).length > 0, true);
  });
  test('stats: tres números enteros ≥ 0', () => {
    assert.deepEqual(checkStats(200, { active_projects: 3, volunteers: 0, ngos: 2 }), []);
    assert.equal(checkStats(200, { active_projects: '3', volunteers: 0, ngos: 2 }).length, 1);
    assert.equal(checkStats(200, { active_projects: -1, volunteers: 0, ngos: 2 }).length, 1);
    assert.equal(checkStats(200, { active_projects: 2.5, volunteers: 0, ngos: 2 }).length, 1);
    assert.equal(checkStats(200, { volunteers: 0, ngos: 2 }).length, 1);
  });
  test('portada: 200 y el contenedor del SPA', () => {
    assert.deepEqual(checkIndexHtml(200, '<html><body><div id="root"></div></body></html>'), []);
    assert.equal(checkIndexHtml(200, '<html>Service Unavailable</html>').length, 1);
    assert.equal(checkIndexHtml(404, '').length > 0, true);
  });
});

describe('la API y el sitio se encuentran', () => {
  const web = 'https://sitio.example';
  const api = 'https://api.example';
  test('CORS: 200 y el origen del sitio aceptado: pasa', () => {
    assert.deepEqual(checkCors(200, web, web), []);
  });
  test('CORS: origen rechazado (403), otro origen o sin el encabezado: falla y nombra CORS_ORIGINS', () => {
    for (const [status, origin] of [[403, null], [200, 'https://otro.example'], [200, null], [200, '*']]) {
      const errs = checkCors(status, origin, web);
      assert.equal(errs.length, 1, `${status} ${origin}`);
      assert.match(errs[0], /CORS_ORIGINS/);
    }
  });
  test('scriptsOf: los .js que carga la portada, también los precargados; nada más', () => {
    const html = '<link rel="modulepreload" href="/assets/base-1.js"><script type="module" src="/assets/index-2.js"></script>'
      + '<link rel="stylesheet" href="/assets/index-3.css"><script src="https://afuera.example/x.js"></script>';
    assert.deepEqual(scriptsOf(html), ['/assets/base-1.js', '/assets/index-2.js']);
    assert.deepEqual(scriptsOf(''), []);
  });
  test('el sitio se compiló con la dirección de esta API: pasa', () => {
    assert.deepEqual(checkSiteApi(`const b="${api}/api";fetch(b)`, api), []);
  });
  test('compilado sin VITE_API_URL (queda localhost), con otra API o sin JavaScript: falla y nombra VITE_API_URL', () => {
    for (const js of ['const b="http://localhost:3001/api"', 'const b="https://otra.example/api"', '']) {
      const errs = checkSiteApi(js, api);
      assert.equal(errs.length, 1, js);
      assert.match(errs[0], /VITE_API_URL/);
    }
  });
});

describe('checkLogin (cuenta de E2E)', () => {
  // Deploy #2 (§195): la cuenta se había registrado con otro rol y el error recién aparecía en la donación (403).
  // Criterio: el login tiene que dar 200 con token y la cuenta tiene que ser voluntaria; si no, decirlo ahí.
  test('200, token y rol volunteer: pasa', () => {
    assert.deepEqual(checkLogin(200, { token: 't', user: { role: 'volunteer' } }), []);
  });
  test('otro rol: falla y dice cuál es', () => {
    const errs = checkLogin(200, { token: 't', user: { role: 'ngo' } });
    assert.equal(errs.length, 1);
    assert.match(errs[0], /"ngo"/);
    assert.match(errs[0], /voluntari/);
  });
  test('401 o sin token: falla con el código', () => {
    assert.match(checkLogin(401, { error: 'Email o contraseña incorrectos' }).join(' '), /401/);
    assert.equal(checkLogin(200, { user: { role: 'volunteer' } }).length, 1);
    // un código de error con un cuerpo que igual trae token (proxy, caché) no es un login válido
    assert.equal(checkLogin(500, { token: 't', user: { role: 'volunteer' } }).length, 1);
  });
});

describe('E2E de donación', () => {
  const created = {
    donation_id: '3f2a1c4e-5b6d-4e7f-8a9b-0c1d2e3f4a5b',
    checkout_url: 'https://sandbox.mercadopago.com.ar/checkout/v1/redirect?pref_id=123-abc',
  };
  test('201 con id y link de checkout de Mercado Pago: pasa', () => {
    assert.deepEqual(checkDonationCreated(201, created), []);
  });
  test('también acepta el link de producción de Mercado Pago (www.mercadopago.com.ar)', () => {
    assert.deepEqual(checkDonationCreated(201, { ...created, checkout_url: 'https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=1' }), []);
  });
  test('link que no es de Mercado Pago, http o falta: falla', () => {
    assert.equal(checkDonationCreated(201, { ...created, checkout_url: 'https://evil.example/mercadopago.com?pref_id=1-abc' }).length, 1);
    assert.equal(checkDonationCreated(201, { ...created, checkout_url: 'http://www.mercadopago.com.ar/x?pref_id=1-abc' }).length, 1);
    assert.equal(checkDonationCreated(201, { donation_id: created.donation_id }).length, 1);
    // dominios que CONTIENEN "mercadopago.com" pero no son de Mercado Pago
    assert.equal(checkDonationCreated(201, { ...created, checkout_url: 'https://www.mercadopago.com.evil.example/x?pref_id=1-abc' }).length, 1);
    assert.equal(checkDonationCreated(201, { ...created, checkout_url: 'https://evilmercadopago.com/x?pref_id=1-abc' }).length, 1);
  });
  test('link de Mercado Pago sin pref_id (o vacío): falla — sin preferencia no hay checkout', () => {
    // El checkout de MP no se puede abrir desde un script (CloudFront responde 403 sin navegador y 200 con un
    // pref_id inventado: §194), así que la evidencia de que MP creó la preferencia es el 201 + el pref_id del link.
    assert.equal(checkDonationCreated(201, { ...created, checkout_url: 'https://www.mercadopago.com.ar/checkout/v1/redirect' }).length, 1);
    assert.equal(checkDonationCreated(201, { ...created, checkout_url: 'https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=' }).length, 1);
  });
  test('201 sin donation_id: falla aunque el link sea bueno', () => {
    assert.equal(checkDonationCreated(201, { checkout_url: created.checkout_url }).length, 1);
  });
  test('otro código (503 sin MP configurado, 429, 502): falla con el código en el mensaje', () => {
    const errs = checkDonationCreated(503, { error: 'Las donaciones no están disponibles por el momento' });
    assert.equal(errs.length > 0, true);
    assert.match(errs.join(' '), /503/);
  });
  test('estado: la misma donación, pending', () => {
    const body = { donation: { id: created.donation_id, status: 'pending', amount: 100 } };
    assert.deepEqual(checkDonationStatus(200, body, created.donation_id), []);
    assert.equal(checkDonationStatus(200, { donation: { ...body.donation, status: 'completed' } }, created.donation_id).length, 1);
    assert.equal(checkDonationStatus(200, body, 'otro-id').length, 1);
    assert.equal(checkDonationStatus(404, { error: 'x' }, created.donation_id).length > 0, true);
  });
});

describe('retry', () => {
  const noSleep = async () => {};
  test('devuelve en cuanto el chequeo da sin errores', async () => {
    let n = 0;
    const r = await retry(async () => (++n < 3 ? ['todavía no'] : []), { attempts: 5, delayMs: 1, sleep: noSleep });
    assert.deepEqual(r, { ok: true, attempts: 3, errors: [] });
  });
  test('con tope: después de N intentos devuelve los últimos errores', async () => {
    let n = 0;
    const r = await retry(async () => [`fallo ${++n}`], { attempts: 4, delayMs: 1, sleep: noSleep });
    assert.deepEqual(r, { ok: false, attempts: 4, errors: ['fallo 4'] });
  });
  test('una excepción (red, timeout) cuenta como error y se reintenta', async () => {
    let n = 0;
    const r = await retry(async () => { if (++n === 1) throw new Error('ECONNRESET'); return []; },
      { attempts: 3, delayMs: 1, sleep: noSleep });
    assert.equal(r.ok, true);
    assert.equal(r.attempts, 2);
  });
});
