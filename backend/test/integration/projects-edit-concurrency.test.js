// test/integration/projects-edit-concurrency.test.js
//
// Editar un voluntariado (PUT /api/projects/:id) a la vez que otro pedido cambia la misma fila: "Sumar un cupo", cancelarlo
// u otra edición. Lo que la edición no trae sale de la fila ya bloqueada, así que ninguno pisa el cambio del otro. Si lo
// borran, lo dice.
const { test, describe, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const { setupTestServer } = require('./helpers');
const { whileRowLocked } = require('./crossed-requests');

describe('PUT /api/projects/:id a la vez que otro cambio', () => {
  let server, db, token;

  const call = (path, { method = 'GET', body } = {}) => fetch(`${server.baseUrl}${path}`, {
    method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
  const put = (id, body) => call(`/api/projects/${id}`, { method: 'PUT', body });
  const row = (id) => db.get(`SELECT titulo, status, cupos, fecha_inicio, hora_inicio FROM projects WHERE id=$1`, [id]);
  const create = async (extra = {}) => {
    const r = await call('/api/projects', { method: 'POST', body: {
      title: 'Merienda en el centro vecinal', description: 'Preparamos y servimos la merienda', location: 'Córdoba',
      type: 'fugaz', duration: '1 jornada', volunteers_needed: 5, ...extra } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body.project.id;
  };

  before(async () => {
    server = await setupTestServer({ seed: true });
    db = require('../../src/db');
    const l = await call('/api/auth/login', { method: 'POST', body: { email: 'admin@sustentando.org', password: 'Password1' } });
    assert.equal(l.status, 200);
    token = l.body.token;
  });
  after(async () => { if (server) await server.close(); });

  test('el cupo que se suma mientras se edita el título no se pierde', async () => {
    const id = await create();
    const r = await whileRowLocked(db, 'UPDATE projects SET cupos = cupos + 1 WHERE id=$1', [id],
      () => put(id, { title: 'Merienda de los sábados' }));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.project.volunteers_needed, 6, 'la respuesta ya trae el cupo sumado');
    const p = await row(id);
    assert.deepEqual([p.titulo, p.cupos], ['Merienda de los sábados', 6]);
  });

  test('si lo cancelan mientras se edita el título, sigue cancelado', async () => {
    const id = await create();
    const r = await whileRowLocked(db, "UPDATE projects SET status='cancelled' WHERE id=$1", [id],
      () => put(id, { title: 'Merienda de los domingos' }));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const p = await row(id);
    assert.deepEqual([p.titulo, p.status], ['Merienda de los domingos', 'cancelled']);
  });

  test('se valida contra lo que quedó guardado: sin la fecha, la hora de inicio da 400', async () => {
    const id = await create({ start_date: '2027-05-10' });
    const r = await whileRowLocked(db, 'UPDATE projects SET fecha_inicio=NULL WHERE id=$1', [id],
      () => put(id, { start_time: '10:00' }));
    assert.deepEqual([r.status, r.body.error], [400, 'La hora necesita una fecha de inicio']);
    const p = await row(id);
    assert.deepEqual([p.fecha_inicio, p.hora_inicio], [null, null], 'no se guardó nada');
  });

  test('bajar la capacidad cuenta a los que se aprobaron en el medio', async () => {
    const id = await create();
    const r = await whileRowLocked(db, 'UPDATE projects SET cupos_ocupados = 3 WHERE id=$1', [id],
      () => put(id, { volunteers_needed: 2 }));
    assert.deepEqual([r.status, r.body.error], [400, 'No podés bajar la capacidad a 2: ya hay 3 voluntarios aprobados.']);
    assert.equal((await row(id)).cupos, 5);
  });

  test('si lo borran justo después de guardar, dice que ya no está', async () => {
    const id = await create();
    const save = db.transaction;
    mock.method(db, 'transaction', async (work) => {
      const result = await save.call(db, work);
      await db.run('DELETE FROM projects WHERE id=$1', [id]);
      return result;
    }, { times: 1 });
    const r = await put(id, { title: 'Merienda de los lunes' });
    assert.deepEqual([r.status, r.body.error], [404, 'Proyecto no encontrado o sin permiso']);
  });

  test('veinte vueltas de editar y sumar un cupo a la vez: no se pierde ninguno', async () => {
    const id = await create();
    for (let i = 1; i <= 20; i++) {
      const rs = await Promise.all([
        put(id, { title: `Merienda número ${i}` }),
        call(`/api/projects/${id}/slots`, { method: 'POST', body: {} }),
      ]);
      assert.deepEqual(rs.map((r) => r.status), [200, 200], `vuelta ${i}`);
    }
    const p = await row(id);
    assert.deepEqual([p.titulo, p.cupos], ['Merienda número 20', 25]);
  });
});
