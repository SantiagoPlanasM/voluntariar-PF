// test/integration/migrate-schemas.test.js
//
// migrate.js con VARIOS schemas en la misma base.
//
// Bug (PROJECT_ANALYSIS.md §50): columnExists() buscaba la columna en
// information_schema.columns sin filtrar por schema. Si OTRO schema ya tenía la
// columna (p. ej. el de otro archivo de test corriendo en paralelo, o uno que quedó
// de una corrida anterior), addColumnIfNotExists() se salteaba el ALTER TABLE en el
// schema propio y la migración fallaba más adelante ("column "estado" does not exist").
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { execFileSync } = require('child_process');
const { createSchema, testDbEnv, admin } = require('./helpers');

const MIGRATE = path.join(__dirname, '../../scripts/migrate.js');

describe('migrate.js con varios schemas en la misma base', () => {
  const suffix = `${process.pid}_${Math.random().toString(36).slice(2, 8)}`;
  const schemaA = `test_${suffix}_a`;
  const schemaB = `test_${suffix}_b`;

  // Corre migrate.js en un proceso aparte apuntando SOLO al schema indicado.
  const migrateInto = (schema) =>
    execFileSync('node', [MIGRATE], { env: { ...process.env, ...testDbEnv(schema) }, stdio: 'pipe' });

  const columnsOf = async (schema) => (await admin(
    `SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema = '${schema}' ORDER BY table_name, column_name`
  )).rows.map((r) => `${r.table_name}.${r.column_name}`);

  before(async () => {
    await createSchema(schemaA);
    await createSchema(schemaB);
  });
  after(async () => {
    await admin(`DROP SCHEMA IF EXISTS ${schemaA} CASCADE`);
    await admin(`DROP SCHEMA IF EXISTS ${schemaB} CASCADE`);
  });

  test('migrar un schema nuevo cuando OTRO ya está migrado funciona y crea las mismas columnas', async () => {
    migrateInto(schemaA);
    assert.doesNotThrow(() => migrateInto(schemaB), 'la migración del segundo schema no debe fallar');

    const cols = await columnsOf(schemaB);
    for (const c of ['estado', 'mensaje', 'updated_at']) {
      assert.ok(cols.includes(`empresa_voluntariados.${c}`), `falta empresa_voluntariados.${c} en el schema nuevo`);
    }
    assert.deepEqual(cols, await columnsOf(schemaA), 'los dos schemas deben quedar con las mismas columnas');
  });

  test('volver a migrar el mismo schema sigue siendo idempotente', async () => {
    const before = await columnsOf(schemaB);
    assert.doesNotThrow(() => migrateInto(schemaB));
    assert.deepEqual(await columnsOf(schemaB), before);
  });
});
