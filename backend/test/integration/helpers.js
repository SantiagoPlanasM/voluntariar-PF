// test/integration/helpers.js
//
// Levanta el servidor Express REAL (con su WebSocket y todo) contra un Postgres de verdad, el mismo motor que usa
// producción. En una PC: `docker compose up -d db`. Seguridad (la controla test-database.test.js):
//   - Cada archivo de test crea su PROPIO schema (test_<pid>_<rand>) en la base voluntariar_test y lo borra al
//     terminar. Nunca toca la base de desarrollo.
//   - DATABASE_URL se vacía a propósito: un test jamás debe poder apuntar a producción. Vacía y no borrada: si falta,
//     dotenv la vuelve a cargar de tu .env.
//   - Lo mismo con las claves de los servicios: quedan vacías, así un test corre igual en tu PC que en el CI y ninguno
//     llega a Cloudinary, Resend ni Mercado Pago con las tuyas.
//   - La conexión sale de TEST_PG_HOST / TEST_PG_PORT / TEST_PG_DB / TEST_PG_USER / TEST_PG_PASSWORD (por defecto:
//     localhost, 5432, voluntariar_test, postgres, ''), no de las DB_* de desarrollo.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { Client } = require('pg');
const { connectionMessage } = require('../../src/lib/dbErrors');

// Al cargar este archivo, antes que dotenv: no pisa lo que ya está definido. La lista sale de .env.example.
const envExample = fs.readFileSync(path.join(__dirname, '../../.env.example'), 'utf8');
for (const [, name] of envExample.matchAll(/^#? ?([A-Z][A-Z0-9_]*)=/gm)) process.env[name] ??= '';

const pgConfig = () => ({
  host:     process.env.TEST_PG_HOST     || 'localhost',
  port:     parseInt(process.env.TEST_PG_PORT || '5432'),
  database: process.env.TEST_PG_DB       || 'voluntariar_test',
  user:     process.env.TEST_PG_USER     || 'postgres',
  password: process.env.TEST_PG_PASSWORD || '',
});

// Las variables que hacen que el adaptador (src/db) y los scripts usen la base de prueba y el schema indicado.
function testDbEnv(schema) {
  const cfg = pgConfig();
  return {
    DATABASE_URL: '',
    DB_HOST: cfg.host, DB_PORT: String(cfg.port), DB_NAME: cfg.database, DB_USER: cfg.user, DB_PASSWORD: cfg.password,
    PGOPTIONS: `-c search_path=${schema}`,
  };
}

// Una sentencia suelta, por fuera del adaptador.
async function admin(sql, database = pgConfig().database) {
  const client = new Client({ ...pgConfig(), database });
  await client.connect();
  try { return await client.query(sql); } finally { await client.end(); }
}

// La primera vez también crea la base. Varios archivos arrancan a la vez: si otro la creó recién, se sigue de largo
// (42P04: ya existe; 23505: la estaban creando).
async function createSchema(schema) {
  try {
    await admin(`CREATE SCHEMA ${schema}`);
  } catch (err) {
    if (err.code === 'ECONNREFUSED') throw new Error(`Los tests usan Postgres: ${connectionMessage(err)}`);
    if (err.code !== '3D000') throw err;   // 3D000: la base no existe
    await admin(`CREATE DATABASE ${pgConfig().database}`, 'postgres').catch((e) => {
      if (e.code !== '42P04' && e.code !== '23505') throw e;
    });
    await admin(`CREATE SCHEMA ${schema}`);
  }
}

// Crea el schema del archivo y apunta las variables de entorno ahí: las heredan el adaptador, migrate.js y seed.js.
async function configureTestDb() {
  const schema = `test_${process.pid}_${Math.random().toString(36).slice(2, 8)}`;
  await createSchema(schema);
  Object.assign(process.env, testDbEnv(schema));
  return schema;
}

// Cierra las conexiones y borra el schema propio.
async function cleanupTestDb(schema) {
  try {
    await require('../../src/db').pool.end();
    await admin(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
  } catch (e) { console.error('No se pudo limpiar la base de prueba:', e.message); }
}

// Solo el adaptador, sin servidor HTTP: para tests unitarios de src/db.
async function setupTestDb() {
  const schema = await configureTestDb();
  const db = require('../../src/db');
  return { db, close: () => cleanupTestDb(schema) };
}

async function setupTestServer({ seed = false } = {}) {
  const schema = await configureTestDb();

  process.env.JWT_SECRET    = 'test_secret_no_usar_en_produccion';
  process.env.PORT          = '0'; // puerto libre asignado por el SO
  process.env.NODE_ENV      = 'test';
  process.env.CORS_ORIGINS  = 'http://localhost:5173';
  process.env.RESEND_API_KEY = ''; // sin key en tests — sendEmail() debe omitir sin romper nada

  const scriptsDir = path.join(__dirname, '../../scripts');
  const env = { ...process.env };

  // Migrar (y opcionalmente sembrar) la base temporal ANTES de levantar el
  // server, en un proceso aparte — así el server arranca con las tablas ya
  // creadas, igual que en un deploy real.
  execFileSync('node', [path.join(scriptsDir, 'migrate.js')], { env, stdio: 'pipe' });
  if (seed) execFileSync('node', [path.join(scriptsDir, 'seed.js')], { env, stdio: 'pipe' });

  delete require.cache[require.resolve('../../src/index')];
  const mod = require('../../src/index');
  const server = mod.server;

  await new Promise(resolve => {
    if (server.listening) return resolve();
    server.on('listening', resolve);
  });

  const { port } = server.address();

  return {
    baseUrl: `http://localhost:${port}`,
    close: () => new Promise(resolve => {
      server.close(async () => { await cleanupTestDb(schema); resolve(); });
    }),
  };
}

// Espera a que se cumpla una condición. Para comprobar algo que pasa después de responder (un mail, un borrado): una
// espera fija alcanza en una PC y no en un servidor cargado. Si no se cumple a tiempo, falla la comprobación del test.
async function waitUntil(cond, ms = 5000) {
  const end = Date.now() + ms;
  while (!(await cond()) && Date.now() < end) await new Promise((r) => setTimeout(r, 10));
}

module.exports = { setupTestServer, setupTestDb, createSchema, testDbEnv, admin, waitUntil };
