// test/integration/patrocinio-acuerdo.test.js — el patrocinio como acuerdo negociado, etapa 1 (docs/archivo/PLAN_PATROCINIO.md, §263).
//
// Un acuerdo es una fila de empresa_voluntariados con puntos: lo que aporta la empresa (lado `company`) y lo que pide u
// ofrece la ONG (lado `ngo`). Criterio de esta etapa:
// - GET /api/patrocinios/:empresaId/:projectId lo ven solo las dos partes (cualquier otro: 404, sin revelar nada):
//   estado, versión, de qué lado está quien pregunta y los puntos de los dos lados, con el monto de los de dinero;
// - cada parte agrega, edita y borra SOLO puntos de su lado (los del otro: 404), mientras el acuerdo está `propuesto`
//   (cerrado: 409); cada cambio sube la versión (en la misma transacción) y responde el acuerdo completo;
// - validación: tipo de la lista, detalle obligatorio hasta 300, monto solo y obligatorio en `money` (> 0), hasta 20
//   puntos por lado;
// - dos cambios a la vez suben la versión dos veces (no se pisa).
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { setupTestServer } = require('./helpers');

let server, baseUrl, db, company, ngo1, ngo2, maria, empresaId, projectId;
let seq = 0;

const call = (path, { token, method = 'GET', body } = {}) =>
  fetch(`${baseUrl}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
async function login(email) {
  const r = await call('/api/auth/login', { method: 'POST', body: { email, password: 'Password1' } });
  assert.equal(r.status, 200, `login ${email}`);
  return r.body.token;
}

/** Proyecto nuevo de la ONG 1 con una propuesta de patrocinio de TechCorp; devuelve la ruta del acuerdo. */
async function acuerdoNuevo() {
  const title = `Patrocinio ${++seq}`;
  const p = await call('/api/projects', {
    token: ngo1, method: 'POST',
    body: { title, description: 'Proyecto de prueba para el acuerdo', location: 'Córdoba', type: 'fugaz',
      duration: '1 día', volunteers_needed: 5, category: 'Medio Ambiente' },
  });
  assert.equal(p.status, 201, JSON.stringify(p.body));
  projectId = (await call('/api/projects?limit=500')).body.projects.find((x) => x.title === title).id;
  const r = await call('/api/empresas/me/patrocinios', { token: company, method: 'POST', body: { project_id: projectId, mensaje: 'Queremos ayudar' } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return `/api/patrocinios/${empresaId}/${projectId}`;
}

before(async () => {
  server = await setupTestServer({ seed: true });
  baseUrl = server.baseUrl;
  db = require('../../src/db');
  [company, ngo1, ngo2, maria] = await Promise.all(
    ['admin@techcorp.com', 'admin@sustentando.org', 'admin@greencba.org', 'maria@example.com'].map(login));
  empresaId = (await db.get(`SELECT e.id FROM empresas e JOIN users u ON u.id = e.user_id WHERE u.email = 'admin@techcorp.com'`)).id;
});
after(async () => { if (server) await server.close(); });

describe('Acuerdo de patrocinio: ver', () => {
  test('las dos partes lo ven, cada una con su lado; nadie más (404)', async () => {
    const url = await acuerdoNuevo();
    const e = await call(url, { token: company });
    assert.equal(e.status, 200, JSON.stringify(e.body));
    const a = e.body.agreement;
    assert.deepEqual(
      [a.company_id, a.project_id, a.status, a.version, a.my_side, a.message, a.points],
      [empresaId, projectId, 'propuesto', 1, 'company', 'Queremos ayudar', []]);
    assert.ok(a.company_name && a.ngo_name && a.project_title);
    assert.equal((await call(url, { token: ngo1 })).body.agreement.my_side, 'ngo');
    for (const token of [ngo2, maria]) assert.equal((await call(url, { token })).status, 404);
    assert.equal((await call(url)).status, 401);
    assert.equal((await call(`/api/patrocinios/${empresaId}/no-existe`, { token: company })).status, 404);
  });
});

// §349: los puntos se cambian solo con POST …/cambios (un lote = una versión). Las rutas de a un punto
// (POST …/puntos, PATCH y DELETE …/puntos/:puntoId) se sacaron: ninguna pantalla las usaba desde §327.
const lote = (url, token, version, changes) => call(`${url}/cambios`, { token, method: 'POST', body: { version, changes } });

describe('Acuerdo de patrocinio: puntos', () => {
  test('las rutas de a un punto ya no existen: 404 y la versión no cambia', async () => {
    const url = await acuerdoNuevo();
    const pid = (await lote(url, company, 1, [{ action: 'add', type: 'supplies', detail: 'Guantes' }])).body.agreement.points[0].id;
    const viejas = [
      call(`${url}/puntos`, { token: company, method: 'POST', body: { type: 'supplies', detail: 'Bolsas' } }),
      call(`${url}/puntos/${pid}`, { token: company, method: 'PATCH', body: { detail: 'Otra cosa' } }),
      call(`${url}/puntos/${pid}`, { token: company, method: 'DELETE' }),
    ];
    assert.deepEqual((await Promise.all(viejas)).map((r) => r.status), [404, 404, 404]);
    const a = (await call(url, { token: company })).body.agreement;
    assert.deepEqual([a.version, a.points.map((p) => p.detail)], [2, ['Guantes']]);
  });

  test('cada parte agrega puntos de su lado; sube la versión y responde el acuerdo', async () => {
    const url = await acuerdoNuevo();
    const r1 = await lote(url, company, 1, [{ action: 'add', type: 'money', detail: 'Aporte para materiales', amount: 200000 }]);
    assert.equal(r1.status, 200, JSON.stringify(r1.body));
    assert.equal(r1.body.agreement.version, 2);
    const r2 = await lote(url, ngo1, 2, [{ action: 'add', type: 'outreach', detail: 'Logo en las remeras' }]);
    assert.equal(r2.status, 200, JSON.stringify(r2.body));
    const pts = r2.body.agreement.points.map(({ side, type, detail, amount }) => ({ side, type, detail, amount }));
    assert.deepEqual(pts, [
      { side: 'company', type: 'money', detail: 'Aporte para materiales', amount: 200000 },
      { side: 'ngo', type: 'outreach', detail: 'Logo en las remeras', amount: null },
    ]);
    assert.equal(r2.body.agreement.version, 3);
  });

  test('validación de un punto (400, sin cambiar la versión)', async () => {
    const url = await acuerdoNuevo();
    const casos = [
      [{ type: 'regalo', detail: 'x' }, 'Tipo de punto inválido'],
      [{ type: 'supplies' }, 'El detalle es obligatorio'],
      [{ type: 'supplies', detail: '   ' }, 'El detalle no puede estar vacío'],
      [{ type: 'supplies', detail: 'x'.repeat(301) }, 'El detalle puede tener hasta 300 caracteres'],
      [{ type: 'money', detail: 'Plata' }, 'Un punto de dinero necesita un monto mayor a 0'],
      [{ type: 'money', detail: 'Plata', amount: 0 }, 'Un punto de dinero necesita un monto mayor a 0'],
      [{ type: 'money', detail: 'Plata', amount: '500' }, 'Un punto de dinero necesita un monto mayor a 0'],
      [{ type: 'money', detail: 'Plata', amount: 1e10 }, 'El monto puede ser hasta 1.000.000.000'],
      [{ type: 'money', detail: 'Plata', amount: 1e39 }, 'El monto puede ser hasta 1.000.000.000'],
      [{ type: 'money', detail: 'Plata', amount: 1e-50 }, 'Un punto de dinero necesita un monto mayor a 0'],
      [{ type: 'money', detail: 'Plata', amount: 0.009 }, 'Un punto de dinero necesita un monto mayor a 0'],
      [{ type: 'supplies', detail: 'Guantes', amount: 10 }, 'Solo un punto de dinero lleva monto'],
    ];
    for (const [point, error] of casos) {
      const r = await lote(url, company, 1, [{ action: 'add', ...point }]);
      assert.deepEqual([r.status, r.body.error], [400, error], JSON.stringify(point).slice(0, 60));
    }
    assert.equal((await call(url, { token: company })).body.agreement.version, 1);
  });

  test('editar: cambiar el tipo valida el monto y pasar de dinero a otro tipo lo borra', async () => {
    const url = await acuerdoNuevo();
    const pid = (await lote(url, company, 1, [{ action: 'add', type: 'volunteers', detail: '10 empleados' }])).body.agreement.points[0].id;
    const ed = await lote(url, company, 2, [{ action: 'edit', point_id: pid, detail: '15 empleados, una jornada' }]);
    assert.deepEqual([ed.status, ed.body.agreement?.points[0].detail, ed.body.agreement?.points[0].type], [200, '15 empleados, una jornada', 'volunteers']);
    const toMoney = await lote(url, company, 3, [{ action: 'edit', point_id: pid, type: 'money' }]);
    assert.deepEqual([toMoney.status, toMoney.body.error], [400, 'Un punto de dinero necesita un monto mayor a 0']);
    const money = await lote(url, company, 3, [{ action: 'edit', point_id: pid, type: 'money', amount: 50000 }]);
    assert.deepEqual([money.status, money.body.agreement?.points[0].amount], [200, 50000]);
    const tiny = await lote(url, company, 4, [{ action: 'edit', point_id: pid, amount: 1e-50 }]);
    assert.deepEqual([tiny.status, tiny.body.error], [400, 'Un punto de dinero necesita un monto mayor a 0']);
    const back = await lote(url, company, 4, [{ action: 'edit', point_id: pid, type: 'supplies' }]);
    assert.deepEqual([back.status, back.body.agreement?.points[0].amount], [200, null], 'pasar a otro tipo borra el monto');
    assert.equal(back.body.agreement.version, 5);
  });
});
