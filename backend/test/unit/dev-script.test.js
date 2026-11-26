// test/unit/dev-script.test.js
//
// §352: `npm run dev` usaba `node --watch`, que vigila también cada archivo de node_modules que la API carga. En
// Windows reinició la API sola dos veces (§308: "Change detected" en node_modules, sin cambios en el código). Con
// `--watch-path=./src` solo reinicia cuando cambia el código propio (probado tocando un archivo de dotenv y uno de
// src: el primero ya no reinicia, el segundo sí).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const pkg = require('../../package.json');

test('npm run dev vigila solo src (no node_modules)', () => {
  assert.equal(pkg.scripts.dev, 'node --watch-path=./src src/index.js');
});

test('npm start sigue sin watcher (es lo que corre producción)', () => {
  assert.equal(pkg.scripts.start, 'node src/index.js');
});
