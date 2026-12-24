// test/integration/donaciones-pago-doble.test.js
//
// Una misma donación con más de un pago aprobado (un cupón de efectivo y después la tarjeta, o dos pestañas abiertas).
// Cada pago aprobado queda registrado una vez en su propia fila de `donaciones`, suma una vez a `recaudado`, y su
// devolución o contracargo resta solo lo suyo. El segundo le avisa a la ONG de un posible pago doble.
// Que Mercado Pago deje pagar dos veces la misma preferencia no se puede comprobar acá: se prueba qué hace la app si pasa.
//
// Lo simulado: payments.getPayment y payments.getChargeback. La firma de los avisos se verifica de verdad.
const { test, describe, before, after, beforeEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { setupTestServer } = require('./helpers');
const { whileRowLocked } = require('./crossed-requests');

const SECRET = 'secreto-webhook-de-prueba';
const sign = (dataId, requestId, ts = '1704908010') => {
  const manifest = `id:${dataId};request-id:${requestId};ts:${ts};`;
  return `ts=${ts},v1=${crypto.createHmac('sha256', SECRET).update(manifest).digest('hex')}`;
};

describe('Dos pagos aprobados de la misma donación', () => {
  let server, baseUrl, db, payments, donaciones;
  let maria, savedSecret;
  let lookups, chargebacks;
  const pays = new Map();   // el "Mercado Pago" de mentira: cada pago con su estado de ahora
  let seq = 0, paySeq = 7000, reqSeq = 0;

  before(async () => {
    savedSecret = process.env.MP_WEBHOOK_SECRET;
    process.env.MP_WEBHOOK_SECRET = SECRET;
    server = await setupTestServer({ seed: true });
    baseUrl = server.baseUrl;
    db = require('../../src/db');
    payments = require('../../src/lib/payments');
    donaciones = require('../../src/routes/donaciones');
    mock.method(payments, 'isConfigured', () => true);
    mock.method(payments, 'getPayment', async (id) => {
      lookups.push(String(id));
      return { id: String(id), statusDetail: null, ...pays.get(String(id)) };
    });
    mock.method(payments, 'getChargeback', async (id) => ({ id: String(id), paymentIds: chargebacks[id] }));
    const r = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'maria@example.com', password: 'Password1' }),
    });
    const b = await r.json();
    maria = { token: b.token, id: b.user.id };
  });
  after(async () => {
    mock.restoreAll();
    if (savedSecret === undefined) delete process.env.MP_WEBHOOK_SECRET; else process.env.MP_WEBHOOK_SECRET = savedSecret;
    if (server) await server.close();
  });
  beforeEach(async () => {
    lookups = []; chargebacks = {};
    await db.run(`UPDATE projects SET recaudado=0 WHERE id='proj-1'`);
    await db.run(`DELETE FROM notifications WHERE type IN ('donation_received','donation_reversed')`);
  });

  const newDonation = async (amount = 1500) => {
    const id = `don-2p-${++seq}`;
    await db.run(
      `INSERT INTO donaciones (id, user_id, project_id, ngo_id, monto, estado, moneda, external_id)
       VALUES ($1,$2,'proj-1','ngo-1',$3,'pendiente','ARS',$4)`, [id, maria.id, amount, `pref-${id}`]);
    return id;
  };
  const newPayment = (donationId, over = {}) => {
    const id = String(++paySeq);
    pays.set(id, { status: 'approved', externalReference: donationId, amount: 1500, currency: 'ARS', ...over });
    return id;
  };
  const setPayment = (id, over) => pays.set(id, { ...pays.get(id), ...over });
  /** Cómo guarda la app un pago de más de esa donación: [sql, params]. */
  const extraRow = (rowId, paymentId, donationId) => [
    `INSERT INTO donaciones (id, user_id, project_id, ngo_id, monto, estado, moneda, external_payment_id, donacion_original_id)
     VALUES ($1,$2,'proj-1','ngo-1',1500,'completada','ARS',$3,$4)`, [rowId, maria.id, paymentId, donationId]];

  const webhook = async (type, dataId) => {
    const requestId = `req-${++reqSeq}`;
    const r = await fetch(`${baseUrl}/api/donaciones/webhook?type=${type}&data.id=${dataId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-signature': sign(dataId, requestId), 'x-request-id': requestId },
      body: JSON.stringify({ type, data: { id: dataId } }),
    });
    assert.equal(r.status, 200, `aviso ${type} ${dataId}`);
  };
  const notice = (paymentId) => webhook('payment', paymentId);
  const getDonation = async (id, query = '') => {
    const r = await fetch(`${baseUrl}/api/donaciones/${id}${query}`, { headers: { Authorization: `Bearer ${maria.token}` } });
    assert.equal(r.status, 200);
    return (await r.json()).donation;
  };

  const recaudado = async () => Number((await db.get(`SELECT recaudado FROM projects WHERE id='proj-1'`)).recaudado);
  /** Qué quedó registrado de esos pagos: { pago: estado }. Falla si un pago tiene más de una fila. */
  const registered = async (...paymentIds) => {
    const rows = await db.all('SELECT external_payment_id AS pago, estado FROM donaciones WHERE external_payment_id = ANY($1)', [paymentIds]);
    assert.equal(new Set(rows.map((r) => r.pago)).size, rows.length, `un pago con dos filas: ${JSON.stringify(rows)}`);
    return Object.fromEntries(rows.map((r) => [r.pago, r.estado]));
  };
  const ngoNotices = async (type) => (await db.all(
    'SELECT user_id, title, body, data FROM notifications WHERE type=$1 ORDER BY created_at, title', [type]));

  describe('acreditar', () => {
    test('los dos quedan registrados y suman, y la ONG se entera de que puede ser un pago doble', async () => {
      const id = await newDonation();
      const [first, second] = [newPayment(id), newPayment(id)];
      await notice(first);
      await notice(second);

      assert.equal(await recaudado(), 3000, 'la ONG cobró los dos');
      assert.deepEqual(await registered(first, second), { [first]: 'completada', [second]: 'completada' });
      const extra = await db.get('SELECT * FROM donaciones WHERE external_payment_id=$1', [second]);
      const original = await db.get('SELECT * FROM donaciones WHERE id=$1', [id]);
      assert.equal(original.external_payment_id, first);
      assert.equal(extra.donacion_original_id, id, 'la fila del segundo pago dice de qué donación es');
      assert.equal(original.donacion_original_id, null);
      for (const k of ['user_id', 'project_id', 'ngo_id', 'monto', 'moneda', 'external_id', 'external_status', 'cobrador_mp_user_id'])
        assert.equal(extra[k], original[k], k);

      const notices = await ngoNotices('donation_received');
      assert.deepEqual(notices.map((n) => n.title), ['Recibiste una donación', 'Posible pago doble']);
      assert.ok(notices.every((n) => n.user_id === 'user-ngo-1'));
      assert.match(notices[1].body, /1\.500/);
      assert.deepEqual(notices[1].data, { project_id: 'proj-1', donation_id: extra.id });
    });

    test('en cualquier orden y con cada aviso repetido, el resultado es el mismo', async () => {
      const orders = [[0, 1, 0, 1, 1, 0], [1, 0, 0, 1], [0, 0, 1, 1], [1, 1, 1, 0]];
      for (const order of orders) {
        const id = await newDonation();
        const two = [newPayment(id), newPayment(id)];
        for (const i of order) await notice(two[i]);
        assert.deepEqual(await registered(...two), { [two[0]]: 'completada', [two[1]]: 'completada' }, String(order));
      }
      assert.equal(await recaudado(), 3000 * orders.length);
      const titles = (await ngoNotices('donation_received')).map((n) => n.title);
      assert.equal(titles.filter((t) => t === 'Posible pago doble').length, orders.length, 'un aviso por pago, no por reintento');
      assert.equal(titles.length, 2 * orders.length);
    });

    test('tres pagos de la misma donación: tres filas y suman los tres', async () => {
      const id = await newDonation();
      const three = [newPayment(id), newPayment(id), newPayment(id)];
      for (const p of three) await notice(p);
      assert.deepEqual(Object.values(await registered(...three)), ['completada', 'completada', 'completada']);
      assert.equal(await recaudado(), 4500);
    });

    test('todos los avisos a la vez, sobre una donación pendiente: cada pago cuenta una sola vez', async () => {
      const id = await newDonation();
      const two = [newPayment(id), newPayment(id)];
      await Promise.all(Array.from({ length: 10 }, (_, i) => notice(two[i % 2])));
      assert.deepEqual(await registered(...two), { [two[0]]: 'completada', [two[1]]: 'completada' });
      assert.equal(await recaudado(), 3000);
      assert.equal((await ngoNotices('donation_received')).length, 2);
    });

    test('dos avisos del segundo pago a la vez: la base deja entrar a uno, y el otro no suma ni falla', async () => {
      const id = await newDonation();
      const [first, second] = [newPayment(id), newPayment(id)];
      await notice(first);
      // El primer aviso, a mitad de camino: ya insertó su fila y todavía no confirmó, así que el otro no la ve.
      const late = await whileRowLocked(db, ...extraRow('don-2p-a-la-vez', second, id), () => donaciones.applyPayment(second));
      assert.deepEqual(late, { result: 'already', donationId: id });
      assert.deepEqual(await registered(second), { [second]: 'completada' });
      assert.equal(await recaudado(), 1500, 'el que perdió no sumó (el que ganó, en este test, tampoco: se insertó a mano)');
    });

    test('dos avisos del segundo pago, uno apenas detrás del otro: el de atrás espera y no traba al primero', async () => {
      const id = await newDonation();
      const [first, second] = [newPayment(id), newPayment(id)];
      await notice(first);
      // El de adelante ya tomó la donación y todavía no guardó su pago.
      const late = await whileRowLocked(db, 'SELECT 1 FROM donaciones WHERE id=$1 FOR UPDATE', [id], () => donaciones.applyPayment(second),
        async (query) => {
          await query(...extraRow('don-2p-adelante', second, id));
          await query('COMMIT');
        });
      assert.deepEqual(late, { result: 'already', donationId: id });
      assert.deepEqual(await registered(first, second), { [first]: 'completada', [second]: 'completada' });
    });

    test('un segundo pago por otro monto o en otra moneda no se registra ni suma', async () => {
      const id = await newDonation();
      await notice(newPayment(id));
      for (const over of [{ amount: 1 }, { amount: 1501 }, { amount: null }, { currency: 'USD' }, { currency: null }]) {
        const bad = newPayment(id, over);
        await notice(bad);
        assert.deepEqual(await registered(bad), {}, JSON.stringify(over));
      }
      assert.equal(await recaudado(), 1500);
      assert.equal((await ngoNotices('donation_received')).length, 1);
    });

    test('un segundo pago sin aprobar (un cupón) no cambia nada; cuando se paga, suma', async () => {
      const id = await newDonation();
      const [card, coupon] = [newPayment(id), newPayment(id, { status: 'pending' })];
      await notice(card);
      await notice(coupon);
      assert.deepEqual(await registered(card, coupon), { [card]: 'completada' });
      assert.equal((await db.get('SELECT external_status FROM donaciones WHERE id=$1', [id])).external_status, 'approved');
      assert.equal(await recaudado(), 1500);
      setPayment(coupon, { status: 'approved' });
      await notice(coupon);
      assert.deepEqual(await registered(card, coupon), { [card]: 'completada', [coupon]: 'completada' });
      assert.equal(await recaudado(), 3000);
    });

    test('si la base falla a mitad, el segundo pago no queda a medias y el reintento lo acredita', async () => {
      const id = await newDonation();
      const [first, second] = [newPayment(id), newPayment(id)];
      await notice(first);
      const realTx = db.transaction;
      mock.method(db, 'transaction', (fn) => realTx.call(db, async (tx) => {
        const wrapped = Object.create(tx);
        wrapped.run = async (sql, params) => {
          if (/UPDATE projects SET recaudado/.test(sql)) throw new Error('falla simulada de la base');
          return tx.run(sql, params);
        };
        return fn(wrapped);
      }));
      try { await assert.rejects(donaciones.applyPayment(second), /falla simulada/); }
      finally { db.transaction.mock.restore(); }
      assert.deepEqual(await registered(second), {});
      assert.equal(await recaudado(), 1500);
      assert.equal((await donaciones.applyPayment(second)).result, 'credited_extra');
      assert.equal(await recaudado(), 3000);
    });

    test('una donación cuyo voluntariado se borró: el segundo pago se registra igual, sin sumar a ninguno', async () => {
      const id = await newDonation();
      const [first, second] = [newPayment(id), newPayment(id)];
      await notice(first);
      await db.run('UPDATE donaciones SET project_id=NULL WHERE id=$1', [id]);
      await db.run(`UPDATE projects SET recaudado=0 WHERE id='proj-1'`);
      await notice(second);
      assert.deepEqual(await registered(second), { [second]: 'completada' });
      assert.equal(await recaudado(), 0);
    });
  });

  describe('devolver', () => {
    const twoPaid = async () => {
      const id = await newDonation();
      const two = [newPayment(id), newPayment(id)];
      for (const p of two) await notice(p);
      assert.equal(await recaudado(), 3000);
      return { id, two };
    };

    test('devolver uno resta uno, y el otro sigue contando: el primero o el segundo, da igual', async () => {
      for (const [back, stays] of [[0, 1], [1, 0]]) {
        await db.run(`UPDATE projects SET recaudado=0 WHERE id='proj-1'`);
        await db.run(`DELETE FROM notifications WHERE type='donation_reversed'`);
        const { two } = await twoPaid();
        setPayment(two[back], { status: 'refunded' });
        await notice(two[back]);
        await notice(two[back]);   // el reintento no resta de nuevo
        await notice(two[stays]);  // y el aviso repetido del otro no cambia nada
        assert.deepEqual(await registered(...two), { [two[back]]: 'reembolsada', [two[stays]]: 'completada' });
        assert.equal(await recaudado(), 1500);
        const notices = await ngoNotices('donation_reversed');
        assert.equal(notices.length, 1);
        const reversedRow = await db.get('SELECT id FROM donaciones WHERE external_payment_id=$1', [two[back]]);
        assert.deepEqual(notices[0].data, { project_id: 'proj-1', donation_id: reversedRow.id });
      }
    });

    test('devolver los dos, también a la vez: queda en cero', async () => {
      for (const together of [false, true]) {
        await db.run(`UPDATE projects SET recaudado=0 WHERE id='proj-1'`);
        const { two } = await twoPaid();
        for (const p of two) setPayment(p, { status: 'refunded' });
        if (together) await Promise.all([...two, ...two].map(notice));
        else for (const p of two) await notice(p);
        assert.deepEqual(await registered(...two), { [two[0]]: 'reembolsada', [two[1]]: 'reembolsada' });
        assert.equal(await recaudado(), 0);
      }
    });

    test('se devuelve el primero antes de que llegue el aviso del segundo: el segundo cuenta, y no es un pago doble', async () => {
      const id = await newDonation();
      const [first, second] = [newPayment(id), newPayment(id)];
      await notice(first);
      setPayment(first, { status: 'refunded' });
      await notice(first);
      assert.equal(await recaudado(), 0);
      await notice(second);
      assert.deepEqual(await registered(first, second), { [first]: 'reembolsada', [second]: 'completada' });
      assert.equal(await recaudado(), 1500);
      assert.deepEqual((await ngoNotices('donation_received')).map((n) => n.title), ['Recibiste una donación', 'Recibiste una donación']);
    });

    test('si la devolución llega mientras el pago se está acreditando, espera y lo revierte', async () => {
      const id = await newDonation();
      const [first, second] = [newPayment(id), newPayment(id)];
      for (const [payment, credit] of [
        [first, [`UPDATE donaciones SET estado='completada', external_payment_id=$1, external_status='approved' WHERE id=$2`, [first, id]]],
        [second, extraRow('don-2p-devuelto', second, id)],
      ]) {
        setPayment(payment, { status: 'refunded' });
        const { result } = await whileRowLocked(db, ...credit, () => donaciones.applyPayment(payment), async (query) => {
          await query(`UPDATE projects SET recaudado = recaudado + 1500 WHERE id='proj-1'`);
          await query('COMMIT');
        });
        assert.equal(result, 'reversed');
        assert.deepEqual(await registered(payment), { [payment]: 'reembolsada' });
        assert.equal(await recaudado(), 0);
      }
    });

    test('un pago devuelto no vuelve a contar aunque llegue un aviso viejo que lo da por aprobado', async () => {
      const { two } = await twoPaid();
      for (const p of two) {
        setPayment(p, { status: 'refunded' });
        await notice(p);
        setPayment(p, { status: 'approved' });
        await notice(p);
      }
      assert.deepEqual(await registered(...two), { [two[0]]: 'reembolsada', [two[1]]: 'reembolsada' });
      assert.equal(await recaudado(), 0);
    });

    test('contracargo perdido de uno de los dos: resta solo ese', async () => {
      const { two } = await twoPaid();
      setPayment(two[1], { status: 'charged_back', statusDetail: 'settled' });
      chargebacks['9900'] = [two[1]];
      await webhook('topic_chargebacks_wh', '9900');
      assert.deepEqual(await registered(...two), { [two[0]]: 'completada', [two[1]]: 'reembolsada' });
      assert.equal(await recaudado(), 1500);
    });

    test('contracargo en disputa de uno de los dos: no resta nada', async () => {
      const { two } = await twoPaid();
      setPayment(two[0], { status: 'charged_back', statusDetail: 'in_process' });
      chargebacks['9901'] = [two[0]];
      await webhook('topic_chargebacks_wh', '9901');
      assert.deepEqual(await registered(...two), { [two[0]]: 'completada', [two[1]]: 'completada' });
      assert.equal(await recaudado(), 3000);
    });
  });

  // La vuelta del checkout es lo que acredita cuando el aviso no llega: tiene que servir también para el segundo pago.
  describe('la vuelta de Mercado Pago (GET /:id?payment_id=…)', () => {
    test('volver con el segundo pago lo registra aunque no llegue el aviso; volver a mirar no consulta de nuevo', async () => {
      const id = await newDonation();
      const [first, second] = [newPayment(id), newPayment(id)];
      assert.equal((await getDonation(id, `?payment_id=${first}`)).status, 'completed');
      assert.equal((await getDonation(id, `?payment_id=${second}`)).status, 'completed');
      assert.deepEqual(lookups, [first, second]);
      assert.deepEqual(await registered(first, second), { [first]: 'completada', [second]: 'completada' });
      assert.equal(await recaudado(), 3000);
      for (const p of [first, second]) await getDonation(id, `?payment_id=${p}`);
      assert.deepEqual(lookups, [first, second], 'ya registrados: no hay nada que preguntar');
    });

    test('el primero se devolvió y se vuelve con el segundo: dice que se pagó, no que no se cobró nada', async () => {
      const id = await newDonation();
      const [first, second] = [newPayment(id), newPayment(id)];
      await notice(first);
      setPayment(first, { status: 'refunded' });
      await notice(first);
      const d = await getDonation(id, `?payment_id=${second}`);
      assert.equal(d.status, 'completed');
      assert.equal(d.id, id);
      assert.equal((await getDonation(id, `?payment_id=${first}`)).status, 'refunded');
      assert.equal((await getDonation(id)).status, 'refunded', 'sin pago: el estado de la donación');
    });

    test('con el pago de otra donación (aunque sea propia) sigue mostrando esta', async () => {
      const mine = await newDonation();
      const other = await newDonation(2000);
      const otherPayment = newPayment(other, { amount: 2000 });
      await notice(otherPayment);
      const d = await getDonation(mine, `?payment_id=${otherPayment}`);
      assert.deepEqual([d.id, d.status, d.amount], [mine, 'pending', 1500]);
    });
  });

  // migrate.js no puede crear el índice único si la base ya tenía un pago en dos filas: avisa y la API anda sin él.
  describe('sin el índice único', () => {
    before(() => db.run('DROP INDEX idx_donaciones_pago'));

    test('un aviso repetido del segundo pago tampoco suma de nuevo', async () => {
      const id = await newDonation();
      const two = [newPayment(id), newPayment(id)];
      for (const i of [0, 1, 1, 0, 1]) await notice(two[i]);
      assert.deepEqual(await registered(...two), { [two[0]]: 'completada', [two[1]]: 'completada' });
      assert.equal(await recaudado(), 3000);
    });

    test('la devolución toca solo la donación de ese pago, no otra fila que tenga el mismo id', async () => {
      const id = await newDonation();
      const pago = newPayment(id);
      await notice(pago);
      const other = await newDonation();
      await db.run(`UPDATE donaciones SET estado='completada', external_payment_id=$1 WHERE id=$2`, [pago, other]);
      setPayment(pago, { status: 'refunded' });
      await notice(pago);
      const state = async (x) => (await db.get('SELECT estado FROM donaciones WHERE id=$1', [x])).estado;
      assert.deepEqual([await state(id), await state(other)], ['reembolsada', 'completada']);
      assert.equal(await recaudado(), 0);
    });
  });
});
