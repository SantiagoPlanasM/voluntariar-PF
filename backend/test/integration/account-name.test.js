// test/integration/account-name.test.js
//
// Con qué nombre aparece una cuenta ante los demás (lib/accountName.js): una ONG o una empresa, con el de su perfil; una
// persona, con el de su cuenta. La insignia va al lado del nombre que se validó, que es el del perfil.
// El acuerdo de patrocinio está en patrocinio-historial.test.js, y las publicaciones en posts-ngo-author.test.js.
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { setupTestServer } = require('./helpers');

describe('Con qué nombre aparece una cuenta ante los demás', () => {
  let server, db;
  const accounts = {};   // maria, ong (Sustentando) y empresa (TechCorp): { id, token }

  const call = (who, path, { method = 'GET', body } = {}) => fetch(`${server.baseUrl}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(who ? { Authorization: `Bearer ${accounts[who].token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
  const ok = async (...args) => {
    const r = await call(...args);
    assert.ok(r.status < 300, `${args[1]}: ${r.status} ${JSON.stringify(r.body)}`);
    return r.body;
  };
  const write = async (from, to) => (await ok(from, '/api/messages', { method: 'POST', body: { to: accounts[to].id, body: 'Hola' } })).message;
  const renameAccount = (who, name) => ok(who, '/api/auth/me', { method: 'PUT', body: { name } });

  /** Cómo ve `viewer` a `other` en los tres lugares del chat: la bandeja, la conversación y un mensaje nuevo que le llega. */
  async function chat(viewer, other) {
    const inbox = (await ok(viewer, '/api/messages/conversations')).conversations.find((c) => c.user.id === accounts[other].id).user;
    const thread = (await ok(viewer, `/api/messages/thread/${accounts[other].id}`)).other;
    assert.deepEqual(thread, inbox, 'la conversación muestra lo mismo que la bandeja');
    return { names: [inbox.name, thread.name, (await write(other, viewer)).sender_name], verified: inbox.verified };
  }

  before(async () => {
    server = await setupTestServer({ seed: true });
    db = require('../../src/db');
    for (const [who, email] of [['maria', 'maria@example.com'], ['ong', 'admin@sustentando.org'], ['empresa', 'admin@techcorp.com']]) {
      const r = await fetch(`${server.baseUrl}/api/auth/login`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'Password1' }),
      }).then((x) => x.json());
      accounts[who] = { id: r.user.id, token: r.token };
    }
    await db.run(`INSERT INTO ngo_validaciones (ngo_id, cuit, personeria, estatuto_id, constancia_id, estado, revisado_at)
      VALUES ('ngo-1','30-71234567-1','fundacion','doc-e','doc-c','aprobada','2026-12-01T10:00:00.000Z')`);
    await write('maria', 'ong');
    await write('maria', 'empresa');
  });
  after(async () => { if (server) await server.close(); });

  test('una ONG validada cambia el nombre de su cuenta: en el chat no cambia nada', async () => {
    await renameAccount('ong', 'Otra Organizacion');
    assert.deepEqual(await chat('maria', 'ong'), { names: ['Sustentando', 'Sustentando', 'Sustentando'], verified: true });
  });

  test('al cambiar el nombre del perfil, el chat muestra el nuevo, ya sin la insignia', async () => {
    await ok('ong', '/api/ngos/me', { method: 'PUT', body: { name: 'Fundación Luna', accept_badge_loss: true } });
    assert.deepEqual(await chat('maria', 'ong'), { names: ['Fundación Luna', 'Fundación Luna', 'Fundación Luna'], verified: false });
  });

  test('una empresa: el de su perfil, no el de su cuenta', async () => {
    await renameAccount('empresa', 'Otra Empresa');
    assert.deepEqual((await chat('maria', 'empresa')).names, ['TechCorp', 'TechCorp', 'TechCorp']);
    await ok('empresa', '/api/empresas/me', { method: 'PUT', body: { name: 'TechCorp Argentina' } });
    assert.deepEqual((await chat('maria', 'empresa')).names, ['TechCorp Argentina', 'TechCorp Argentina', 'TechCorp Argentina']);
  });

  test('una persona: el de su cuenta', async () => {
    await renameAccount('maria', 'María Gómez');
    assert.deepEqual((await chat('ong', 'maria')).names, ['María Gómez', 'María Gómez', 'María Gómez']);
  });

  test('los comentarios de un voluntariado: al publicarlos, en el detalle y en Inicio', async () => {
    const expected = {
      maria: (await db.get('SELECT name FROM users WHERE id=$1', [accounts.maria.id])).name,
      ong: (await db.get('SELECT nombre FROM ngos WHERE user_id=$1', [accounts.ong.id])).nombre,
      empresa: (await db.get('SELECT nombre FROM empresas WHERE user_id=$1', [accounts.empresa.id])).nombre,
    };
    const accountNames = await db.all('SELECT name FROM users WHERE id IN ($1,$2)', [accounts.ong.id, accounts.empresa.id]);
    for (const { name } of accountNames) assert.ok(!Object.values(expected).includes(name), 'la cuenta y el perfil tienen que llamarse distinto');

    for (const who of Object.keys(expected)) {
      const { comment } = await ok(who, '/api/projects/proj-1/comments', { method: 'POST', body: { comment: 'Nos vemos el sábado' } });
      assert.equal(comment.user_name, expected[who], who);
    }
    await ok('maria', '/api/follows/project/proj-1', { method: 'POST' });
    const detail = (await ok('maria', '/api/projects/proj-1')).project.comments;
    const feed = (await ok('maria', '/api/follows/feed')).projects.find((p) => p.id === 'proj-1').recent_comments;
    for (const [where, comments] of Object.entries({ detail, feed })) {
      const names = Object.fromEntries(comments.map((c) => [c.user_id, c.user_name]));
      for (const who of Object.keys(expected)) assert.equal(names[accounts[who].id], expected[who], `${where}: ${who}`);
    }
  });
});
