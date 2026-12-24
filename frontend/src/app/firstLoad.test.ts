// @vitest-environment node
// Lo que baja quien entra por primera vez: lo que main.tsx importa en forma estática, directa o indirectamente. Basta un
// `import` de más en una pantalla de la portada para que un panel entero vuelva al archivo inicial, y a simple vista no se nota.
import { describe, test, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('..', import.meta.url));
// `import type` no llega al navegador. Un `import('...')` es otra bajada, que recién se pide al abrir la pantalla.
const STATIC = /^(?:import|export)\s+(?!type\b)(?:[\w\s{},*]+\sfrom\s+)?['"]([^'"]+)['"]/gm;
const LAZY = /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g;
const read = (file: string) => readFileSync(file, 'utf8');
const resolve = (from: string, spec: string) =>
  ['.tsx', '.ts', ''].map(ext => join(dirname(from), spec + ext)).find(existsSync) ?? '';

function firstLoad() {
  const files = new Set<string>();
  const packages = new Set<string>();
  const visit = (file: string) => {
    if (files.has(file)) return;
    files.add(file);
    if (!/\.tsx?$/.test(file)) return;
    for (const [, spec] of read(file).matchAll(STATIC)) {
      if (spec.startsWith('.')) visit(resolve(file, spec));
      else packages.add(spec);
    }
  };
  visit(join(SRC, 'main.tsx'));
  return { screens: [...files].map(f => basename(f, '.tsx')), packages: [...packages] };
}

describe('la carga inicial', () => {
  const { screens, packages } = firstLoad();

  test('trae la portada y lo que se toca desde ahí: Explorar y la ficha de un voluntariado', () => {
    expect(screens).toEqual(expect.arrayContaining(['PublicFeed', 'ExploreScreen', 'ProjectDetails', 'AppShell', 'AuthModal']));
  });

  test('no trae los paneles, el mapa, el certificado ni los gráficos', () => {
    const heavy = ['NGODashboard', 'NGOKPIs', 'CreateVoluntariado', 'CompanyOwnProfile', 'CompanyDashboard', 'AdminValidations', 'CertificatePage', 'ProjectMap'];
    expect(heavy.filter(name => screens.includes(name))).toEqual([]);
    expect(packages).not.toContain('leaflet');
  });

  test('ninguna pantalla que se baja al abrirla está también acá', () => {
    const routes = join(SRC, 'app/routes.tsx');
    const lazy = [...read(routes).matchAll(LAZY)].map(([, spec]) => basename(spec));
    expect(lazy.length).toBeGreaterThan(25);
    expect(lazy.filter(name => screens.includes(name))).toEqual([]);
  });
});
