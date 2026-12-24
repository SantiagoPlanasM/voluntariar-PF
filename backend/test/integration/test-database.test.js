// test/integration/test-database.test.js — en qué base corren los tests (helpers.js).
//
//   - Nunca en la de producción: aunque el .env tenga DATABASE_URL, van a la base de prueba.
//   - Si la base de prueba no existe, se crea sola, aunque varios archivos la pidan a la vez (así arranca `node --test`).
//   - Tampoco ven el resto del .env: con las claves de verdad, un test podría mandar un mail o borrar una foto.
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { admin, testDbEnv } = require('./helpers');

// Toda variable que puede traer un .env, para que una nueva quede cubierta sin tocar nada acá.
const NAMES = [...fs.readFileSync(path.join(__dirname, '../../.env.example'), 'utf8').matchAll(/^#? ?([A-Z][A-Z0-9_]*)=/gm)].map((m) => m[1]);
const MINE = 'la-de-mi-env';

const ASK = `
  require(${JSON.stringify(path.join(__dirname, 'helpers.js'))}).setupTestDb().then(async ({ db, close }) => {
    const r = await db.get('SELECT current_database() AS base, current_schema() AS esquema');
    await close();
    const vistas = Object.keys(process.env).filter((k) => process.env[k] === '${MINE}').sort();
    console.log(JSON.stringify({ ...r, vistas }));
  });`;

describe('la base de los tests', () => {
  const nueva = `voluntariar_test_${process.pid}`;
  let dir;

  // Prepara la base como cualquier archivo de test, en un proceso aparte y parado en una carpeta con ese .env.
  const ask = (env) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['-e', ASK], { cwd: dir, env: { ...process.env, ...env } });
    let out = '', err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 && out ? resolve(JSON.parse(out)) : reject(new Error(err || `salida ${code}`))));
  });

  before(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voluntariar-env-'));
    const others = NAMES.filter((n) => n !== 'DATABASE_URL').map((n) => `${n}=${MINE}\n`).join('');
    fs.writeFileSync(path.join(dir, '.env'), `DATABASE_URL=postgres://nadie@127.0.0.1:1/produccion\n${others}`);
  });
  after(async () => {
    fs.rmSync(dir, { recursive: true, force: true });
    await admin(`DROP DATABASE IF EXISTS ${nueva}`, 'postgres');
  });

  test('con DATABASE_URL en el .env, igual van a la base de prueba y a un schema propio', async () => {
    const r = await ask({ DATABASE_URL: undefined });   // como en una PC: la variable viene solo del .env
    assert.equal(r.base, testDbEnv().DB_NAME);
    assert.match(r.esquema, /^test_\d+_/);
  });

  test('con las claves de los servicios en el .env, los tests no ven ninguna', async () => {
    const r = await ask(Object.fromEntries(NAMES.map((n) => [n, undefined])));   // como en una PC: vienen solo del .env
    assert.ok(NAMES.includes('CLOUDINARY_API_SECRET') && NAMES.includes('EMAIL_REDIRECT_TO'), 'la lista sale de .env.example');
    assert.deepEqual(r.vistas, []);
  });

  test('si la base no existe se crea sola, aunque la pidan cinco archivos a la vez', async () => {
    const rs = await Promise.all(Array.from({ length: 5 }, () => ask({ TEST_PG_DB: nueva })));
    assert.deepEqual(rs.map((r) => r.base), Array(5).fill(nueva));
    assert.equal(new Set(rs.map((r) => r.esquema)).size, 5, 'cada archivo, su schema');
  });
});
