// @vitest-environment node
// El plugin de la PWA (§365): sw.js autocontenido con la lista de archivos, y un manifest con el que se puede instalar.
import { describe, test, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { compileServiceWorker, fillServiceWorker, manifest, PUBLIC_FILES, pwa, type Out } from './swBuild';
import { APP_NAME } from './brand';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const CODE = 'const d = JSON.parse("__SW_MANIFEST__"); run(d);';
const out = (js = 'x'): Out => ({
  'index.html': { type: 'asset', source: '<html>' },
  'assets/index-1.js': { type: 'chunk', code: js },
  'assets/index-1.css': { type: 'asset', source: 'body{}' },
  'assets/foto.png': { type: 'asset', source: 'png' },
});
const read = (f: string) => f;
const dataIn = (code: string) => {
  let data: unknown;
  new Function('run', code)((d: unknown) => { data = d; });
  return data;
};

describe('sw.js', () => {
  test('compila en un solo archivo, sin imports, y con lugar para la lista', async () => {
    const code = await compileServiceWorker(`${ROOT}src/pwa/sw.ts`);
    expect(code).not.toMatch(/\b(import|export)\b/);   // con un import, el navegador no lo registra
    const { files, version, code: full } = fillServiceWorker(code, out(), read);
    expect(full).toContain(version);
    expect(full).toContain(files[0]);
    expect(full).not.toContain('__SW_MANIFEST__');
  }, 30_000);

  test('guarda index.html, JS, CSS y lo necesario de public; no las imágenes', () => {
    const r = fillServiceWorker(CODE, out(), read);
    expect(r.files).toEqual(['/assets/index-1.css', '/assets/index-1.js', '/index.html', ...PUBLIC_FILES]);
    expect(dataIn(r.code)).toEqual({ files: r.files, version: r.version });
  });

  test('la versión cambia si cambia cualquier contenido, y si no, no', () => {
    const v = (code: string, o: Out, rd = read) => fillServiceWorker(code, o, rd).version;
    const base = v(CODE, out());
    expect(v(CODE, out())).toBe(base);
    expect(v(CODE, out('y'))).not.toBe(base);
    expect(v(CODE, { ...out(), 'index.html': { type: 'asset', source: '<html lang>' } })).not.toBe(base);
    expect(v(`${CODE}//`, out())).not.toBe(base);
    expect(v(CODE, out(), f => `${f}2`)).not.toBe(base);
  });

  test('si falta algo, la compilación falla en vez de publicar una PWA rota', () => {
    expect(() => fillServiceWorker('nada', out(), read)).toThrow(/lista de archivos/);
    const { 'index.html': _, ...rest } = out();
    expect(() => fillServiceWorker(CODE, rest, read)).toThrow(/index\.html/);
  });

  test('el plugin escribe sw.js y manifest.webmanifest, solo al compilar', async () => {
    const plugin = pwa();
    expect(plugin.apply).toBe('build');
    (plugin.configResolved as unknown as (c: object) => void)({ publicDir: `${ROOT}public`, root: ROOT });
    const files: Record<string, string> = {};
    const { handler } = plugin.generateBundle as unknown as { handler: (this: object, o: object, b: Out) => Promise<void> };
    await handler.call({ emitFile: (f: { fileName: string; source: string }) => { files[f.fileName] = f.source; } }, {}, out());
    expect(Object.keys(files).sort()).toEqual(['manifest.webmanifest', 'sw.js']);
    expect(JSON.parse(files['manifest.webmanifest'])).toEqual(manifest);
    expect(files['sw.js']).toContain('/assets/index-1.js');
  }, 30_000);
});

describe('manifest', () => {
  test('lo que hace falta para instalar: nombre, pantalla propia e íconos de 192 y 512 con su tamaño real', () => {
    expect(manifest).toMatchObject({ name: APP_NAME, short_name: APP_NAME, start_url: '/', display: 'standalone' });
    for (const icon of manifest.icons) {
      const png = readFileSync(`${ROOT}public${icon.src}`);
      expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`).toBe(icon.sizes);
    }
    expect(manifest.icons.map(i => `${i.sizes} ${i.purpose}`)).toEqual(['192x192 any', '512x512 any', '512x512 maskable']);
  });

  test('index.html lo enlaza, con el ícono y el nombre para iPhone; los archivos existen', () => {
    const html = readFileSync(`${ROOT}index.html`, 'utf8');
    expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest" />');
    expect(html).toContain(`<meta name="apple-mobile-web-app-title" content="${APP_NAME}" />`);
    expect(html).toContain('href="/icons/apple-touch-icon.png"');
    for (const f of [...PUBLIC_FILES, '/icons/apple-touch-icon.png', '/icons/badge-96.png']) expect(existsSync(`${ROOT}public${f}`), f).toBe(true);
  });
});
