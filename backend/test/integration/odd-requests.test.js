// test/integration/odd-requests.test.js — pedidos mal armados que la base no acepta: un aviso claro, nunca un error del servidor.
//
//   - El carácter nulo (U+0000), que Postgres no puede guardar ni buscar: 400 venga en la dirección, en el JSON o en un
//     formulario con archivos. Las rutas salen de la app: la que se agregue también entra.
//   - Una búsqueda repetida (`?search=a&search=b`, llega una lista) o con forma de objeto (`?search[x]=1`).
//   - Una página negativa o enorme.
const { test, describe, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setupTestServer } = require('./helpers');

const NULL_CHAR = { status: 400, body: { error: 'Hay un carácter que no se puede guardar. Borralo y probá de nuevo.' } };
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00]), Buffer.alloc(200, 1)]);
const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n');

/** Todas las rutas de la app: [método, camino]. */
function routesOf(app) {
  const found = [];
  const walk = (stack, prefix) => {
    for (const layer of stack) {
      if (layer.route) for (const method of Object.keys(layer.route.methods)) found.push([method.toUpperCase(), prefix + layer.route.path]);
      // El camino donde se montó un router: Express 4 guarda solo su expresión regular.
      else if (layer.name === 'router') walk(layer.handle.stack, prefix + layer.regexp.source.replace(String.raw`\/?(?=\/|$)`, '').replace(/[\\^]/g, ''));
    }
  };
  walk(app._router.stack, '');
  return found;
}

