// test/integration/enrollment-scene.js — voluntariados y personas nuevas para los tests de postulaciones: cada caso arma los
// suyos y no depende de lo que hizo otro.
const { randomUUID } = require('node:crypto');

const PASSWORD_HASH = require('bcryptjs').hashSync('Password1', 4);
let n = 0;

/** @param server el de setupTestServer · @param db el adaptador de la base */
function enrollmentScene(server, db) {
  async function call(method, path, body, token) {
    const r = await fetch(`${server.baseUrl}${path}`, {
      method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  }
  const login = async (email) => (await call('POST', '/api/auth/login', { email, password: 'Password1' })).body.token;

  /** Un voluntariado de la ONG `ngo` (por defecto Sustentando), sin postulaciones. */
  async function project({ title = 'Merienda del sábado', status = 'active', cupos = 10, ngo = 'ngo-1' } = {}) {
    const id = randomUUID();
    await db.run(`INSERT INTO projects (id, ngo_id, titulo, descripcion, ubicacion, duracion, cupos, cupos_ocupados, status)
      VALUES ($1,$5,$2,'Preparamos la merienda','Córdoba','1 jornada',$3,0,$4)`, [id, title, cupos, status, ngo]);
    return id;
  }
  /** Una persona nueva con su postulación en ese estado. */
  async function person(projectId, status = 'pending') {
    n += 1;
    const p = { id: randomUUID(), enrollment: randomUUID(), name: `Persona ${n}`, email: `persona-${n}-${Date.now()}@example.com` };
    await db.run(`INSERT INTO users (id, name, email, password, role) VALUES ($1,$2,$3,$4,'volunteer')`, [p.id, p.name, p.email, PASSWORD_HASH]);
    await db.run(`INSERT INTO voluntarios (user_id, nombre, apellido) VALUES ($1,'Persona',$2)`, [p.id, String(n)]);
    await db.run('INSERT INTO enrollments (id, user_id, project_id, status) VALUES ($1,$2,$3,$4)', [p.enrollment, p.id, projectId, status]);
    if (status === 'approved') await db.run('UPDATE projects SET cupos_ocupados = cupos_ocupados + 1 WHERE id=$1', [projectId]);
    return p;
  }
  async function interview(p, projectId, estado = 'programada') {
    const id = randomUUID();
    await db.run(`INSERT INTO reuniones (id, enrollment_id, user_id, project_id, fecha, horario, lugar, estado)
      VALUES ($1,$2,$3,$4,'2030-01-10','10:00','Sede',$5)`, [id, p.enrollment, p.id, projectId, estado]);
    return id;
  }

  const statusOf = async (p) => (await db.get('SELECT status FROM enrollments WHERE id=$1', [p.enrollment]))?.status;
  /** Los cupos ocupados que dice el voluntariado y las aceptadas que tiene: siempre tienen que ser iguales. */
  async function slots(projectId) {
    const row = await db.get(`SELECT p.cupos_ocupados AS occupied,
      (SELECT COUNT(*) FROM enrollments e WHERE e.project_id = p.id AND e.status = 'approved') AS approved FROM projects p WHERE p.id=$1`, [projectId]);
    return { occupied: Number(row.occupied), approved: Number(row.approved) };
  }
  const noticesOf = async (p) => (await db.all('SELECT type, title, body, data FROM notifications WHERE user_id=$1 ORDER BY created_at, id', [p.id]))
    .map((x) => ({ ...x, data: typeof x.data === 'string' ? JSON.parse(x.data) : x.data }));

  return { call, login, project, person, interview, statusOf, slots, noticesOf };
}

module.exports = { enrollmentScene };
