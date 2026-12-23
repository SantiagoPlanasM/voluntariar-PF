// test/integration/role-slots.test.js
//
// §360: cupos por rol (decisiones del usuario del 01/12/2026).
//   1. Al postularse se puede elegir un rol del voluntariado o ninguno ("Donde haga falta").
//   2. La ONG (dueña o coordinación) asigna, cambia o saca el rol de una postulación pendiente o aprobada.
//   3. Con roles, el cupo total es la suma de los lugares de cada rol (se calcula al guardar).
//   4. Rol lleno: no se aprueba ni se asigna a alguien aprobado a un rol con tantos aprobados como lugares. Invariante por
//      rol (aprobados del rol <= cantidad) además de la del total, también con pedidos simultáneos.
//   5. "Sumar un cupo": +1 al rol y +1 al total (o +1 al total si no hay roles), atómico.
//   6. "Recibir postulaciones aunque esté completo" (apagado por defecto): prendido, se puede postular con el
//      voluntariado o el rol completos (queda pendiente).
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { setupTestServer } = require('./helpers');

describe('Cupos por rol (§360)', () => {
  let server, baseUrl, db;
  let ngo1, ngo2, sofia;   // Sustentando, Green Córdoba y Sofía (coordinadora activa de Sustentando en el seed)
  const vol = [];          // voluntarios nuevos (tokens)

  const call = (path, { token, method = 'GET', body } = {}) =>
    fetch(`${baseUrl}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));

  const login = async (email) => {
    const r = await call('/api/auth/login', { method: 'POST', body: { email, password: 'Password1' } });
    assert.equal(r.status, 200, `login ${email}`);
    return r.body.token;
  };

  let seq = 0;
  /** Crea un voluntariado de Sustentando. `roles`: lo que va en roles_needed. */
  const mkProject = async (roles, extra = {}) => {
    seq += 1;
    const r = await call('/api/projects', {
      token: ngo1, method: 'POST',
      body: {
        title: `Roles ${seq}`, description: 'Voluntariado de prueba de cupos por rol', location: 'Córdoba',
        type: 'fugaz', duration: '1 día', volunteers_needed: 5, ...(roles ? { roles_needed: roles } : {}), ...extra,
      },
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body.project;
  };
  const detail = async (id, token) => (await call(`/api/projects/${id}`, { token })).body.project;
  const roleOf = (project, name) => project.roles.find((r) => r.name === name);
  const enroll = (token, project_id, role_id) =>
    call('/api/enrollments', { token, method: 'POST', body: { project_id, ...(role_id === undefined ? {} : { role_id }) } });
  const decide = (id, status, token = ngo1) => call(`/api/enrollments/${id}`, { token, method: 'PATCH', body: { status } });
  const setRole = (id, role_id, token = ngo1) => call(`/api/enrollments/${id}/role`, { token, method: 'PATCH', body: { role_id } });
  const addSlot = (projectId, body, token = ngo1) => call(`/api/projects/${projectId}/slots`, { token, method: 'POST', body });
  const row = (id) => db.get('SELECT status, rol_id FROM enrollments WHERE id=$1', [id]);
  const capacity = async (id) => {
    const p = await db.get('SELECT cupos, cupos_ocupados FROM projects WHERE id=$1', [id]);
    return { cupos: Number(p.cupos), ocupados: Number(p.cupos_ocupados) };
  };
  /** La invariante por rol y la del total, leídas de la base. */
  const assertInvariants = async (projectId) => {
    const rows = await db.all(
      `SELECT ro.nombre, pr.cantidad,
              (SELECT COUNT(*) FROM enrollments e WHERE e.project_id = pr.project_id AND e.rol_id = pr.rol_id AND e.status = 'approved') AS n
       FROM project_roles pr JOIN roles ro ON ro.id = pr.rol_id WHERE pr.project_id = $1`, [projectId]);
    for (const r of rows) assert.ok(Number(r.n) <= Number(r.cantidad), `${r.nombre}: ${r.n} aprobados con ${r.cantidad} lugares`);
    const c = await capacity(projectId);
    assert.ok(c.ocupados <= c.cupos, `total: ${c.ocupados} de ${c.cupos}`);
    const approved = await db.get(`SELECT COUNT(*) AS n FROM enrollments WHERE project_id=$1 AND status='approved'`, [projectId]);
    assert.equal(Number(approved.n), c.ocupados, 'cupos_ocupados = aprobadas');
  };

  before(async () => {
    server = await setupTestServer({ seed: true });
    baseUrl = server.baseUrl;
    db = require('../../src/db');
    ngo1 = await login('admin@sustentando.org');
    ngo2 = await login('admin@greencba.org');
    sofia = await login('sofia@example.com');
    for (let i = 0; i < 8; i++) {
      const r = await call('/api/auth/register', {
        method: 'POST', body: { name: `Vol Rol ${'ABCDEFGH'[i]}`, email: `vol.rol.${i}@roles.test`, password: 'Password1', role: 'volunteer' },
      });
      assert.ok(r.body.token, JSON.stringify(r.body));
      vol.push(r.body.token);
    }
  });
  after(async () => { if (server) await server.close(); });

  describe('crear y editar: el total es la suma de los roles', () => {
    test('con roles { name, slots }: volunteers_needed es la suma y el detalle trae cada rol con sus lugares', async () => {
      const p = await mkProject([{ name: 'Cocinero', slots: 2 }, { name: 'Chofer', slots: 3 }], { volunteers_needed: 99 });
      assert.equal(p.volunteers_needed, 5, 'la suma, no lo que vino');
      assert.deepEqual(p.roles_needed, ['Cocinero', 'Chofer']);
      assert.equal(p.accepts_when_full, false, 'apagado por defecto');
      assert.deepEqual((await capacity(p.id)).cupos, 5);
      const d = await detail(p.id);
      assert.deepEqual(d.roles.map(({ name, slots, filled }) => ({ name, slots, filled })).sort((a, b) => a.name.localeCompare(b.name)),
        [{ name: 'Chofer', slots: 3, filled: 0 }, { name: 'Cocinero', slots: 2, filled: 0 }]);
      assert.ok(d.roles.every((r) => typeof r.id === 'string' && r.id), 'cada rol con su id');
    });

    test('un rol como texto vale 1 lugar; sin roles, el total es volunteers_needed como antes', async () => {
      const a = await mkProject(['Cocinero', { name: 'Chofer', slots: 4 }], { volunteers_needed: 1 });
      assert.equal(a.volunteers_needed, 5);
      const b = await mkProject(undefined, { volunteers_needed: 7 });
      assert.equal(b.volunteers_needed, 7);
      assert.deepEqual((await detail(b.id)).roles, []);
    });

    test('con roles no hace falta volunteers_needed', async () => {
      const r = await call('/api/projects', {
        token: ngo1, method: 'POST',
        body: { title: 'Roles sin total', description: 'Voluntariado de prueba de cupos por rol', location: 'Córdoba',
          type: 'fugaz', duration: '1 día', roles_needed: [{ name: 'Cocinero', slots: 2 }] },
      });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      assert.equal(r.body.project.volunteers_needed, 2);
    });

    for (const [label, slots] of [['0', 0], ['negativo', -1], ['decimal', 1.5], ['texto', 'dos'], ['null', null], ['enorme', 100001]]) {
      test(`lugares de un rol ${label} → 400 y no se crea`, async () => {
        const before = Number((await db.get('SELECT COUNT(*) AS n FROM projects')).n);
        const r = await call('/api/projects', {
          token: ngo1, method: 'POST',
          body: { title: `Rol inválido ${label}`, description: 'Voluntariado de prueba de cupos por rol', location: 'Córdoba',
            type: 'fugaz', duration: '1 día', volunteers_needed: 3, roles_needed: [{ name: 'Cocinero', slots }] },
        });
        assert.equal(r.status, 400, JSON.stringify(r.body));
        assert.match(r.body.error, /lugares/i);
        assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM projects')).n), before);
      });
    }

    test('la suma de los lugares no puede pasar el tope de cupos', async () => {
      const r = await call('/api/projects', {
        token: ngo1, method: 'POST',
        body: { title: 'Suma enorme', description: 'Voluntariado de prueba de cupos por rol', location: 'Córdoba',
          type: 'fugaz', duration: '1 día', roles_needed: [{ name: 'Cocinero', slots: 60000 }, { name: 'Chofer', slots: 60000 }] },
      });
      assert.equal(r.status, 400);
      assert.match(r.body.error, /100000/);
    });

    test('accepts_when_full: se guarda al crear y al editar; tiene que ser booleano', async () => {
      const p = await mkProject(undefined, { accepts_when_full: true });
      assert.equal(p.accepts_when_full, true);
      assert.equal((await detail(p.id)).accepts_when_full, true);
      const off = await call(`/api/projects/${p.id}`, { token: ngo1, method: 'PUT', body: { accepts_when_full: false } });
      assert.equal(off.status, 200, JSON.stringify(off.body));
      assert.equal(off.body.project.accepts_when_full, false);
      for (const bad of ['si', 1, null]) {
        const r = await call(`/api/projects/${p.id}`, { token: ngo1, method: 'PUT', body: { accepts_when_full: bad } });
        assert.equal(r.status, 400, `accepts_when_full=${JSON.stringify(bad)}`);
      }
      const bad = await call('/api/projects', {
        token: ngo1, method: 'POST',
        body: { title: 'Interruptor malo', description: 'Voluntariado de prueba de cupos por rol', location: 'Córdoba',
          type: 'fugaz', duration: '1 día', volunteers_needed: 2, accepts_when_full: 'true' },
      });
      assert.equal(bad.status, 400);
      assert.equal((await detail(p.id)).accepts_when_full, false);
    });

    test('editar los roles recalcula el total; volunteers_needed suelto con roles → 400', async () => {
      const p = await mkProject([{ name: 'Cocinero', slots: 2 }]);
      const r = await call(`/api/projects/${p.id}`, {
        token: ngo1, method: 'PUT', body: { roles_needed: [{ name: 'Cocinero', slots: 3 }, { name: 'Chofer', slots: 1 }], volunteers_needed: 50 },
      });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.equal(r.body.project.volunteers_needed, 4);
      assert.deepEqual(r.body.project.roles.map((x) => [x.name, x.slots]).sort(), [['Chofer', 1], ['Cocinero', 3]]);
      const only = await call(`/api/projects/${p.id}`, { token: ngo1, method: 'PUT', body: { volunteers_needed: 10 } });
      assert.equal(only.status, 400);
      assert.match(only.body.error, /suma/);
      assert.equal((await capacity(p.id)).cupos, 4);
      // Sin roles, el total vuelve a escribirse como antes.
      const none = await call(`/api/projects/${p.id}`, { token: ngo1, method: 'PUT', body: { roles_needed: [], volunteers_needed: 9 } });
      assert.equal(none.status, 200);
      assert.equal(none.body.project.volunteers_needed, 9);
      assert.equal((await call(`/api/projects/${p.id}`, { token: ngo1, method: 'PUT', body: { volunteers_needed: 8 } })).status, 200);
    });

    test('editar otra cosa de un voluntariado con roles no toca el total', async () => {
      const p = await mkProject([{ name: 'Cocinero', slots: 2 }]);
      const r = await call(`/api/projects/${p.id}`, { token: ngo1, method: 'PUT', body: { title: 'Roles con otro título' } });
      assert.equal(r.status, 200);
      assert.equal(r.body.project.volunteers_needed, 2);
    });

    test('no se pueden bajar los lugares de un rol por debajo de sus aprobados (y la base no cambia)', async () => {
      const p = await mkProject([{ name: 'Cocinero', slots: 2 }, { name: 'Chofer', slots: 2 }]);
      const coc = roleOf(await detail(p.id), 'Cocinero').id;
      for (const t of vol.slice(0, 2)) {
        const e = await enroll(t, p.id, coc);
        assert.equal(e.status, 201, JSON.stringify(e.body));
        assert.equal((await decide(e.body.enrollment.id, 'approved')).status, 200);
      }
      const r = await call(`/api/projects/${p.id}`, {
        token: ngo1, method: 'PUT', body: { roles_needed: [{ name: 'Cocinero', slots: 1 }, { name: 'Chofer', slots: 5 }] },
      });
      assert.equal(r.status, 400);
      assert.equal(r.body.error, 'No podés bajar los lugares de "Cocinero" a 1: ya hay 2 aprobados con ese rol.');
      const d = await detail(p.id);
      assert.deepEqual(d.roles.map((x) => [x.name, x.slots, x.filled]).sort(), [['Chofer', 2, 0], ['Cocinero', 2, 2]]);
      assert.equal(d.volunteers_needed, 4);
      await assertInvariants(p.id);
    });

    test('sacar un rol deja a sus postulaciones sin rol', async () => {
      const p = await mkProject([{ name: 'Cocinero', slots: 1 }, { name: 'Chofer', slots: 1 }]);
      const chofer = roleOf(await detail(p.id), 'Chofer').id;
      const e = await enroll(vol[0], p.id, chofer);
      assert.equal(e.status, 201);
      const r = await call(`/api/projects/${p.id}`, { token: ngo1, method: 'PUT', body: { roles_needed: [{ name: 'Cocinero', slots: 2 }] } });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      const list = await call(`/api/enrollments/project/${p.id}`, { token: ngo1 });
      const mine = list.body.enrollments.find((x) => x.id === e.body.enrollment.id);
      assert.equal(mine.role_id, null);
      assert.equal(mine.role_name, null);
    });
  });

  describe('postularse con un rol', () => {
    test('con un rol del voluntariado queda guardado; sin rol es "Donde haga falta"', async () => {
      const p = await mkProject([{ name: 'Cocinero', slots: 2 }]);
      const coc = roleOf(await detail(p.id), 'Cocinero').id;
      const a = await enroll(vol[0], p.id, coc);
      assert.equal(a.status, 201, JSON.stringify(a.body));
      assert.equal(a.body.enrollment.role_id, coc);
      assert.equal((await row(a.body.enrollment.id)).rol_id, coc);
      const b = await enroll(vol[1], p.id, null);
      assert.equal(b.status, 201);
      assert.equal(b.body.enrollment.role_id, null);
      const c = await enroll(vol[2], p.id);
      assert.equal(c.status, 201);
      assert.equal((await row(c.body.enrollment.id)).rol_id, null);
      // La de quien mira, en el detalle.
      assert.equal((await detail(p.id, vol[0])).my_enrollment.role_id, coc);
    });

    test('un rol que no es del voluntariado → 400 y no se postula', async () => {
      const p = await mkProject([{ name: 'Cocinero', slots: 2 }]);
      const other = await mkProject([{ name: 'Pintor', slots: 2 }]);
      const pintor = roleOf(await detail(other.id), 'Pintor').id;
      for (const bad of [pintor, 'no-existe', 123, { id: 'x' }]) {
        const r = await enroll(vol[3], p.id, bad);
        assert.equal(r.status, 400, `role_id=${JSON.stringify(bad)}`);
        assert.equal(r.body.error, 'Ese rol no es de este voluntariado');
      }
      const none = await mkProject(undefined, { volunteers_needed: 3 });
      const r = await enroll(vol[3], none.id, pintor);
      assert.equal(r.status, 400);
      const count = await db.get('SELECT COUNT(*) AS n FROM enrollments WHERE project_id IN ($1,$2)', [p.id, none.id]);
      assert.equal(Number(count.n), 0);
    });

    test('rol completo y el interruptor apagado → 409; se puede ir "Donde haga falta" si queda lugar', async () => {
      const p = await mkProject([{ name: 'Cocinero', slots: 1 }, { name: 'Chofer', slots: 1 }]);
      const coc = roleOf(await detail(p.id), 'Cocinero').id;
      const a = await enroll(vol[0], p.id, coc);
      assert.equal((await decide(a.body.enrollment.id, 'approved')).status, 200);
      const full = await enroll(vol[1], p.id, coc);
      assert.equal(full.status, 409);
      assert.equal(full.body.error, 'El rol "Cocinero" está completo');
      assert.equal((await enroll(vol[1], p.id, null)).status, 201);
      assert.equal(roleOf(await detail(p.id), 'Cocinero').filled, 1);
    });

    test('con el interruptor prendido se puede postular con el rol o el voluntariado completos (queda pendiente)', async () => {
      const p = await mkProject([{ name: 'Cocinero', slots: 1 }], { accepts_when_full: true });
      const coc = roleOf(await detail(p.id), 'Cocinero').id;
      const a = await enroll(vol[0], p.id, coc);
      assert.equal((await decide(a.body.enrollment.id, 'approved')).status, 200);
      const b = await enroll(vol[1], p.id, coc);
      assert.equal(b.status, 201, JSON.stringify(b.body));
      assert.equal(b.body.enrollment.status, 'pending');
      const c = await enroll(vol[2], p.id);
      assert.equal(c.status, 201, 'total completo también');
      const off = await mkProject(undefined, { volunteers_needed: 1 });
      const x = await enroll(vol[0], off.id);
      assert.equal((await decide(x.body.enrollment.id, 'approved')).status, 200);
      const y = await enroll(vol[1], off.id);
      assert.equal(y.status, 409, 'apagado: como antes');
      assert.equal(y.body.error, 'El proyecto no tiene cupos disponibles');
    });
  });

  describe('aprobar con el rol lleno', () => {
    test('aprobar con el rol completo → 409 con el nombre del rol, sigue pendiente y no se ocupa cupo', async () => {
      const p = await mkProject([{ name: 'Cocinero', slots: 1 }, { name: 'Chofer', slots: 3 }], { accepts_when_full: true });
      const coc = roleOf(await detail(p.id), 'Cocinero').id;
      const a = await enroll(vol[0], p.id, coc);
      const b = await enroll(vol[1], p.id, coc);
      assert.equal((await decide(a.body.enrollment.id, 'approved')).status, 200);
      const before = await capacity(p.id);
      const r = await decide(b.body.enrollment.id, 'approved');
      assert.equal(r.status, 409);
      assert.equal(r.body.error, 'El rol "Cocinero" está completo');
      assert.equal((await row(b.body.enrollment.id)).status, 'pending');
      assert.deepEqual(await capacity(p.id), before);
      // En lote: queda como 'full' (sin cupo).
      const bulk = await call('/api/enrollments/bulk', { token: ngo1, method: 'POST', body: { ids: [b.body.enrollment.id], status: 'approved' } });
      assert.equal(bulk.status, 200);
      assert.deepEqual(bulk.body.results, [{ id: b.body.enrollment.id, outcome: 'full' }]);
      await assertInvariants(p.id);
    });

    test('aprobar sin rol no mira los roles (solo el total)', async () => {
      const p = await mkProject([{ name: 'Cocinero', slots: 1 }, { name: 'Chofer', slots: 1 }]);
      const a = await enroll(vol[0], p.id);
      const b = await enroll(vol[1], p.id);
      assert.equal((await decide(a.body.enrollment.id, 'approved')).status, 200);
      assert.equal((await decide(b.body.enrollment.id, 'approved')).status, 200);
      const c = await enroll(vol[2], p.id);
      assert.equal(c.status, 409, 'el total (2) está completo');
      await assertInvariants(p.id);
    });

    test('rechazar a un aprobado libera el lugar del rol', async () => {
      const p = await mkProject([{ name: 'Cocinero', slots: 1 }], { accepts_when_full: true });
      const coc = roleOf(await detail(p.id), 'Cocinero').id;
      const a = await enroll(vol[0], p.id, coc);
      const b = await enroll(vol[1], p.id, coc);
      assert.equal((await decide(a.body.enrollment.id, 'approved')).status, 200);
      assert.equal((await decide(a.body.enrollment.id, 'rejected')).status, 200);
      assert.equal(roleOf(await detail(p.id), 'Cocinero').filled, 0);
      assert.equal((await decide(b.body.enrollment.id, 'approved')).status, 200);
      await assertInvariants(p.id);
    });

    test('simultáneas: 6 aprobaciones del mismo rol con 1 lugar (y total de sobra) → pasa una sola', async () => {
      const p = await mkProject([{ name: 'Cocinero', slots: 1 }, { name: 'Chofer', slots: 10 }], { accepts_when_full: true });
      const coc = roleOf(await detail(p.id), 'Cocinero').id;
      const ids = [];
      for (const t of vol.slice(0, 6)) ids.push((await enroll(t, p.id, coc)).body.enrollment.id);
      const rs = await Promise.all(ids.map((id) => decide(id, 'approved')));
      const statuses = rs.map((r) => r.status).sort();
      assert.deepEqual(statuses, [200, 409, 409, 409, 409, 409], JSON.stringify(rs.map((r) => [r.status, r.body.error])));
      assert.ok(rs.filter((r) => r.status === 409).every((r) => r.body.error === 'El rol "Cocinero" está completo'));
      assert.equal((await capacity(p.id)).ocupados, 1);
      await assertInvariants(p.id);
    });

    test('simultáneas en lote: dos lotes del mismo rol con 2 lugares → aprueban 2 en total', async () => {
      const p = await mkProject([{ name: 'Cocinero', slots: 2 }, { name: 'Chofer', slots: 10 }], { accepts_when_full: true });
      const coc = roleOf(await detail(p.id), 'Cocinero').id;
      const ids = [];
      for (const t of vol.slice(0, 6)) ids.push((await enroll(t, p.id, coc)).body.enrollment.id);
      const [x, y] = await Promise.all([
        call('/api/enrollments/bulk', { token: ngo1, method: 'POST', body: { ids: ids.slice(0, 3), status: 'approved' } }),
        call('/api/enrollments/bulk', { token: ngo1, method: 'POST', body: { ids: ids.slice(3), status: 'approved' } }),
      ]);
      assert.equal(x.body.summary.applied + y.body.summary.applied, 2, JSON.stringify([x.body, y.body]));
      assert.equal(x.body.summary.full + y.body.summary.full, 4);
      await assertInvariants(p.id);
    });
  });

  describe('asignar el rol desde Postulaciones', () => {
    test('a una pendiente: se asigna, se cambia y se saca; la lista de la ONG lo muestra', async () => {
      const p = await mkProject([{ name: 'Cocinero', slots: 1 }, { name: 'Chofer', slots: 1 }]);
      const d = await detail(p.id);
      const coc = roleOf(d, 'Cocinero').id;
      const cho = roleOf(d, 'Chofer').id;
      const e = (await enroll(vol[0], p.id)).body.enrollment.id;
      const a = await setRole(e, coc);
      assert.equal(a.status, 200, JSON.stringify(a.body));
      assert.deepEqual(a.body.enrollment, { id: e, role_id: coc, role_name: 'Cocinero' });
      assert.equal((await setRole(e, cho)).status, 200);
      assert.equal((await row(e)).rol_id, cho);
      const page = await call('/api/enrollments/ngo', { token: ngo1 });
      const mine = page.body.enrollments.find((x) => x.id === e);
      assert.equal(mine.role_id, cho);
      assert.equal(mine.role_name, 'Chofer');
      const inDetail = (await call(`/api/enrollments/project/${p.id}`, { token: ngo1 })).body.enrollments.find((x) => x.id === e);
      assert.deepEqual([inDetail.role_id, inDetail.role_name], [cho, 'Chofer']);
      const proj = page.body.projects.find((x) => x.id === p.id);
      assert.equal(proj.accepts_when_full, false);
      assert.deepEqual(proj.roles.map((x) => [x.name, x.slots, x.filled]).sort(), [['Chofer', 1, 0], ['Cocinero', 1, 0]]);
      const none = await setRole(e, null);
      assert.equal(none.status, 200);
      assert.equal((await row(e)).rol_id, null);
    });

    test('a una aprobada: se mueve el lugar de un rol al otro; a un rol completo → 409 y no cambia', async () => {
      const p = await mkProject([{ name: 'Cocinero', slots: 1 }, { name: 'Chofer', slots: 1 }]);
      const d = await detail(p.id);
      const coc = roleOf(d, 'Cocinero').id;
      const cho = roleOf(d, 'Chofer').id;
      const a = (await enroll(vol[0], p.id, coc)).body.enrollment.id;
      const b = (await enroll(vol[1], p.id, cho)).body.enrollment.id;
      assert.equal((await decide(a, 'approved')).status, 200);
      assert.equal((await decide(b, 'approved')).status, 200);
      const r = await setRole(a, cho);
      assert.equal(r.status, 409);
      assert.equal(r.body.error, 'El rol "Chofer" está completo');
      assert.equal((await row(a)).rol_id, coc);
      // Sin rol libera el lugar de Cocinero (el total no cambia).
      assert.equal((await setRole(a, null)).status, 200);
      const after1 = await detail(p.id);
      assert.equal(roleOf(after1, 'Cocinero').filled, 0);
      assert.equal(after1.current_volunteers, 2);
      assert.equal((await setRole(a, coc)).status, 200);
      await assertInvariants(p.id);
    });

    test('rechazada → 409; rol ajeno o inválido → 400; sin cambios', async () => {
      const p = await mkProject([{ name: 'Cocinero', slots: 1 }]);
      const coc = roleOf(await detail(p.id), 'Cocinero').id;
      const other = await mkProject([{ name: 'Pintor', slots: 1 }]);
      const pintor = roleOf(await detail(other.id), 'Pintor').id;
      const e = (await enroll(vol[0], p.id)).body.enrollment.id;
      for (const bad of [pintor, 'no-existe', 5, undefined]) {
        const r = await setRole(e, bad);
        assert.equal(r.status, 400, `role_id=${JSON.stringify(bad)}`);
      }
      assert.equal((await row(e)).rol_id, null);
      assert.equal((await decide(e, 'rejected')).status, 200);
      const r = await setRole(e, coc);
      assert.equal(r.status, 409);
      assert.equal(r.body.error, 'Solo se puede cambiar el rol de una postulación pendiente o aprobada');
      assert.equal((await row(e)).rol_id, null);
    });

    test('la coordinación puede; otra ONG no (404) y la base no cambia', async () => {
      const p = await mkProject([{ name: 'Cocinero', slots: 1 }]);
      const coc = roleOf(await detail(p.id), 'Cocinero').id;
      const e = (await enroll(vol[0], p.id)).body.enrollment.id;
      const r = await setRole(e, coc, ngo2);
      assert.equal(r.status, 404);
      assert.equal((await row(e)).rol_id, null);
      assert.equal((await setRole(e, coc, vol[1])).status, 404, 'un voluntario cualquiera tampoco');
      assert.equal((await setRole(e, coc, sofia)).status, 200);
      assert.equal((await row(e)).rol_id, coc);
    });

    test('simultáneas: asignar a una aprobada y aprobar a otra, por el último lugar del rol → solo una', async () => {
      for (let round = 0; round < 3; round++) {
        const p = await mkProject([{ name: 'Cocinero', slots: 1 }, { name: 'Chofer', slots: 5 }], { accepts_when_full: true });
        const d = await detail(p.id);
        const coc = roleOf(d, 'Cocinero').id;
        const cho = roleOf(d, 'Chofer').id;
        const a = (await enroll(vol[0], p.id, cho)).body.enrollment.id;
        assert.equal((await decide(a, 'approved')).status, 200);
        const b = (await enroll(vol[1], p.id, coc)).body.enrollment.id;
        const [x, y] = await Promise.all([setRole(a, coc), decide(b, 'approved')]);
        assert.deepEqual([x.status, y.status].sort(), [200, 409], JSON.stringify([x.body, y.body]));
        await assertInvariants(p.id);
      }
    });
  });

  describe('sumar un cupo', () => {
    test('con roles: +1 al rol y +1 al total, y ahí se puede aprobar', async () => {
      const p = await mkProject([{ name: 'Cocinero', slots: 1 }, { name: 'Chofer', slots: 1 }], { accepts_when_full: true });
      const coc = roleOf(await detail(p.id), 'Cocinero').id;
      const a = (await enroll(vol[0], p.id, coc)).body.enrollment.id;
      const b = (await enroll(vol[1], p.id, coc)).body.enrollment.id;
      assert.equal((await decide(a, 'approved')).status, 200);
      assert.equal((await decide(b, 'approved')).status, 409);
      const r = await addSlot(p.id, { role_id: coc });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.equal(r.body.project.id, p.id);
      assert.equal(r.body.project.volunteers_needed, 3);
      assert.deepEqual(r.body.project.roles.map((x) => [x.name, x.slots, x.filled]).sort(), [['Chofer', 1, 0], ['Cocinero', 2, 1]]);
      assert.equal((await capacity(p.id)).cupos, 3);
      assert.equal((await decide(b, 'approved')).status, 200);
      await assertInvariants(p.id);
    });

    test('sin roles: +1 al total; con roles hace falta el rol, y sin roles no va', async () => {
      const p = await mkProject(undefined, { volunteers_needed: 1 });
      const r = await addSlot(p.id, {});
      assert.equal(r.status, 200);
      assert.equal(r.body.project.volunteers_needed, 2);
      assert.deepEqual(r.body.project.roles, []);
      const q = await mkProject([{ name: 'Cocinero', slots: 1 }]);
      const coc = roleOf(await detail(q.id), 'Cocinero').id;
      const missing = await addSlot(q.id, {});
      assert.equal(missing.status, 400);
      assert.equal(missing.body.error, 'Elegí a qué rol sumarle el cupo');
      const other = await addSlot(p.id, { role_id: coc });
      assert.equal(other.status, 400);
      assert.equal(other.body.error, 'Ese rol no es de este voluntariado');
      assert.equal((await capacity(p.id)).cupos, 2);
      assert.equal((await capacity(q.id)).cupos, 1);
      const big = await mkProject(undefined, { volunteers_needed: 100000 });
      const top = await addSlot(big.id, {});
      assert.equal(top.status, 400);
      assert.equal(top.body.error, 'Los cupos pueden ser hasta 100000');
      assert.equal((await capacity(big.id)).cupos, 100000);
    });

    test('la coordinación puede; otra ONG y un voluntario no (404) y la base no cambia', async () => {
      const p = await mkProject([{ name: 'Cocinero', slots: 1 }]);
      const coc = roleOf(await detail(p.id), 'Cocinero').id;
      assert.equal((await addSlot(p.id, { role_id: coc }, ngo2)).status, 404);
      assert.equal((await addSlot(p.id, { role_id: coc }, vol[0])).status, 404);
      assert.equal((await addSlot('no-existe', {})).status, 404);
      assert.equal(roleOf(await detail(p.id), 'Cocinero').slots, 1);
      assert.equal((await capacity(p.id)).cupos, 1);
      assert.equal((await addSlot(p.id, { role_id: coc }, sofia)).status, 200);
      assert.equal(roleOf(await detail(p.id), 'Cocinero').slots, 2);
    });

    test('simultáneos: 8 "sumar un cupo" a la vez suman exactamente 8 (al rol y al total)', async () => {
      const p = await mkProject([{ name: 'Cocinero', slots: 1 }, { name: 'Chofer', slots: 1 }]);
      const coc = roleOf(await detail(p.id), 'Cocinero').id;
      const rs = await Promise.all(Array.from({ length: 8 }, () => addSlot(p.id, { role_id: coc })));
      assert.ok(rs.every((r) => r.status === 200), JSON.stringify(rs.map((r) => r.status)));
      const d = await detail(p.id);
      assert.equal(roleOf(d, 'Cocinero').slots, 9);
      assert.equal(d.volunteers_needed, 10);
    });
  });
});
