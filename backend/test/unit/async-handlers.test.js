// test/unit/async-handlers.test.js — un handler async no hace nada fuera de su try.
//
// Express 4 no espera a los handlers async: lo que uno lance fuera del try es una promesa rechazada que nadie atiende,
// y Node termina el proceso. Un solo pedido mal formado deja sin API a todos. Este test lee el código de las rutas.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SRC = path.join(__dirname, '../../src');
const HANDLER = /async \((?:req|_), res(?:, next)?\) => \{$/;
const SKIP = /^\s*(?:\/\/.*|(?:const|let) \w+ = '[^']*';)?$/;   // vacías, comentarios y textos fijos: no pueden lanzar

/** Los handlers de un archivo que hacen algo antes del try o después del catch: ["línea: texto"]. */
function outsideTry(code) {
  const lines = code.split(/\r?\n/);
  const found = [];
  let seen = 0;
  lines.forEach((line, i) => {
    if (!HANDLER.test(line)) return;
    seen += 1;
    const indent = /^ */.exec(line)[0];
    const body = lines.slice(i + 1, lines.findIndex((l, j) => j > i && l.startsWith(`${indent}}`)));
    const work = body.filter((l) => !SKIP.test(l));
    if (work[0] !== `${indent}  try {`) found.push(`${i + 1}: antes del try, ${work[0]?.trim()}`);
    else if (work.at(-1) !== `${indent}  }` && !/^ *\} catch.*\}$/.test(work.at(-1))) found.push(`${i + 1}: después del catch, ${work.at(-1).trim()}`);
  });
  return { found, seen };
}

test('todos los handlers async de las rutas trabajan adentro del try', () => {
  const files = [path.join(SRC, 'index.js'), ...fs.readdirSync(path.join(SRC, 'routes')).map((f) => path.join(SRC, 'routes', f))];
  const found = [];
  let seen = 0;
  for (const f of files) {
    const r = outsideTry(fs.readFileSync(f, 'utf8'));
    seen += r.seen;
    found.push(...r.found.map((x) => `${path.basename(f)}:${x}`));
  }
  assert.ok(seen > 100, `solo encontró ${seen}: el test no estaría probando nada`);
  assert.deepEqual(found, []);
});

test('el control detecta lo que tiene que detectar', () => {
  const handler = (...body) => ["router.get('/', async (req, res) => {", ...body, '});'].join('\n');
  const ok = ['  // un comentario', "  const where = 'GET /';", '  try {', '    res.json({});', '  } catch (err) {', '    res.status(500).json({});', '  }'];
  assert.deepEqual(outsideTry(handler(...ok)), { found: [], seen: 1 });
  assert.equal(outsideTry(handler('  const id = String(req.body.id);', ...ok)).found.length, 1, 'antes del try');
  assert.equal(outsideTry(handler(...ok, '  res.json({});')).found.length, 1, 'después del catch');
  assert.equal(outsideTry(handler('  res.json({});')).found.length, 1, 'sin try');
});
