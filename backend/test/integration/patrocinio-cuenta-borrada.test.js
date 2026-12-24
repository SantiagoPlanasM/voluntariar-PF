// test/integration/patrocinio-cuenta-borrada.test.js
//
// Un acuerdo de patrocinio a la vez que la ONG o la empresa borra su cuenta: proponer, aceptar, cambiar, escribir, rechazar o
// retirar no traba el borrado, ni al revés. Llegue primero el que llegue, el borrado termina y el otro recibe una respuesta o
// un motivo, nunca un error del servidor. También si las dos partes se van a la vez.
const { test, describe, before, after, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { setupTestServer } = require('./helpers');
const { crossedRequests } = require('./crossed-requests');

describe('Un acuerdo a la vez que una de las partes borra su cuenta', () => {
  let server, db, cross, n = 0;

  const call = (method, path, { token } = {}, body) => fetch(`${server.baseUrl}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body && JSON.stringify(body),
  }).then(async (r) => ({ status: r.status, error: (await r.json().catch(() => ({}))).error }));

  // Directo en la base: el registro tiene un límite por hora.
  async function account(role) {
    const user = { id: crypto.randomUUID(), name: `Cuenta ${++n}`, email: `acuerdo-${n}@example.com`, role };
    await db.run('INSERT INTO users (id, name, email, password, role) VALUES ($1,$2,$3,$4,$5)', [user.id, user.name, user.email, 'x', role]);
    return { id: user.id, token: require('../../src/middleware/auth').signToken(user) };
  }
  const agreementUrl = (s, rest) => `/api/patrocinios/${s.companyId}/${s.projectId}/${rest}`;
  const ok = async (request) => { const r = await request; assert.ok(r.status < 300, JSON.stringify(r)); };
  const propose = (s) => call('POST', '/api/empresas/me/patrocinios', s.company, { project_id: s.projectId, points: [{ type: 'supplies', detail: 'Pintura' }] });
  const accept = (who, version) => (s) => call('POST', agreementUrl(s, 'aceptar'), s[who], { version });
  const change = (who, version) => (s) => call('POST', agreementUrl(s, 'cambios'), s[who], { version, changes: [{ action: 'add', type: 'other', detail: 'Logo' }] });
  const write = (who) => (s) => call('POST', agreementUrl(s, 'mensajes'), s[who], { body: 'Hola' });
  const reject = (who) => (s) => call('POST', agreementUrl(s, 'rechazar'), s[who], {});
  const fromList = (body) => (s) => call('PATCH', `/api/ngos/me/patrocinios/${s.companyId}/${s.projectId}`, s.ngo, body);
  const withdraw = (s) => call('DELETE', `/api/empresas/me/patrocinios/${s.projectId}`, s.company);

  // Qué se hace, con qué acuerdo de antes y en qué fila espera (la de la empresa, si todavía no hay acuerdo).
  const ACTIONS = [
    ['la empresa propone', { given: [], send: propose, waitsAt: 'company' }],
    ['la empresa vuelve a proponer', { given: [propose, reject('ngo')], send: propose }],
    ['la ONG acepta', { given: [propose], send: accept('ngo', 1) }],
    ['la ONG acepta desde su lista', { given: [propose], send: fromList({ estado: 'aceptado', version: 1 }) }],
    ['la empresa acepta', { given: [propose, change('ngo', 1)], send: accept('company', 2) }],
    ['la ONG cambia el acuerdo', { given: [propose], send: change('ngo', 1) }],
    ['la empresa cambia el acuerdo', { given: [propose], send: change('company', 1) }],
    ['la ONG escribe', { given: [propose], send: write('ngo') }],
    ['la empresa escribe', { given: [propose], send: write('company') }],
    ['la ONG rechaza', { given: [propose], send: reject('ngo') }],
    ['la ONG rechaza desde su lista', { given: [propose], send: fromList({ estado: 'rechazado' }) }],
    ['la empresa rechaza', { given: [propose], send: reject('company') }],
    ['la empresa retira la propuesta', { given: [propose], send: withdraw }],
  ];

  async function scene(given) {
    const s = { ngo: await account('ngo'), company: await account('company') };
    Object.assign(s, { ngoId: `ngo-${n}`, companyId: `emp-${n}`, projectId: `proj-${n}` });
    await db.run(`INSERT INTO ngos (id, user_id, nombre) VALUES ($1,$2,'Huerta')`, [s.ngoId, s.ngo.id]);
    await db.run(`INSERT INTO empresas (id, user_id, nombre) VALUES ($1,$2,'Pinturas')`, [s.companyId, s.company.id]);
    await db.run(`INSERT INTO projects (id, ngo_id, titulo, descripcion, ubicacion, cupos) VALUES ($1,$2,'Prueba','Prueba','Córdoba',3)`, [s.projectId, s.ngoId]);
    for (const step of given) await ok(step(s));
    return s;
  }
  /** El pedido que confirma el borrado de esa cuenta, listo para mandar. */
  async function confirmDeletion({ id }) {
    const token = crypto.randomBytes(32).toString('base64url');
    await db.run('INSERT INTO account_deletion_tokens (token_hash, user_id, expires_at) VALUES ($1,$2,$3)',
      [crypto.createHash('sha256').update(token).digest('hex'), id, new Date(Date.now() + 3600_000).toISOString()]);
    return () => call('POST', '/api/auth/delete-account', {}, { token });
  }

  before(async () => {
    server = await setupTestServer({ seed: false });
    db = require('../../src/db');
    cross = crossedRequests(db);
    for (const level of ['error', 'warn']) mock.method(console, level, () => {});   // avisos a una cuenta que ya no está, mails sin clave
  });
  after(async () => { mock.restoreAll(); if (server) await server.close(); });
  beforeEach(() => cross.open());
  afterEach(() => cross.close());

  for (const [action, { given, send, waitsAt }] of ACTIONS) for (const [who, name] of [['ngo', 'la ONG'], ['company', 'la empresa']]) {
    test(`${action}, y ${name} borra su cuenta`, async () => {
      for (const actionFirst of [true, false]) {
        const s = await scene(given);
        const erase = await confirmDeletion(s[who]);
        const company = ['SELECT 1 FROM empresas WHERE id=$1 FOR UPDATE', [s.companyId]];
        const agreement = ['SELECT 1 FROM empresa_voluntariados WHERE empresa_id=$1 AND project_id=$2 FOR UPDATE', [s.companyId, s.projectId]];
        const profile = who === 'company' ? company : ['SELECT 1 FROM ngos WHERE id=$1 FOR UPDATE', [s.ngoId]];
        // El que va primero queda esperando con lo que ya tomó: el pedido, en el acuerdo; el borrado, en el perfil de quien se va.
        const answers = actionFirst ? await cross.crossing(...(waitsAt === 'company' ? company : agreement), () => send(s), erase)
          : (await cross.crossing(...profile, erase, () => send(s))).reverse();

        const order = actionFirst ? 'llega primero el pedido' : 'llega primero el borrado';
        assert.deepEqual(answers[1], { status: 200, error: undefined }, `${order}: ${JSON.stringify(answers)}`);
        assert.ok(answers[0].status < 500, `${order}: ${JSON.stringify(answers[0])}`);
        assert.deepEqual(await db.all('SELECT 1 FROM users WHERE id=$1', [s[who].id]), []);
        assert.deepEqual(await db.all('SELECT 1 FROM empresa_voluntariados WHERE project_id=$1', [s.projectId]), []);
      }
    });
  }

  // Quién borra su cuenta primero, y qué se borra mientras.
  const LEAVING = [
    ['la ONG borra su cuenta y la empresa, la suya', 'ngo', (s) => confirmDeletion(s.company)],
    ['la empresa borra su cuenta y la ONG, la suya', 'company', (s) => confirmDeletion(s.ngo)],
    ['la empresa borra su cuenta y la ONG, el voluntariado', 'company', async (s) => () => call('DELETE', `/api/projects/${s.projectId}`, s.ngo)],
  ];
  for (const [name, first, second] of LEAVING) {
    test(`a la vez, ${name}`, async () => {
      const s = await scene([propose, change('ngo', 1), accept('ngo', 2)]);
      // Queda esperando en lo último que firmó: ya soltó sus puntos y le falta borrar el acuerdo.
      const signed = ['SELECT 1 FROM patrocinio_aceptaciones WHERE autor_id=$1 FOR UPDATE', [s[first].id]];
      const answers = await cross.crossing(...signed, await confirmDeletion(s[first]), await second(s));

      assert.deepEqual(answers.map((r) => r.status), [200, 200], JSON.stringify(answers));
      assert.deepEqual(await db.all('SELECT 1 FROM users WHERE id=$1', [s[first].id]), []);
      assert.deepEqual(await db.all('SELECT 1 FROM empresa_voluntariados WHERE project_id=$1', [s.projectId]), []);
    });
  }
});
