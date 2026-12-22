// test/unit/no-database.test.js — si la base no está levantada, los comandos dicen qué hacer.
//
// `pg` solo no alcanza: con "localhost" prueba por IPv6 y por IPv4 y, si no hay nadie, el error llega con el mensaje
// VACÍO. Es lo primero que ve quien clona el proyecto y se olvida de Docker.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawn } = require('node:child_process');

const BACKEND = path.join(__dirname, '../..');
const HELP = /docker compose up -d db/;

// Corre un archivo sin nadie en el puerto de la base y devuelve lo que escribió por stderr, apenas dice algo.
const stderrOf = (file) => new Promise((resolve, reject) => {
  const env = { ...process.env, NODE_ENV: 'development', PORT: '0', DATABASE_URL: '', DB_HOST: 'localhost', DB_PORT: '1' };
  delete env.NODE_TEST_CONTEXT;   // con esta variable, el servidor se calla (§273)
  const child = spawn(process.execPath, [file], { cwd: BACKEND, env });
  let err = '';
  const done = () => { clearTimeout(limit); child.kill(); resolve(err); };
  const limit = setTimeout(done, 10000);
  child.stderr.on('data', (d) => { err += d; if (HELP.test(err)) done(); });
  child.on('error', reject);
  child.on('exit', done);
});

describe('sin Postgres levantado', () => {
  for (const file of ['scripts/migrate.js', 'scripts/seed.js', 'src/index.js']) {
    test(`${file}: dice cómo levantarlo`, async () => assert.match(await stderrOf(file), HELP));
  }
});
