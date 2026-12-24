// test/integration/ngo-team.test.js — el equipo de la ONG: invitación, aceptación y panel (§294, docs/PLAN_EQUIPOS.md).
//
// Dueño (cuenta ngo):  GET/POST /api/equipo/miembros, PATCH/DELETE /api/equipo/miembros/:id (el id de la membresía).
// Voluntario:          GET /api/equipo/mias, POST /api/equipo/mias/:ngoId/aceptar, DELETE /api/equipo/mias/:ngoId.
// Miembro activo:      GET /api/equipo/:ngoId/panel.
// Criterio:
//   - se invita por email a una cuenta de VOLUNTARIO que ya existe (si no hay cuenta: 404; ONG o empresa: 400);
//   - la persona invitada recibe una notificación ('team_invite') y no ve nada hasta aceptar;
//   - hasta que acepta, el dueño ve solo el mail que escribió: ni quién es, ni su nombre, ni su foto;
//   - aceptar es idempotente y avisa al dueño; rechazar o salir borra la membresía;
//   - avisan, en la app y una sola vez: sacar a alguien o cambiarle el rol, a esa persona; rechazar o salir, al dueño (quien
//     rechaza, con el mail que escribió el dueño: su nombre se ve recién al aceptar). Cancelar una invitación, a nadie;
//   - el panel lo ven los miembros activos: el coordinador con las postulaciones pendientes, el comunicador sin ellas.
// Seed: ngo-1 (Sustentando, admin@sustentando.org); ngo-4 (TechSocial, admin@techsocial.org); maria@example.com es
// voluntaria; proj-1 es de ngo-1.
const { test, describe, before, after, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { setupTestServer } = require('./helpers');
const { crossedRequests } = require('./crossed-requests');

describe('Equipo de la ONG', () => {
  let server, baseUrl, db, owner, otherOwner, company, n = 0;

  before(async () => {
    server = await setupTestServer({ seed: true });
    baseUrl = server.baseUrl;
    db = require('../../src/db');
    owner = await login('admin@sustentando.org');
    otherOwner = await login('admin@techsocial.org');
    const c = await call('POST', '/api/auth/register', { name: 'Empresa Equipo', email: `emp-eq-${Date.now()}@example.com`, password: 'Password1', role: 'company' });
    company = { token: c.body.token, email: c.body.user.email };
  });
  after(async () => { if (server) await server.close(); });

  async function call(method, path, body, token) {
    const r = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  }
  async function login(email) {
    const r = await call('POST', '/api/auth/login', { email, password: 'Password1' });
    return { token: r.body.token, id: r.body.user.id, email };
  }
  // Directo en la base: el registro tiene un límite de 20 por hora por IP (§103) y este archivo crea más.
  const PASSWORD_HASH = require('bcryptjs').hashSync('Password1', 4);
  async function volunteer() {
    n += 1;
    const email = `equipo-${n}-${Date.now()}@example.com`;
    await db.run(`INSERT INTO users (id, name, email, password, role) VALUES ($1,$2,$3,$4,'volunteer')`,
      [require('node:crypto').randomUUID(), `Miembro ${n}`, email, PASSWORD_HASH]);
    return login(email);
  }
  const invite = (who, email, role = 'coordinator') => call('POST', '/api/equipo/miembros', { email, role }, who.token);
  const accept = (v, ngoId = 'ngo-1') => call('POST', `/api/equipo/mias/${ngoId}/aceptar`, undefined, v.token);
  const row = (userId, ngoId = 'ngo-1') => db.get('SELECT rol, estado FROM ngo_miembros WHERE ngo_id=$1 AND user_id=$2', [ngoId, userId]);
  const members = async (who) => (await call('GET', '/api/equipo/miembros', undefined, who.token)).body.members;
  const INVITED_KEYS = ['created_at', 'email', 'id', 'role', 'status'];

  test('invitar: queda invitada, le llega el aviso y aparece en la lista del dueño', async () => {
    const v = await volunteer();
    const r = await invite(owner, `  ${v.email.toUpperCase()} `);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.deepEqual(Object.keys(r.body.member).sort(), INVITED_KEYS);
    assert.deepEqual([r.body.member.email, r.body.member.role, r.body.member.status], [v.email, 'coordinator', 'invited']);
    assert.deepEqual(await row(v.id), { rol: 'coordinador', estado: 'invitado' });
    const notif = await db.get(`SELECT type, body, data FROM notifications WHERE user_id=$1 AND type='team_invite'`, [v.id]);
    assert.ok(notif, 'le llegó la invitación');
    // §302: el rol con su nombre visible y dónde se acepta ahora (antes "Rol: coordinador" y "Configuración → Equipos").
    assert.equal(notif.body, 'Rol: Coordinación. Aceptala o rechazala desde tu Inicio o desde Equipos en tu perfil.');
    assert.deepEqual((await members(owner)).find((x) => x.id === r.body.member.id), r.body.member, 'la lista dice lo mismo');
  });

  test('el dueño ve quién es recién cuando la persona acepta', async () => {
    const v = await volunteer();
    await db.run(`UPDATE users SET avatar='https://ejemplo.test/foto.jpg' WHERE id=$1`, [v.id]);
    const { member: { id } } = (await invite(owner, v.email)).body;
    const changed = await call('PATCH', `/api/equipo/miembros/${id}`, { role: 'communicator' }, owner.token);
    assert.deepEqual([changed.status, Object.keys(changed.body.member || {}).sort()], [200, INVITED_KEYS], 'tampoco al cambiarle el rol');
    await accept(v);
    const m = (await members(owner)).find((x) => x.id === id);
    assert.deepEqual([m.user_id, m.name, m.avatar, m.email, m.role, m.status],
      [v.id, `Miembro ${n}`, 'https://ejemplo.test/foto.jpg', v.email, 'communicator', 'active']);
  });

  test('el rol se cambia y la invitación se cancela con el id de la membresía, no con el de la persona', async () => {
    const v = await volunteer();
    const { member: { id } } = (await invite(owner, v.email)).body;
    assert.equal((await call('PATCH', `/api/equipo/miembros/${v.id}`, { role: 'communicator' }, owner.token)).status, 404);
    assert.equal((await call('DELETE', `/api/equipo/miembros/${v.id}`, undefined, owner.token)).status, 404);
    assert.deepEqual(await row(v.id), { rol: 'coordinador', estado: 'invitado' });
    assert.equal((await call('DELETE', `/api/equipo/miembros/${id}`, undefined, owner.token)).status, 200);
    assert.equal(await row(v.id), undefined);
  });

  test('invitar: email sin cuenta → 404; ONG o empresa → 400; rol inventado o email inválido → 400; repetida → 409', async () => {
    assert.equal((await invite(owner, 'nadie-por-aca@example.com')).status, 404);
    assert.equal((await invite(owner, otherOwner.email)).status, 400);
    assert.equal((await invite(owner, company.email)).status, 400);
    const v = await volunteer();
    assert.equal((await invite(owner, v.email, 'admin')).status, 400);
    assert.equal((await invite(owner, 'no-es-un-email')).status, 400);
    assert.equal((await invite(owner, v.email)).status, 201);
    const again = await invite(owner, v.email, 'communicator');
    assert.equal(again.status, 409);
    assert.deepEqual(await row(v.id), { rol: 'coordinador', estado: 'invitado' }, 'la repetida no cambia nada');
  });

  test('solo una cuenta ONG gestiona su equipo', async () => {
    const v = await volunteer();
    assert.equal((await call('GET', '/api/equipo/miembros', undefined, v.token)).status, 403);
    assert.equal((await invite(v, (await volunteer()).email)).status, 403);
    assert.equal((await call('GET', '/api/equipo/miembros')).status, 401);
  });

  test('la invitada ve la invitación, la acepta (dos veces da lo mismo) y el dueño recibe el aviso', async () => {
    const v = await volunteer();
    await invite(owner, v.email, 'communicator');
    const invitation = await db.get(`SELECT body FROM notifications WHERE user_id=$1 AND type='team_invite'`, [v.id]);
    assert.match(invitation.body, /^Rol: Comunicación\. /);
    const mine = (await call('GET', '/api/equipo/mias', undefined, v.token)).body.memberships;
    assert.equal(mine.length, 1);
    assert.deepEqual({ ngo_id: mine[0].ngo_id, role: mine[0].role, status: mine[0].status }, { ngo_id: 'ngo-1', role: 'communicator', status: 'invited' });
    assert.ok(mine[0].ngo_name);
    const a = await accept(v);
    assert.equal(a.status, 200, JSON.stringify(a.body));
    assert.equal(a.body.membership.status, 'active');
    assert.equal((await accept(v)).status, 200);
    assert.deepEqual(await row(v.id), { rol: 'comunicador', estado: 'activo' });
    const notif = await db.all(`SELECT title, body FROM notifications WHERE user_id=$1 AND type='team_joined' AND CAST(data AS TEXT) LIKE $2`, [owner.id, `%${v.id}%`]);
    assert.deepEqual(notif, [{ title: `Miembro ${n} se sumó a tu equipo`, body: 'Rol: Comunicación.' }], 'un solo aviso al dueño aunque acepte dos veces');
  });

  test('aceptar sin invitación → 404; rechazar borra la invitación; salir borra la membresía', async () => {
    const v = await volunteer();
    assert.equal((await accept(v)).status, 404);
    await invite(owner, v.email);
    assert.equal((await call('DELETE', '/api/equipo/mias/ngo-1', undefined, v.token)).status, 200);
    assert.equal(await row(v.id), undefined);
    assert.equal((await call('DELETE', '/api/equipo/mias/ngo-1', undefined, v.token)).status, 404);
    await invite(owner, v.email);
    await accept(v);
    assert.equal((await call('DELETE', '/api/equipo/mias/ngo-1', undefined, v.token)).status, 200);
    assert.equal(await row(v.id), undefined);
  });

  test('el dueño cambia el rol y saca a alguien; no puede tocar miembros de otra ONG', async () => {
    const v = await volunteer();
    const { member: { id } } = (await invite(owner, v.email)).body;
    await accept(v);
    const ch = await call('PATCH', `/api/equipo/miembros/${id}`, { role: 'communicator' }, owner.token);
    assert.equal(ch.status, 200, JSON.stringify(ch.body));
    assert.equal(ch.body.member.role, 'communicator');
    assert.equal((await call('PATCH', `/api/equipo/miembros/${id}`, { role: 'jefe' }, owner.token)).status, 400);
    assert.equal((await call('PATCH', `/api/equipo/miembros/${id}`, { role: 'coordinator' }, otherOwner.token)).status, 404);
    assert.equal((await call('DELETE', `/api/equipo/miembros/${id}`, undefined, otherOwner.token)).status, 404);
    assert.deepEqual(await row(v.id), { rol: 'comunicador', estado: 'activo' }, 'la otra ONG no cambió nada');
    assert.equal((await call('DELETE', `/api/equipo/miembros/${id}`, undefined, owner.token)).status, 200);
    assert.equal(await row(v.id), undefined);
  });

  test('un rol que no está en la lista: 400 al invitar y al cambiarlo, y no queda nada', async () => {
    const [v, other] = [await volunteer(), await volunteer()];
    const { member: { id } } = (await invite(owner, v.email)).body;
    for (const role of ['jefe', 'constructor', '__proto__', '', null, ['coordinator'], { toString: 1 }]) {
      for (const r of [await invite(owner, other.email, role), await call('PATCH', `/api/equipo/miembros/${id}`, { role }, owner.token)]) {
        assert.deepEqual([r.status, r.body.error], [400, 'El rol tiene que ser coordinator o communicator'], JSON.stringify(role));
      }
    }
    assert.deepEqual([await row(other.id), await row(v.id)], [undefined, { rol: 'coordinador', estado: 'invitado' }]);
  });

  test('se puede estar en dos ONG con roles distintos', async () => {
    const v = await volunteer();
    await invite(owner, v.email, 'coordinator');
    await invite(otherOwner, v.email, 'communicator');
    await accept(v, 'ngo-1');
    await accept(v, 'ngo-4');
    const mine = (await call('GET', '/api/equipo/mias', undefined, v.token)).body.memberships;
    assert.deepEqual(mine.map((m) => [m.ngo_id, m.role, m.status]).sort(), [['ngo-1', 'coordinator', 'active'], ['ngo-4', 'communicator', 'active']]);
  });

  test('panel: el coordinador ve proyectos y pendientes; el comunicador, solo proyectos; invitado u otro, 403', async () => {
    const coord = await volunteer();
    const com = await volunteer();
    const inv = await volunteer();
    await invite(owner, coord.email, 'coordinator'); await accept(coord);
    await invite(owner, com.email, 'communicator'); await accept(com);
    await invite(owner, inv.email, 'coordinator');
    const pc = await call('GET', '/api/equipo/ngo-1/panel', undefined, coord.token);
    assert.equal(pc.status, 200, JSON.stringify(pc.body));
    assert.equal(pc.body.role, 'coordinator');
    assert.equal(pc.body.ngo.id, 'ngo-1');
    assert.ok(pc.body.projects.some((p) => p.id === 'proj-1'));
    assert.ok(pc.body.projects.every((p) => typeof p.pending === 'number'));
    assert.ok(Array.isArray(pc.body.pending_enrollments));
    const pm = await call('GET', '/api/equipo/ngo-1/panel', undefined, com.token);
    assert.equal(pm.status, 200);
    assert.equal(pm.body.role, 'communicator');
    assert.equal(pm.body.pending_enrollments, undefined, 'el comunicador no ve postulaciones');
    assert.equal((await call('GET', '/api/equipo/ngo-1/panel', undefined, inv.token)).status, 403);
    assert.equal((await call('GET', '/api/equipo/ngo-4/panel', undefined, coord.token)).status, 403);
  });

  describe('los avisos de los cambios', () => {
    const TYPES = ['team_removed', 'team_role_changed', 'team_declined', 'team_left'];
    let v, id;   // la persona del test y su fila en el equipo de Sustentando

    /** Directo en la base: invitar tiene un tope de 20 por hora. */
    const inTeam = async (estado) => {
      v = await volunteer();
      id = randomUUID();
      await db.run(`INSERT INTO ngo_miembros (id, ngo_id, user_id, rol, estado) VALUES ($1,'ngo-1',$2,'coordinador',$3)`, [id, v.id, estado]);
    };
    /** Todos los avisos de cambios que hay, con a quién le llegó cada uno. */
    const notices = () => db.all('SELECT user_id, type, title, body, data FROM notifications WHERE type = ANY($1)', [TYPES]);
    const notice = (user_id, type, title, body, who) => ({ user_id, type, title, body, data: { ngo_id: 'ngo-1', ...who } });
    const remove = (who = owner) => call('DELETE', `/api/equipo/miembros/${id}`, undefined, who.token);
    const setRole = (role, who = owner) => call('PATCH', `/api/equipo/miembros/${id}`, { role }, who.token);
    const leave = () => call('DELETE', '/api/equipo/mias/ngo-1', undefined, v.token);

    beforeEach(() => db.run('DELETE FROM notifications WHERE type = ANY($1)', [TYPES]));

    test('sacar a alguien le avisa a esa persona', async () => {
      await inTeam('activo');
      assert.equal((await remove()).status, 200);
      assert.deepEqual(await notices(), [notice(v.id, 'team_removed', 'Sustentando te sacó de su equipo', 'Ya no podés entrar a su panel.')]);
    });

    test('cambiar el rol le avisa a esa persona; elegir el que ya tenía, no', async () => {
      await inTeam('activo');
      for (let i = 0; i < 2; i++) {
        const r = await setRole('communicator');
        assert.deepEqual([r.status, r.body.member?.role], [200, 'communicator']);
        assert.deepEqual(await notices(), [notice(v.id, 'team_role_changed', 'Sustentando cambió tu rol en el equipo', 'Ahora tu rol es Comunicación.')]);
      }
    });

    test('con la invitación sin aceptar, ni cambiarle el rol ni cancelarla avisa', async () => {
      await inTeam('invitado');
      assert.equal((await setRole('communicator')).status, 200);
      assert.deepEqual(await row(v.id), { rol: 'comunicador', estado: 'invitado' });
      assert.equal((await remove()).status, 200);
      assert.deepEqual(await notices(), []);
    });

    test('rechazar la invitación le avisa al dueño, con el mail que escribió y sin decir quién es', async () => {
      await inTeam('invitado');
      assert.equal((await leave()).status, 200);
      assert.deepEqual(await notices(), [notice(owner.id, 'team_declined', `${v.email} rechazó la invitación a tu equipo`, 'Rol: Coordinación.')]);
    });

    test('salir del equipo le avisa al dueño, con su nombre', async () => {
      await inTeam('activo');
      assert.equal((await leave()).status, 200);
      assert.deepEqual(await notices(), [notice(owner.id, 'team_left', `Miembro ${n} salió de tu equipo`, 'Rol: Coordinación.', { user_id: v.id })]);
    });

    test('lo que no se hizo no avisa: otra ONG que la quiere sacar o cambiarle el rol', async () => {
      await inTeam('activo');
      assert.deepEqual([(await remove(otherOwner)).status, (await setRole('communicator', otherOwner)).status], [404, 404]);
      assert.deepEqual(await notices(), []);
    });

    test('si el aviso no se puede guardar, el cambio queda hecho igual', async () => {
      await inTeam('activo');
      const run = db.run;
      const failing = mock.method(db, 'run', async (sql, params) => {
        if (sql.includes('INSERT INTO notifications')) throw new Error('la base no guardó el aviso');
        return run.call(db, sql, params);
      });
      try {
        assert.equal((await setRole('communicator')).status, 200);
        assert.equal((await leave()).status, 200);
      } finally { failing.mock.restore(); }
      assert.deepEqual([await row(v.id), await notices()], [undefined, []]);
    });

    describe('dos pedidos juntos avisan una sola vez', () => {
      let cross;
      beforeEach(async () => { cross = crossedRequests(db); await cross.open(); });
      afterEach(() => cross.close());

      for (const [name, estado, request, statuses, type] of [
        ['sacar', 'activo', () => remove(), [200, 404], 'team_removed'],
        ['cambiar el rol', 'activo', () => setRole('communicator'), [200, 200], 'team_role_changed'],
        ['rechazar', 'invitado', () => leave(), [200, 404], 'team_declined'],
        ['salir', 'activo', () => leave(), [200, 404], 'team_left'],
      ]) {
        test(name, async () => {
          await inTeam(estado);
          await cross.hold('SELECT 1 FROM ngo_miembros WHERE id=$1 FOR UPDATE', [id]);
          const answers = [request(), request()];
          await cross.untilWaiting(2);
          await cross.release();
          assert.deepEqual((await Promise.all(answers)).map((r) => r.status).sort((a, b) => a - b), statuses);
          assert.deepEqual((await notices()).map((x) => x.type), [type]);
        });
      }
    });
  });
});
