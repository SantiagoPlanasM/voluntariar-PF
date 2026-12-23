// test/unit/clientIp.test.js — de dónde sale la dirección de quien pide (lib/clientIp.js).
const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { clientIp } = require('../../src/lib/clientIp');

const saved = process.env.RENDER;
beforeEach(() => { delete process.env.RENDER; });
after(() => { if (saved === undefined) delete process.env.RENDER; else process.env.RENDER = saved; });

const req = (header) => ({ ip: '10.0.0.1', get: (name) => (name === 'cf-connecting-ip' ? header : undefined) });

test('en Render, la que agrega Cloudflare; si un pedido llega sin ella, req.ip', () => {
  process.env.RENDER = 'true';
  assert.equal(clientIp(req('203.0.113.7')), '203.0.113.7');
  assert.equal(clientIp(req(undefined)), '10.0.0.1');
});

test('fuera de Render, siempre req.ip', () => {
  assert.equal(clientIp(req('203.0.113.7')), '10.0.0.1');
});

test('nadie más usa req.ip: los topes por dirección pasan por clientIp', () => {
  const src = path.join(__dirname, '../../src');
  const files = fs.readdirSync(src, { recursive: true }).filter((f) => f.endsWith('.js'));
  assert.ok(files.length > 50, `solo encontró ${files.length}`);
  const code = (f) => fs.readFileSync(path.join(src, f), 'utf8').replace(/^\s*\/\/.*$/gm, '');
  assert.deepEqual(files.filter((f) => /\breq\.ips?\b/.test(code(f))), [path.join('lib', 'clientIp.js')]);
});
