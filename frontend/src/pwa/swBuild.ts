// src/pwa/swBuild.ts — plugin de Vite de la PWA (§365): manifest.webmanifest y los archivos que guarda el service worker.
// Propio y no vite-plugin-pwa: es poco código y así no se suma Workbox.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { build, type Plugin } from 'vite';
import { APP_NAME } from './brand';

/** De public/, lo que la app necesita para abrir sin conexión (no la foto de portada: pesa 1 MB). */
export const PUBLIC_FILES = ['/favicon.svg', '/icons/icon-192.png', '/fonts/PlusJakartaSans-latin.woff2'];

export const manifest = {
  id: '/',
  name: APP_NAME,
  short_name: APP_NAME,
  description: 'Voluntariados, ONG y empresas en un solo lugar.',
  lang: 'es-AR',
  start_url: '/',
  scope: '/',
  display: 'standalone',
  background_color: '#ffffff',
  theme_color: '#ffffff',
  icons: [
    { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
};

const PLACEHOLDER = /(["'`])__SW_MANIFEST__\1/;

type OutFile = { type: 'chunk'; code: string } | { type: 'asset'; source: string | Uint8Array };
export type Out = Record<string, OutFile>;

/**
 * Compila sw.ts en UN archivo, sin imports. Va aparte de la app a propósito: como segunda entrada de la misma
 * compilación, Rollup separa lo que comparten y deja un `import` en sw.js, y así el navegador no lo registra.
 */
export async function compileServiceWorker(entry: string): Promise<string> {
  const result = await build({
    configFile: false,
    publicDir: false,
    logLevel: 'error',
    build: { write: false, rollupOptions: { input: entry, output: { format: 'iife', entryFileNames: 'sw.js' } } },
  });
  return (result as { output: { code: string }[] }).output[0].code;
}

/** Completa el código de sw.js con los archivos a guardar y la versión, que sale del contenido: sin cambios, es la misma. */
export function fillServiceWorker(code: string, out: Out, readPublic: (file: string) => string | Uint8Array) {
  if (!PLACEHOLDER.test(code)) throw new Error('PWA: sw.js no tiene dónde poner la lista de archivos');
  if (!out['index.html']) throw new Error('PWA: falta index.html en la salida');
  const built = Object.keys(out).filter(f => /(^index\.html|\.(js|css|woff2))$/.test(f)).sort((a, b) => a.localeCompare(b, 'en'));
  const hash = createHash('sha256').update(code);
  for (const f of built) {
    const o = out[f];
    hash.update(f).update(o.type === 'chunk' ? o.code : o.source);
  }
  for (const f of PUBLIC_FILES) hash.update(f).update(readPublic(f));
  const data = { files: [...built.map(f => `/${f}`), ...PUBLIC_FILES], version: hash.digest('hex').slice(0, 12) };
  return { ...data, code: code.replace(PLACEHOLDER, () => JSON.stringify(JSON.stringify(data))) };
}

export function pwa(): Plugin {
  let publicDir = '';
  let entry = '';
  return {
    name: 'pwa',
    apply: 'build',
    enforce: 'post',
    configResolved(config) {
      publicDir = config.publicDir;
      entry = join(config.root, 'src/pwa/sw.ts');
    },
    generateBundle: {
      order: 'post',   // después de que Vite escribe index.html
      async handler(_, bundle) {
        const sw = fillServiceWorker(await compileServiceWorker(entry), bundle as unknown as Out, f => readFileSync(join(publicDir, f)));
        this.emitFile({ type: 'asset', fileName: 'sw.js', source: sw.code });
        this.emitFile({ type: 'asset', fileName: 'manifest.webmanifest', source: JSON.stringify(manifest) });
      },
    },
  };
}
