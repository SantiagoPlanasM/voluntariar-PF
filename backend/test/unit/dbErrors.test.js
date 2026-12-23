// test/unit/dbErrors.test.js — isUniqueViolation (REVISION B17): 409 en vez de 500 ante un UNIQUE. Y connectionMessage:
// qué se muestra si no se puede usar la base (los comandos enteros los prueba no-database.test.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { isUniqueViolation, connectionMessage } = require('../../src/lib/dbErrors');

test('SQLSTATE 23505 es violación de UNIQUE', () => {
  assert.equal(isUniqueViolation({ code: '23505', message: 'duplicate key value violates unique constraint "users_email_key"' }), true);
});

test('otros errores NO lo son (no convertirlos en 409)', () => {
  assert.equal(isUniqueViolation(null), false);
  assert.equal(isUniqueViolation(undefined), false);
  assert.equal(isUniqueViolation(new Error('falla simulada')), false);
  assert.equal(isUniqueViolation({ code: '23503', message: 'violates foreign key constraint' }), false);  // FK
  assert.equal(isUniqueViolation({ code: '23502', message: 'null value in column "nombre"' }), false);     // NOT NULL
});

test('connectionMessage: sin Postgres dice cómo levantarlo; si no, el mensaje del error o, si vino vacío, su código', () => {
  assert.match(connectionMessage({ code: 'ECONNREFUSED', message: '' }), /docker compose up -d db/);
  assert.equal(connectionMessage(new Error('password authentication failed')), 'password authentication failed');
  assert.equal(connectionMessage({ code: 'ETIMEDOUT', message: '' }), 'ETIMEDOUT');
  // Los dos de `pg` al pasar el límite de espera: no llegó a conectar, o no se liberó ninguna conexión del grupo.
  for (const m of ['Connection terminated due to connection timeout', 'timeout exceeded when trying to connect']) {
    assert.equal(connectionMessage(new Error(m)), 'la base no contestó a tiempo');
  }
  assert.equal(connectionMessage(undefined), 'error desconocido');
});
