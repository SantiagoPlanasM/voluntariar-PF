// test/integration/role-slots-migration.test.js
//
// §360: los voluntariados con roles de antes tienen `project_roles.cantidad` = 1 (el default) en cada rol, y `cupos` lo
// que eligió la ONG. Con cupos por rol el total es la suma de los lugares: si no se arreglan, un voluntariado de 10 cupos
// con dos roles ofrecería "Guía · 1 lugar" y el total no coincidiría con la suma. `migrate.js` los empareja una vez:
//   - suma < cupos: la diferencia va al primer rol por nombre (los demás quedan como estaban);
//   - suma > cupos (más roles que cupos): cupos pasa a ser la suma (nunca baja: no puede quedar por debajo de los aprobados);
//   - sin roles, o ya parejos: no se tocan. Correrlo de nuevo no cambia nada.
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { setupTestServer } = require('./helpers');

const migrate = () => execFileSync('node', [path.join(__dirname, '../../scripts/migrate.js')], { env: { ...process.env }, stdio: 'pipe' });

describe('migrate.js empareja los roles de antes con el total (§360)', () => {
  let server, db, ngoId;
  const roleId = {};

  /** Un voluntariado "de antes": `cupos` y los roles con la cantidad dada (sin pasar por la API). */
  const legacy = async (cupos, roles) => {
    const id = crypto.randomUUID();
    await db.run(
      `INSERT INTO projects (id, ngo_id, titulo, descripcion, ubicacion, tipo, status, cupos, cupos_ocupados)
       VALUES ($1,$2,'De antes','Voluntariado cargado antes de los cupos por rol','Córdoba','fugaz','active',$3,0)`,
      [id, ngoId, cupos]);
    for (const [name, cantidad] of roles)
      await db.run('INSERT INTO project_roles (project_id, rol_id, cantidad) VALUES ($1,$2,$3)', [id, roleId[name], cantidad]);
    return id;
  };
  const state = async (id) => {
    const p = await db.get('SELECT cupos FROM projects WHERE id=$1', [id]);
    const rows = await db.all(
      `SELECT ro.nombre, pr.cantidad FROM project_roles pr JOIN roles ro ON ro.id = pr.rol_id
       WHERE pr.project_id=$1 ORDER BY ro.nombre`, [id]);
    return { cupos: Number(p.cupos), roles: Object.fromEntries(rows.map((r) => [r.nombre, Number(r.cantidad)])) };
  };

  let menos, mas, sinRoles, parejo;
  before(async () => {
    server = await setupTestServer({ seed: true });
    db = require('../../src/db');
    ngoId = (await db.get(`SELECT id FROM ngos ORDER BY nombre LIMIT 1`)).id;
    for (const name of ['Aaa migración', 'Zzz migración']) {
      await db.run('INSERT INTO roles (nombre) VALUES ($1) ON CONFLICT (nombre) DO NOTHING', [name]);
      roleId[name] = (await db.get('SELECT id FROM roles WHERE nombre=$1', [name])).id;
    }
    menos = await legacy(10, [['Zzz migración', 1], ['Aaa migración', 1]]);
    mas = await legacy(1, [['Aaa migración', 1], ['Zzz migración', 1]]);
    sinRoles = await legacy(7, []);
    parejo = await legacy(5, [['Aaa migración', 2], ['Zzz migración', 3]]);
    migrate();
  });
  after(async () => { if (server) await server.close(); });

  test('suma menor que el total: la diferencia va al primer rol por nombre', async () => {
    assert.deepEqual(await state(menos), { cupos: 10, roles: { 'Aaa migración': 9, 'Zzz migración': 1 } });
  });

  test('suma mayor que el total: el total sube a la suma', async () => {
    assert.deepEqual(await state(mas), { cupos: 2, roles: { 'Aaa migración': 1, 'Zzz migración': 1 } });
  });

  test('sin roles o ya parejos: no se tocan', async () => {
    assert.deepEqual(await state(sinRoles), { cupos: 7, roles: {} });
    assert.deepEqual(await state(parejo), { cupos: 5, roles: { 'Aaa migración': 2, 'Zzz migración': 3 } });
  });

  test('correrlo de nuevo no cambia nada', async () => {
    const before2 = await Promise.all([menos, mas, sinRoles, parejo].map(state));
    migrate();
    assert.deepEqual(await Promise.all([menos, mas, sinRoles, parejo].map(state)), before2);
  });

  test('el seed queda parejo: en todo voluntariado con roles, la suma es el total', async () => {
    const bad = await db.all(
      `SELECT p.id FROM projects p WHERE EXISTS (SELECT 1 FROM project_roles x WHERE x.project_id = p.id)
         AND p.cupos <> (SELECT SUM(x.cantidad) FROM project_roles x WHERE x.project_id = p.id)`);
    assert.deepEqual(bad, []);
  });
});
