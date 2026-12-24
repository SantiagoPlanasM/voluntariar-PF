// test/integration/company-employees.test.js
//
// §355 (docs/PLAN_EQUIPOS.md, paso 3): los empleados de una empresa. La empresa invita por email a una cuenta de
// voluntario que ya existe (con un cargo opcional); la persona acepta o rechaza, y puede salir cuando quiera. La
// empresa ve la participación de sus empleados (voluntariados aprobados y horas que certificó la ONG) solo si
// aceptaron. Mismo molde que el equipo de la ONG (§294, routes/ngoTeam.js). Todavía no reserva cupos (paso 4).
// Avisan, en la app y una sola vez: sacar a alguien, a esa persona; rechazar o salir, a la empresa (quien rechaza, con el mail
// que escribió la empresa). Cancelar una invitación, a nadie.
const { test, describe, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { setupTestServer } = require('./helpers');
const { crossedRequests } = require('./crossed-requests');

describe('Empleados de la empresa (§355)', () => {
  let server, baseUrl, db, company, otherCompany, maria, juan, ngo1;

  const call = async (path, { token, method = 'GET', body } = {}) => {
    const r = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const login = async (email) => {
    const r = await call('/api/auth/login', { method: 'POST', body: { email, password: 'Password1' } });
    assert.equal(r.status, 200, `login ${email}`);
    return r.body.token;
  };
  const notifs = async (token) => (await call('/api/notifications', { token })).body.notifications;
  const row = (empresaId, userId) =>
    db.get('SELECT estado, cargo FROM empresa_voluntarios WHERE empresa_id=$1 AND user_id=$2', [empresaId, userId]);
  let empresaId, mariaRow;   // mariaRow: el id de su fila de empleada

  before(async () => {
    server = await setupTestServer({ seed: true });
    baseUrl = server.baseUrl;
    db = require('../../src/db');
    [company, maria, juan, ngo1] = await Promise.all(
      ['admin@techcorp.com', 'maria@example.com', 'juan@example.com', 'admin@sustentando.org'].map(login));
    const reg = await call('/api/auth/register', {
      method: 'POST', body: { name: 'Otra Empresa', email: 'otra@empresa.test', password: 'Password1', role: 'company' },
    });
    assert.ok(reg.status === 200 || reg.status === 201, JSON.stringify(reg.body));
    otherCompany = reg.body.token;
    empresaId = (await db.get(`SELECT id FROM empresas WHERE user_id='user-comp-1'`)).id;
    // María participó en proj-1 (Sustentando) con horas certificadas.
    await db.run(`UPDATE enrollments SET horas_realizadas=12 WHERE user_id='user-vol-1' AND project_id='proj-1'`);
  });
  after(async () => { if (server) await server.close(); });

  describe('invitar', () => {
    test('a una cuenta de voluntario: 201 invitada, con su cargo, y le llega el aviso', async () => {
      const r = await call('/api/empleados', { token: company, method: 'POST', body: { email: ' Maria@Example.com ', position: '  Analista  ' } });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      // Hasta que acepta, la empresa ve solo el mail que escribió: ni quién es, ni su nombre, ni su foto.
      assert.deepEqual(Object.keys(r.body.employee).sort(), ['created_at', 'email', 'id', 'position', 'status']);
      assert.deepEqual([r.body.employee.email, r.body.employee.status, r.body.employee.position], ['maria@example.com', 'invited', 'Analista']);
      mariaRow = r.body.employee.id;
      assert.deepEqual(await row(empresaId, 'user-vol-1'), { estado: 'invitado', cargo: 'Analista' });
      const n = (await notifs(maria)).find((x) => x.type === 'company_invite');
      assert.ok(n, 'aviso a María');
      assert.match(n.title, /TechCorp/);
      assert.equal(n.data.empresa_id, empresaId);
    });

    test('dos veces a la misma persona: 409 y no se duplica', async () => {
      const r = await call('/api/empleados', { token: company, method: 'POST', body: { email: 'maria@example.com' } });
      assert.equal(r.status, 409);
      const n = Number((await db.get(`SELECT COUNT(*) AS n FROM empresa_voluntarios WHERE user_id='user-vol-1'`)).n);
      assert.equal(n, 1);
    });

    test('errores: mail inválido, sin cuenta, cuenta que no es de voluntario, cargo demasiado largo', async () => {
      const casos = [
        [{ email: 'no-es-mail' }, 400, 'Email inválido'],
        [{ email: 'nadie@ninguna.test' }, 404, 'No hay ninguna cuenta con ese email. Pedile que se registre como voluntario.'],
        [{ email: 'admin@sustentando.org' }, 400, 'Solo se puede sumar como empleado una cuenta de voluntario'],
        [{ email: 'juan@example.com', position: 'x'.repeat(101) }, 400, 'El cargo puede tener hasta 100 caracteres'],
        [{ email: 'juan@example.com', position: 5 }, 400, 'El cargo tiene que ser un texto'],
      ];
      for (const [body, status, error] of casos) {
        const r = await call('/api/empleados', { token: company, method: 'POST', body });
        assert.deepEqual([r.status, r.body.error], [status, error], JSON.stringify(body));
      }
      assert.equal(await row(empresaId, 'user-vol-2'), undefined, 'Juan no quedó invitado');
    });

    test('solo una empresa: un voluntario o una ONG, 403; sin sesión, 401', async () => {
      for (const token of [maria, ngo1]) {
        assert.equal((await call('/api/empleados', { token, method: 'POST', body: { email: 'juan@example.com' } })).status, 403);
        assert.equal((await call('/api/empleados', { token })).status, 403);
      }
      assert.equal((await call('/api/empleados')).status, 401);
    });
  });

  describe('el voluntario', () => {
    test('ve sus invitaciones y empleos', async () => {
      const r = await call('/api/empleados/mias', { token: maria });
      assert.equal(r.status, 200);
      assert.deepEqual(r.body.employments, [{
        company_id: empresaId, company_name: 'TechCorp', company_logo: r.body.employments[0].company_logo,
        position: 'Analista', status: 'invited',
      }]);
      assert.deepEqual((await call('/api/empleados/mias', { token: juan })).body.employments, []);
    });

    test('una invitada: la empresa ve su mail y nada más, ni siquiera al cambiarle el cargo', async () => {
      const keys = ['created_at', 'email', 'id', 'position', 'status'];
      const { employees } = (await call('/api/empleados', { token: company })).body;
      const m = employees.find((e) => e.id === mariaRow);
      assert.deepEqual([m.status, m.email, Object.keys(m).sort()], ['invited', 'maria@example.com', keys]);
      const r = await call(`/api/empleados/${mariaRow}`, { token: company, method: 'PATCH', body: { position: 'Analista' } });
      assert.deepEqual([r.status, Object.keys(r.body.employee || {}).sort()], [200, keys]);
    });

    test('la invitación se maneja con su propio id, no con el de la persona', async () => {
      assert.equal((await call('/api/empleados/user-vol-1', { token: company, method: 'PATCH', body: { position: 'X' } })).status, 404);
      assert.equal((await call('/api/empleados/user-vol-1', { token: company, method: 'DELETE' })).status, 404);
      assert.deepEqual(await row(empresaId, 'user-vol-1'), { estado: 'invitado', cargo: 'Analista' });
    });

    test('acepta: queda activa, la empresa recibe un solo aviso aunque acepte dos veces', async () => {
      const a1 = await call(`/api/empleados/mias/${empresaId}/aceptar`, { token: maria, method: 'POST' });
      assert.equal(a1.status, 200, JSON.stringify(a1.body));
      assert.equal(a1.body.employment.status, 'active');
      const a2 = await call(`/api/empleados/mias/${empresaId}/aceptar`, { token: maria, method: 'POST' });
      assert.equal(a2.status, 200);
      const joined = (await notifs(company)).filter((x) => x.type === 'company_joined');
      assert.equal(joined.length, 1);
      assert.equal(joined[0].data.user_id, 'user-vol-1');
    });

    test('aceptar sin invitación: 404', async () => {
      assert.equal((await call(`/api/empleados/mias/${empresaId}/aceptar`, { token: juan, method: 'POST' })).status, 404);
    });

    test('solo un voluntario: la empresa o una ONG, 403', async () => {
      for (const token of [company, ngo1]) assert.equal((await call('/api/empleados/mias', { token })).status, 403);
    });
  });

  describe('la empresa ve a sus empleados', () => {
    test('activa: quién es, sus voluntariados aprobados con las horas certificadas, y el total', async () => {
      const { employees } = (await call('/api/empleados', { token: company })).body;
      const m = employees.find((e) => e.id === mariaRow);
      assert.deepEqual([m.status, m.user_id, m.email, typeof m.name], ['active', 'user-vol-1', 'maria@example.com', 'string']);
      assert.ok('avatar' in m);
      assert.equal(m.total_hours, 12);
      const byProject = Object.fromEntries(m.participations.map((p) => [p.project_id, p]));
      assert.deepEqual(Object.keys(byProject).sort(), ['proj-1', 'proj-7'], 'solo las aprobadas');
      assert.deepEqual(byProject['proj-1'], { project_id: 'proj-1', title: byProject['proj-1'].title, ngo_name: 'Sustentando', hours: 12 });
      assert.strictEqual(byProject['proj-7'].hours, 0);
    });

    test('otra empresa no la ve, ni puede cambiarla ni sacarla (404)', async () => {
      assert.deepEqual((await call('/api/empleados', { token: otherCompany })).body.employees, []);
      assert.equal((await call(`/api/empleados/${mariaRow}`, { token: otherCompany, method: 'PATCH', body: { position: 'X' } })).status, 404);
      assert.equal((await call(`/api/empleados/${mariaRow}`, { token: otherCompany, method: 'DELETE' })).status, 404);
      assert.deepEqual(await row(empresaId, 'user-vol-1'), { estado: 'activo', cargo: 'Analista' });
    });

    test('cambiar el cargo (vacío lo borra); con un cargo inválido, 400', async () => {
      const r = await call(`/api/empleados/${mariaRow}`, { token: company, method: 'PATCH', body: { position: 'Líder de equipo' } });
      assert.deepEqual([r.status, r.body.employee?.position], [200, 'Líder de equipo']);
      const bad = await call(`/api/empleados/${mariaRow}`, { token: company, method: 'PATCH', body: { position: ['x'] } });
      assert.deepEqual([bad.status, bad.body.error], [400, 'El cargo tiene que ser un texto']);
      const empty = await call(`/api/empleados/${mariaRow}`, { token: company, method: 'PATCH', body: { position: '   ' } });
      assert.deepEqual([empty.status, empty.body.employee?.position], [200, null]);
    });
  });

  describe('salir y sacar', () => {
    test('el voluntario rechaza o sale; la segunda vez, 404', async () => {
      await call('/api/empleados', { token: company, method: 'POST', body: { email: 'juan@example.com' } });
      const r = await call(`/api/empleados/mias/${empresaId}`, { token: juan, method: 'DELETE' });
      assert.deepEqual([r.status, r.body], [200, { removed: true }]);
      assert.equal(await row(empresaId, 'user-vol-2'), undefined);
      assert.equal((await call(`/api/empleados/mias/${empresaId}`, { token: juan, method: 'DELETE' })).status, 404);
    });

    test('la empresa la saca; la segunda vez, 404', async () => {
      const r = await call(`/api/empleados/${mariaRow}`, { token: company, method: 'DELETE' });
      assert.deepEqual([r.status, r.body], [200, { removed: true }]);
      assert.equal(await row(empresaId, 'user-vol-1'), undefined);
      assert.equal((await call(`/api/empleados/${mariaRow}`, { token: company, method: 'DELETE' })).status, 404);
    });
  });

  describe('los avisos de los cambios', () => {
    const TYPES = ['company_removed', 'company_declined', 'company_left'];
    const ID = 'empleada-de-los-avisos';
    /** María, empleada o invitada de TechCorp. */
    const employee = (estado) => db.run(
      `INSERT INTO empresa_voluntarios (id, empresa_id, user_id, cargo, estado) VALUES ($1,$2,'user-vol-1','Analista',$3)`, [ID, empresaId, estado]);
    /** Todos los avisos de cambios que hay, con a quién le llegó cada uno. */
    const notices = () => db.all('SELECT user_id, type, title, body, data FROM notifications WHERE type = ANY($1)', [TYPES]);
    const notice = (user_id, type, title, body, who) => ({ user_id, type, title, body, data: { empresa_id: empresaId, ...who } });
    const remove = (token = company) => call(`/api/empleados/${ID}`, { token, method: 'DELETE' });
    const leave = () => call(`/api/empleados/mias/${empresaId}`, { token: maria, method: 'DELETE' });

    beforeEach(async () => {
      await db.run('DELETE FROM empresa_voluntarios');
      await db.run('DELETE FROM notifications WHERE type = ANY($1)', [TYPES]);
    });

    test('sacar a alguien le avisa a esa persona', async () => {
      await employee('activo');
      assert.equal((await remove()).status, 200);
      assert.deepEqual(await notices(), [notice('user-vol-1', 'company_removed', 'TechCorp te sacó de su lista de empleados',
        'La empresa ya no ve en qué voluntariados participás ni tus horas.')]);
    });

    test('cancelar una invitación sin aceptar no avisa a nadie', async () => {
      await employee('invitado');
      assert.equal((await remove()).status, 200);
      assert.deepEqual(await notices(), []);
    });

    test('rechazar la invitación le avisa a la empresa, con el mail que escribió y sin decir quién es', async () => {
      await employee('invitado');
      assert.equal((await leave()).status, 200);
      assert.deepEqual(await notices(), [notice('user-comp-1', 'company_declined', 'maria@example.com rechazó la invitación de TechCorp',
        'Ya no aparece en tu lista de empleados.')]);
    });

    test('salir le avisa a la empresa, con su nombre', async () => {
      await employee('activo');
      assert.equal((await leave()).status, 200);
      const { name } = await db.get(`SELECT name FROM users WHERE id='user-vol-1'`);
      assert.deepEqual(await notices(), [notice('user-comp-1', 'company_left', `${name} salió de tu lista de empleados`,
        'Ya no ves en qué voluntariados participa ni sus horas.', { user_id: 'user-vol-1' })]);
    });

    test('lo que no se hizo no avisa: otra empresa que la quiere sacar', async () => {
      await employee('activo');
      assert.equal((await remove(otherCompany)).status, 404);
      assert.deepEqual(await notices(), []);
    });

    describe('dos pedidos juntos avisan una sola vez', () => {
      let cross;
      beforeEach(async () => { cross = crossedRequests(db); await cross.open(); });
      afterEach(() => cross.close());

      for (const [name, estado, request, type] of [
        ['sacar', 'activo', () => remove(), 'company_removed'],
        ['rechazar', 'invitado', leave, 'company_declined'],
        ['salir', 'activo', leave, 'company_left'],
      ]) {
        test(name, async () => {
          await employee(estado);
          await cross.hold('SELECT 1 FROM empresa_voluntarios WHERE id=$1 FOR UPDATE', [ID]);
          const answers = [request(), request()];
          await cross.untilWaiting(2);
          await cross.release();
          assert.deepEqual((await Promise.all(answers)).map((r) => r.status).sort((a, b) => a - b), [200, 404]);
          assert.deepEqual((await notices()).map((x) => x.type), [type]);
        });
      }
    });
  });
});
