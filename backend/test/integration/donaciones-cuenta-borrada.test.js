// test/integration/donaciones-cuenta-borrada.test.js
//
// Quien donó borra su cuenta: la donación queda, sin la persona, y sigue su curso. Así lo recaudado se explica, una
// devolución o un contracargo que llega después resta, y un cupón que se paga después se acredita.
// También a la vez: un pago que se cruza con un borrado (de quien donó, de la ONG o del voluntariado) no lo traba ni falla.
//
// Lo simulado: payments.getPayment y payments.getChargeback. La firma de los avisos se verifica de verdad.
const { test, describe, before, after, beforeEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { setupTestServer } = require('./helpers');
const { whileRowLocked } = require('./crossed-requests');

const SECRET = 'secreto-webhook-de-prueba';

describe('Quien donó borra su cuenta', () => {
  let server, db, payments, savedSecret;
  const pays = new Map();   // el "Mercado Pago" de mentira: cada pago con su estado de ahora
  let seq = 0;

  before(async () => {
    savedSecret = process.env.MP_WEBHOOK_SECRET;
    process.env.MP_WEBHOOK_SECRET = SECRET;
    server = await setupTestServer({ seed: true });
    db = require('../../src/db');
    payments = require('../../src/lib/payments');
    mock.method(payments, 'isConfigured', () => true);
    mock.method(payments, 'getPayment', async (id) => ({ id: String(id), statusDetail: null, ...pays.get(String(id)) }));
    mock.method(payments, 'getChargeback', async (id) => ({ id: String(id), paymentIds: [String(id).slice(2)] }));
  });
  after(async () => {
    mock.restoreAll();
    if (savedSecret === undefined) delete process.env.MP_WEBHOOK_SECRET; else process.env.MP_WEBHOOK_SECRET = savedSecret;
    if (server) await server.close();
  });
  beforeEach(async () => {
    await db.run(`UPDATE projects SET recaudado=0 WHERE id='proj-1'`);
    await db.run(`DELETE FROM notifications WHERE type IN ('donation_received','donation_reversed')`);
  });

  const call = async (path, { token, method = 'GET', body, headers = {} } = {}) => {
    const r = await fetch(`${server.baseUrl}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const newDonor = async (role = 'volunteer') => {
    const email = `donante-${++seq}@example.com`;
    const r = await call('/api/auth/register', { method: 'POST', body: { name: 'Zulema Donante', email, password: 'Password1', role } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return { id: r.body.user.id, token: r.body.token };
  };
  /** Una donación pendiente (como la deja POST /api/donaciones) o, con `paymentId`, acreditada por ese pago. */
  const donation = async (donor, { amount = 1500, paymentId = null, project = 'proj-1', ngo = 'ngo-1' } = {}) => {
    const id = `don-cb-${++seq}`;
    await db.run(
      `INSERT INTO donaciones (id, user_id, project_id, ngo_id, monto, estado, moneda, external_id)
       VALUES ($1,$2,$5,$6,$3,'pendiente','ARS',$4)`, [id, donor.id, amount, `pref-${id}`, project, ngo]);
    if (paymentId) await pay(id, paymentId, { amount });
    return id;
  };
  let reqSeq = 0;
  const notice = async (type, dataId) => {
    const requestId = `req-${++reqSeq}`;
    const v1 = crypto.createHmac('sha256', SECRET).update(`id:${dataId};request-id:${requestId};ts:1704908010;`).digest('hex');
    const r = await call(`/api/donaciones/webhook?type=${type}&data.id=${dataId}`, {
      method: 'POST', body: { type, data: { id: dataId } }, headers: { 'x-signature': `ts=1704908010,v1=${v1}`, 'x-request-id': requestId },
    });
    assert.equal(r.status, 200, `aviso ${type} ${dataId}`);
  };
  /** Mercado Pago informa el pago `paymentId` de esa donación (aprobado, salvo que `over` diga otra cosa). */
  const pay = async (donationId, paymentId, over = {}) => {
    pays.set(paymentId, { status: 'approved', externalReference: donationId, amount: 1500, currency: 'ARS', ...over });
    await notice('payment', paymentId);
  };
  /** El pedido que confirma el borrado de esa cuenta, listo para mandar. */
  const confirmDeletion = async (who) => {
    const token = crypto.randomBytes(32).toString('base64url');
    await db.run('INSERT INTO account_deletion_tokens (token_hash, user_id, expires_at) VALUES ($1,$2,$3)',
      [crypto.createHash('sha256').update(token).digest('hex'), who.id, new Date(Date.now() + 3600e3).toISOString()]);
    return () => call('/api/auth/delete-account', { method: 'POST', body: { token } });
  };
  const deleteAccount = async (who) => {
    const r = await (await confirmDeletion(who))();
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(await db.get('SELECT 1 FROM users WHERE id=$1', [who.id]), undefined, 'la cuenta se borró');
  };
  const rows = (...ids) => db.all('SELECT * FROM donaciones WHERE id = ANY($1) ORDER BY id', [ids]);
  const recaudado = async () => Number((await db.get(`SELECT recaudado FROM projects WHERE id='proj-1'`)).recaudado);
  const ngoNotices = () => db.all(`SELECT title, body FROM notifications WHERE user_id='user-ngo-1' AND type LIKE 'donation_%' ORDER BY created_at`);

  for (const role of ['volunteer', 'company']) {
    test(`${role}: sus donaciones quedan como estaban, sin la persona, y lo recaudado no cambia`, async () => {
      const donor = await newDonor(role);
      const other = await newDonor();
      const ids = [await donation(donor, { paymentId: `81${++seq}` }), await donation(donor), await donation(other, { amount: 700, paymentId: `81${++seq}` })];
      const saved = await rows(...ids);
      await deleteAccount(donor);
      assert.deepEqual(await rows(...ids), saved.map((d) => (d.user_id === donor.id ? { ...d, user_id: null } : d)));
      assert.equal(await recaudado(), 2200);
    });
  }

  test('una devolución o un contracargo que llega después resta y le avisa a la ONG, sin decir quién donó', async () => {
    const donor = await newDonor();
    const [refunded, disputed] = [await donation(donor, { paymentId: '8201' }), await donation(donor, { amount: 900, paymentId: '8202' })];
    assert.equal(await recaudado(), 2400);
    await deleteAccount(donor);
    await pay(refunded, '8201', { status: 'refunded' });
    assert.equal(await recaudado(), 900);
    pays.set('8202', { ...pays.get('8202'), status: 'charged_back', statusDetail: 'settled' });
    await notice('topic_chargebacks_wh', 'cb8202');
    assert.equal(await recaudado(), 0);
    assert.deepEqual((await rows(refunded, disputed)).map((d) => [d.user_id, d.estado]), [[null, 'reembolsada'], [null, 'reembolsada']]);
    const notices = await ngoNotices();
    assert.deepEqual(notices.map((n) => n.title), ['Recibiste una donación', 'Recibiste una donación', 'Se revirtió una donación', 'Se revirtió una donación']);
    assert.ok(!/Zulema/.test(JSON.stringify(notices)));
  });

  test('un cupón que se paga después se acredita y la ONG se entera; si se paga otra vez, también', async () => {
    const donor = await newDonor();
    const id = await donation(donor);
    await deleteAccount(donor);
    await pay(id, '8301');
    assert.equal(await recaudado(), 1500);
    assert.deepEqual((await rows(id)).map((d) => [d.user_id, d.estado, d.external_payment_id]), [[null, 'completada', '8301']]);
    await pay(id, '8302');
    assert.equal(await recaudado(), 3000);
    const extra = await db.get('SELECT user_id, donacion_original_id FROM donaciones WHERE external_payment_id=$1', ['8302']);
    assert.deepEqual(extra, { user_id: null, donacion_original_id: id });
    assert.deepEqual((await ngoNotices()).map((n) => n.title), ['Recibiste una donación', 'Posible pago doble']);
  });

  test('el pago llega mientras la cuenta se está borrando: se acredita igual', async () => {
    const donor = await newDonor();
    const id = await donation(donor);
    await whileRowLocked(db, 'DELETE FROM users WHERE id=$1', [donor.id], () => pay(id, '8401'));
    assert.deepEqual((await rows(id)).map((d) => [d.user_id, d.estado]), [[null, 'completada']]);
    assert.equal(await recaudado(), 1500);
  });

  test('la borra mientras vuelve de pagar: la donación ya no es suya (404) y el pago se acredita igual', async () => {
    const donor = await newDonor();
    const id = await donation(donor);
    payments.getPayment.mock.mockImplementationOnce(async (paymentId) => {
      await deleteAccount(donor);
      return { id: paymentId, status: 'approved', statusDetail: null, externalReference: id, amount: 1500, currency: 'ARS' };
    });
    const r = await call(`/api/donaciones/${id}?payment_id=8701`, { token: donor.token });
    assert.deepEqual([r.status, r.body.error], [404, 'Donación no encontrada']);
    assert.deepEqual((await rows(id)).map((d) => [d.user_id, d.estado, d.external_payment_id]), [[null, 'completada', '8701']]);
    assert.equal(await recaudado(), 1500);
  });

  describe('un pago a la vez que un borrado: los dos salen bien, llegue primero el que llegue', () => {
    const account = async (role) => {
      const user = { id: crypto.randomUUID(), name: 'Zulema Donante', email: `cruce-${++seq}@example.com`, role };
      await db.run('INSERT INTO users (id, name, email, password, role) VALUES ($1,$2,$3,$4,$5)', [user.id, user.name, user.email, 'x', role]);
      return { id: user.id, token: require('../../src/middleware/auth').signToken(user) };
    };
    /** Una ONG con un voluntariado, y la donación pendiente de alguien que lo sigue (borrar su cuenta también toca al voluntariado). */
    const scene = async () => {
      const [owner, donor, ngo, project] = [await account('ngo'), await account('volunteer'), `ngo-${++seq}`, `proj-${seq}`];
      await db.run(`INSERT INTO ngos (id, user_id, nombre) VALUES ($1,$2,'Huerta')`, [ngo, owner.id]);
      await db.run(`INSERT INTO projects (id, ngo_id, titulo, descripcion, ubicacion, cupos, followers) VALUES ($1,$2,'Prueba','Prueba','Córdoba',3,1)`, [project, ngo]);
      await db.run('INSERT INTO project_follows (user_id, project_id) VALUES ($1,$2)', [donor.id, project]);
      return { owner, donor, ngo, project, donation: await donation(donor, { project, ngo }) };
    };
    // El pedido, y lo que la donación pierde con ese borrado.
    const DELETIONS = [
      ['quien donó borra su cuenta', (s) => confirmDeletion(s.donor), { user_id: null }],
      ['la ONG borra su cuenta', (s) => confirmDeletion(s.owner), { project_id: null, ngo_id: null }],
      ['la ONG borra el voluntariado', (s) => () => call(`/api/projects/${s.project}`, { token: s.owner.token, method: 'DELETE' }), { project_id: null }],
    ];
    // Lo que informa Mercado Pago, la fila donde se cruzan, y cómo quedan los pagos de la donación y lo recaudado.
    const PAYMENTS = [
      ['el primer pago', { crossAt: 'donation', states: ['completada'], raised: 1500 }],
      ['otro pago', { paid: true, crossAt: 'project', states: ['completada', 'completada'], raised: 3000 }],
      ['una devolución', { paid: true, refund: true, crossAt: 'donation', states: ['reembolsada'], raised: 0 }],
    ];
    const TABLE = { donation: 'donaciones', project: 'projects' };
    for (const [deletion, prepare, lost] of DELETIONS) for (const [what, { paid, refund, crossAt, states, raised }] of PAYMENTS) {
      test(`${what}, y ${deletion}`, async () => {
        for (const paymentFirst of [true, false]) {
          const s = await scene();
          const paymentId = `86${++seq}`;
          if (paid) await pay(s.donation, paymentId);
          const send = () => (refund ? pay(s.donation, paymentId, { status: 'refunded' }) : pay(s.donation, `86${++seq}`));
          const erase = await prepare(s);
          const answers = await whileRowLocked(db, `SELECT 1 FROM ${TABLE[crossAt]} WHERE id=$1 FOR UPDATE`, [s[crossAt]], paymentFirst ? [send, erase] : [erase, send]);
          const erased = answers[paymentFirst ? 1 : 0];
          assert.equal(erased.status, 200, JSON.stringify(erased.body));

          const saved = await db.all('SELECT user_id, project_id, ngo_id, estado FROM donaciones WHERE id=$1 OR donacion_original_id=$1', [s.donation]);
          assert.deepEqual(saved, states.map((estado) => ({ user_id: s.donor.id, project_id: s.project, ngo_id: s.ngo, ...lost, estado })));
          const project = await db.get('SELECT recaudado FROM projects WHERE id=$1', [s.project]);
          assert.equal(project && Number(project.recaudado), 'project_id' in lost ? undefined : raised);
        }
      });
    }
  });

  test('esa donación no la ve nadie: ni otra persona, ni la ONG, ni la sesión de la cuenta borrada', async () => {
    const donor = await newDonor();
    const other = await newDonor();
    const id = await donation(donor, { paymentId: '8501' });
    const path = `/api/donaciones/${id}?payment_id=8501`;
    assert.equal((await call(path, { token: donor.token })).status, 200, 'antes la veía quien donó');
    await deleteAccount(donor);
    const ngo = (await call('/api/auth/login', { method: 'POST', body: { email: 'admin@sustentando.org', password: 'Password1' } })).body.token;
    for (const token of [other.token, ngo]) assert.equal((await call(path, { token })).status, 404);
    assert.ok([401, 404].includes((await call(path, { token: donor.token })).status));
    assert.equal((await call(path)).status, 401);
  });
});
