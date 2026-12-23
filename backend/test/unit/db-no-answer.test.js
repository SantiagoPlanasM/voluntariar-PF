// test/unit/db-no-answer.test.js — la base acepta la conexión y no contesta (está colgada, o Neon no termina de despertarse).
//
// `pg` no le pone límite a esa espera: el pedido quedaba abierto para siempre y la pantalla, cargando. Criterio: pasado el
// límite, la API contesta un error en castellano. Va contra un servidor TCP que acepta y se calla: no necesita un Postgres.
const { test, describe, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');

describe('La base no contesta', () => {
  const sockets = new Set();
  let silent, db, api, base, token;

  // Sin límite, el pedido no vuelve nunca: se corta acá para que el test falle y no se cuelgue.
  const get = async (path, headers = {}) => {
    const r = await fetch(`${base}${path}`, { headers, signal: AbortSignal.timeout(5000) });
    return { status: r.status, body: await r.json() };
  };
  const hangUp = () => { for (const s of sockets) s.destroy(); };

  before(async () => {
    silent = net.createServer((s) => {
      sockets.add(s);
      s.on('error', () => {});
      s.on('close', () => sockets.delete(s));
    });
    await new Promise((r) => { silent.listen(0, '127.0.0.1', r); });
    // DATABASE_URL vacía, no borrada: dotenv volvería a cargar la de tu .env.
    Object.assign(process.env, {
      DATABASE_URL: '', DB_HOST: '127.0.0.1', DB_PORT: String(silent.address().port), DB_NAME: 'x', DB_USER: 'x', DB_PASSWORD: 'x',
      PORT: '0', NODE_ENV: 'test', JWT_SECRET: 'test_secret_no_usar_en_produccion',
    });
    mock.method(console, 'error', () => {});
    db = require('../../src/db');
    api = require('../../src/index').server;
    if (!api.listening) await new Promise((r) => { api.on('listening', r); });
    base = `http://localhost:${api.address().port}`;
    token = require('../../src/middleware/auth').signToken({ id: 'u1', email: 'u@example.com', role: 'volunteer', name: 'U' });
  });
  after(async () => {
    mock.restoreAll();
    hangUp();   // antes de cerrar el pool: espera a las conexiones que sigan pendientes
    await db.pool.end();
    await new Promise((r) => { api.close(r); api.closeAllConnections(); });
    silent.close();
  });

  test('espera hasta 10 segundos, también con la conexión de producción (DATABASE_URL)', () => {
    assert.equal(db.pool.options.connectionTimeoutMillis, 10_000);
    const file = require.resolve('../../src/db');
    const local = require.cache[file];
    delete require.cache[file];
    process.env.DATABASE_URL = 'postgres://x:x@127.0.0.1:1/x';
    try {
      assert.equal(require('../../src/db').pool.options.connectionTimeoutMillis, 10_000);
    } finally {
      process.env.DATABASE_URL = '';
      require.cache[file] = local;
    }
  });

  describe('pasado el límite (acá, más corto)', () => {
    before(() => { db.pool.options.connectionTimeoutMillis = 150; });

    for (const [path, error] of [['/api/projects', 'Error al obtener proyectos'], ['/api/categorias', 'Error al obtener categorías'], ['/api/ngos', 'Error al obtener ONGs']]) {
      test(`${path}: 500 con el error en castellano`, async () => {
        assert.deepEqual(await get(path), { status: 500, body: { error } });
      });
    }

    test('lo que pide sesión: 500, y no 401 (la sesión sigue siendo válida)', async () => {
      const r = await get('/api/messages/conversations', { Authorization: `Bearer ${token}` });
      assert.deepEqual(r, { status: 500, body: { error: 'Error interno' } });
    });

    test('/health contesta igual y ni prueba conectarse: dice si vive la API, no la base', async () => {
      hangUp();
      let opened = 0;
      const count = () => { opened += 1; };
      silent.on('connection', count);
      const { status, body } = await get('/health');
      silent.off('connection', count);
      assert.deepEqual([status, body.status, opened], [200, 'ok', 0]);
    });

    test('/health?db=1: 503', async () => {
      const { status, body } = await get('/health?db=1');
      assert.deepEqual([status, body.status, body.error], [503, 'error', 'La base de datos no responde']);
    });
  });
});
