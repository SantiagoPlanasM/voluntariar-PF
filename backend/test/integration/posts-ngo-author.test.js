// test/integration/posts-ngo-author.test.js
//
// §362 (pedido del usuario el 01/12): el autor de una publicación de una ONG se mostraba con el nombre de la cuenta
// ("Admin Sustentando", users.name) y no con el de la ONG. Ahora, si el autor es una cuenta ONG, `author.name` es
// `ngos.nombre` y `author.avatar` el logo de la ONG (`ngos.foto_perfil`; si no tiene, el de la cuenta). Un voluntario
// sigue con su nombre. Vale para la lista y para el detalle.
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { setupTestServer } = require('./helpers');

describe('GET /api/posts: el autor ONG se muestra como la ONG (§362)', () => {
  let server, db, token;
  const get = (path) => fetch(`${server.baseUrl}${path}`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json());

  before(async () => {
    server = await setupTestServer({ seed: true });
    db = require('../../src/db');
    const r = await fetch(`${server.baseUrl}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'maria@example.com', password: 'Password1' }),
    });
    token = (await r.json()).token;
    await db.run(`UPDATE users SET name='Cuenta de la ONG 1', avatar='https://x.test/cuenta1.jpg' WHERE id='user-ngo-1'`);
    await db.run(`UPDATE ngos SET nombre='ONG Uno', foto_perfil='https://x.test/logo1.jpg' WHERE user_id='user-ngo-1'`);
    await db.run(`UPDATE users SET name='Cuenta de la ONG 2', avatar='https://x.test/cuenta2.jpg' WHERE id='user-ngo-2'`);
    await db.run(`UPDATE ngos SET nombre='ONG Dos', foto_perfil=NULL WHERE user_id='user-ngo-2'`);
    const add = (id, userId, projectId) => db.run(
      'INSERT INTO posts (id, user_id, project_id, caption) VALUES ($1, $2, $3, $4)', [id, userId, projectId, id]);
    await add('post-ong-1', 'user-ngo-1', 'proj-1');
    await add('post-ong-2', 'user-ngo-2', 'proj-2');
    await add('post-vol', 'user-vol-1', 'proj-1');
  });
  after(async () => { if (server) await server.close(); });

  test('en la lista: nombre y logo de la ONG; sin logo, el avatar de la cuenta', async () => {
    const { posts } = await get('/api/posts?limit=50');
    const byId = Object.fromEntries(posts.map((p) => [p.id, p.author]));
    assert.equal(byId['post-ong-1'].name, 'ONG Uno');
    assert.equal(byId['post-ong-1'].avatar, 'https://x.test/logo1.jpg');
    assert.equal(byId['post-ong-2'].name, 'ONG Dos');
    assert.equal(byId['post-ong-2'].avatar, 'https://x.test/cuenta2.jpg');
    assert.equal(byId['post-ong-1'].id, 'user-ngo-1', 'el id sigue siendo el de la cuenta (borrar, "mía")');
  });

  test('un voluntario sigue con su nombre', async () => {
    const { posts } = await get('/api/posts?limit=50');
    const vol = posts.find((p) => p.id === 'post-vol').author;
    const u = await db.get(`SELECT name FROM users WHERE id='user-vol-1'`);
    assert.equal(vol.name, u.name);
  });

  test('en el detalle, lo mismo', async () => {
    const one = await get('/api/posts/post-ong-1');
    assert.equal((one.post || one).author.name, 'ONG Uno');
  });
});
