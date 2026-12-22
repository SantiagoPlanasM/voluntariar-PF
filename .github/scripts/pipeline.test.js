// .github/scripts/pipeline.test.js — dos cosas del pipeline que, si se rompen, no avisan solas:
//   - main exige un solo control, "Todo en verde": un trabajo del CI que no esté en su `needs` puede fallar y el pull
//     request se deja mergear igual;
//   - deploy.yml se dispara por el nombre del CI: si se renombra, deja de publicar sin ningún error.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const workflow = (file) => fs.readFileSync(path.join(__dirname, '../workflows', file), 'utf8').replaceAll('\r\n', '\n');

// Los trabajos de un workflow: { id: texto del bloque }. Alcanza con la sangría; no hace falta un lector de YAML.
function jobsOf(text) {
  const jobs = {};
  for (const block of text.split('\njobs:\n')[1].split(/^(?= {2}[\w-]+:$)/m)) {
    const id = /^ {2}([\w-]+):$/m.exec(block);
    if (id) jobs[id[1]] = block;
  }
  return jobs;
}

test('"Todo en verde" espera a todos los demás trabajos del CI y corre aunque alguno falle', () => {
  const jobs = jobsOf(workflow('ci.yml'));
  const gate = Object.keys(jobs).find((id) => /^ {4}name: Todo en verde$/m.test(jobs[id]));
  assert.ok(gate, 'ci.yml no tiene un trabajo llamado "Todo en verde", el que exige la rama main');

  const needs = /^ {4}needs: \[([^\]]*)\]/m.exec(jobs[gate])?.[1].split(',').map((s) => s.trim()) ?? [];
  assert.deepEqual(needs.sort(), Object.keys(jobs).filter((id) => id !== gate).sort());
  // Un trabajo salteado cuenta como aprobado para GitHub: sin always(), una etapa en rojo lo saltearía.
  assert.match(jobs[gate], /^ {4}if: always\(\)$/m);
});

test('deploy.yml se dispara con el nombre que tiene el CI', () => {
  const name = /^name: (.+?)(?: +#.*)?$/m.exec(workflow('ci.yml'))[1];
  assert.match(workflow('deploy.yml'), new RegExp(`^ {4}workflows: \\[${name}\\]$`, 'm'));
});