describe('Pedidos mal armados', () => {
  let server, maria, ngo, uploads = 0;

  const call = (method, url, { token, json, text = JSON.stringify(json), form } = {}) => fetch(`${server.baseUrl}${url}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(text ? { 'Content-Type': 'application/json' } : {}) },
    body: form ?? text,
  }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
  const formOf = (fields, files) => {
    const form = new FormData();
    for (const [name, value] of Object.entries(fields)) form.append(name, value);
    for (const [name, data, type] of files) form.append(name, new Blob([data], { type }), 'archivo');
    return form;
  };

  before(async () => {
    server = await setupTestServer({ seed: true });
    const storage = require('../../src/lib/storage');
    mock.method(storage, 'isConfigured', () => true);
    mock.method(storage, 'uploadImage', async () => { uploads += 1; return { url: `https://res.cloudinary.com/demo/${uploads}.jpg`, publicId: `test/${uploads}`, width: 8, height: 8 }; });
    mock.method(storage, 'uploadPdf', async () => { uploads += 1; return { publicId: `test/${uploads}` }; });
    mock.method(storage, 'deleteImage', async () => true);
    [maria, ngo] = await Promise.all(['maria@example.com', 'admin@sustentando.org'].map(async (email) =>
      (await call('POST', '/api/auth/login', { json: { email, password: 'Password1' } })).body.token));
    assert.ok(maria && ngo);
  });
  after(async () => { mock.restoreAll(); if (server) await server.close(); });

  describe('un carácter nulo', () => {
    test('en la dirección, donde la base lo recibía', async () => {
      for (const url of ['/api/projects/%00', '/api/ngos/%00', '/api/voluntarios/%00', '/api/empresas/%00', '/api/projects?search=%00',
        '/api/faqs?categoria=%00', '/api/posts?project_id=%00']) assert.deepEqual(await call('GET', url), NULL_CHAR, url);
    });

    test('en la dirección o en el JSON de cualquier ruta: 400 con un texto claro', async () => {
      const routes = routesOf(require('../../src/index'));
      const names = routes.map((r) => r.join(' '));
      for (const name of ['GET /api/projects/:id', 'GET /api/faqs/', 'POST /api/ngos/me/validacion/', 'POST /api/patrocinios/:empresaId/:projectId/mensajes']) {
        assert.ok(names.includes(name), `no recorrió ${name}: ${names}`);
      }
      for (const [method, route] of routes) {
        const url = route.replace(/:\w+/g, 'proj-1');
        if (route.includes(':')) assert.deepEqual(await call(method, route.replace(/:\w+/g, 'proj%00')), NULL_CHAR, `${method} ${route}`);
        assert.deepEqual(await call(method, `${url}?search=a%00b`), NULL_CHAR, `${method} ${route}?search`);
        if (method !== 'GET') assert.deepEqual(await call(method, url, { json: { a: 'b\0' } }), NULL_CHAR, `${method} ${route} (JSON)`);
      }
    });

    test('en el JSON, a cualquier profundidad y también en el nombre de un campo', async () => {
      for (const json of [{ to: 'user-ngo-1', body: 'Ho\0la' }, { to: 'user\0', body: 'Hola' }, { a: [1, { b: 'x\0' }] }, { 'a\0': 1 }, ['\0']]) {
        assert.deepEqual(await call('POST', '/api/messages', { token: maria, json }), NULL_CHAR, JSON.stringify(json));
      }
      // Lo más hondo y lo más largo que deja entrar el tope del cuerpo (100 KB).
      const [deep, long] = [`${'['.repeat(45_000)}"\\u0000"${']'.repeat(45_000)}`, `[${'1,'.repeat(45_000)}"\\u0000"]`];
      for (const text of [deep, long]) assert.deepEqual(await call('POST', '/api/messages', { token: maria, text }), NULL_CHAR, text.slice(0, 9));
    });

    test('un mensaje que nombra el carácter (\\u0000, %00) no lo tiene: se guarda igual', async () => {
      const text = String.raw`En C un texto termina en \0, que es \u0000 o %00 en una dirección`;
      const r = await call('POST', '/api/messages', { token: maria, json: { to: 'user-ngo-1', body: text } });
      assert.deepEqual([r.status, r.body.message?.body], [201, text], JSON.stringify(r.body));
      assert.equal((await call('GET', '/api/projects?search=%2500')).status, 200);
    });

    test('en un formulario con archivos: 400 sin subir nada; donde no se guarda ningún campo, no molesta', async () => {
      const photo = ['photos', JPEG, 'image/jpeg'];
      const docs = [['statute', PDF, 'application/pdf'], ['registration', PDF, 'application/pdf']];
      const cuit = '30-71234567-1';
      uploads = 0;
      for (const fields of [{ project_id: 'proj-1', caption: 'Ho\0la' }, { project_id: 'proj-1\0' }]) {
        assert.deepEqual(await call('POST', '/api/posts', { token: maria, form: formOf(fields, [photo]) }), NULL_CHAR, JSON.stringify(fields));
      }
      // La validación compara el CUIT y el tipo con lo que acepta: ya contestan con el motivo de cada uno.
      for (const fields of [{ cuit: `${cuit}\0`, legal_type: 'other' }, { cuit, legal_type: 'other\0' }]) {
        const r = await call('POST', '/api/ngos/me/validacion', { token: ngo, form: formOf(fields, docs) });
        assert.equal(r.status, 400, JSON.stringify(r));
      }
      assert.equal(uploads, 0, 'no se subió nada');
      for (const [method, url, token, file] of [
        ['PUT', '/api/auth/me/photo', maria, ['photo', JPEG, 'image/jpeg']], ['PUT', '/api/projects/proj-1/photo', ngo, ['photo', JPEG, 'image/jpeg']],
        ['PUT', '/api/voluntarios/me/cv', maria, ['cv', PDF, 'application/pdf']]]) {
        assert.equal((await call(method, url, { token, form: formOf({ otro: 'a\0' }, [file]) })).status, 200, url);
      }
    });

    test('no hay otros formularios con archivos que los del test de arriba', () => {
      const src = path.join(__dirname, '..', '..', 'src');
      const withMulter = fs.readdirSync(src, { recursive: true }).filter((f) => f.endsWith('.js') && fs.readFileSync(path.join(src, f), 'utf8').includes('multer('));
      assert.deepEqual(withMulter.map((f) => f.replaceAll('\\', '/')).sort(),
        ['lib/photoUpload.js', 'routes/ngoValidacion.js', 'routes/posts.js', 'routes/voluntarios.js'], 'si sumás uno que guarda un campo, va con rejectNullChar');
    });
  });

  describe('parámetros de la dirección', () => {
    test('una búsqueda repetida o con forma de objeto: 400 con el motivo; los demás filtros así no coinciden con nada', async () => {
      for (const query of ['search=a&search=b', 'search[x]=1', 'search[]=a']) {
        assert.deepEqual(await call('GET', `/api/projects?${query}`), { status: 400, body: { error: 'La búsqueda tiene que ser un solo texto' } }, query);
      }
      for (const query of ['category=a&category=b', 'type[x]=1', 'status=active&status=completed']) {
        assert.deepEqual(await call('GET', `/api/projects?${query}`), { status: 200, body: { projects: [] } }, query);
      }
      assert.equal((await call('GET', '/api/projects?search=')).body.projects.length > 0, true, 'vacía no filtra');
    });

    test('lo que se sigue: una página negativa o enorme no es un error', async () => {
      assert.equal((await call('POST', '/api/follows/ngo/ngo-1', { token: maria })).status < 500, true);
      const page = async (query) => {
        const r = await call('GET', `/api/follows/feed?${query}`, { token: maria });
        assert.equal(r.status, 200, `${query}: ${JSON.stringify(r.body)}`);
        return r.body.projects.length;
      };
      const all = await page('');
      assert.ok(all > 1);
      assert.deepEqual([await page('limit=-5'), await page('offset=-1'), await page('limit=0'), await page('limit=abc&offset=abc')], [all, all, all, all]);
      assert.deepEqual([await page('limit=1'), await page('limit=99999999999999999999'), await page('offset=99999999999999999999')], [1, all, 0]);
    });
  });
});
