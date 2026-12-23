// @vitest-environment node
// Las cabeceras de seguridad con las que se sirve el sitio están fuera del código: en nginx.conf (la imagen de Docker) y en
// render.yaml (producción). Acá se controla que dejen pasar lo que la app usa y que las dos digan lo mismo. Lo que falte en la
// política, el navegador lo bloquea sin que la app se entere.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { GEOCODER_URL } from './api';
import { GSI_SRC } from './googleSignIn';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const read = (file: string) => readFileSync(ROOT + file, 'utf8').replaceAll('\r\n', '\n');

const headers = new Map([...read('nginx.conf').matchAll(/^ *add_header (\S+) "(.+)" always;$/gm)].map(([, name, value]) => [name, value]));
const policy = new Map((headers.get('Content-Security-Policy') ?? '').split(';').map(d => {
  const [name, ...sources] = d.trim().split(' ');
  return [name, sources];
}));

describe('cabeceras del sitio', () => {
  test('la política deja correr el script que elige el tema antes de pintar', () => {
    // Es el único escrito adentro de index.html: la política lo reconoce por el hash de su texto. Si lo cambiás, cambia el hash.
    const scripts = [...read('index.html').matchAll(/<script>([^]*?)<\/script>/g)].map(([, text]) => text);
    expect(scripts.map(text => `'sha256-${createHash('sha256').update(text).digest('base64')}'`))
      .toEqual(policy.get('script-src')?.filter(s => s.startsWith("'sha256-")));
    expect(policy.get('script-src')).not.toContain("'unsafe-inline'");
  });

  test('la política deja pasar lo que la app pide a otros sitios', () => {
    expect(policy.get('script-src')).toContain(GSI_SRC);
    expect(policy.get('connect-src')).toContain(new URL(GEOCODER_URL).origin);
    expect(policy.get('connect-src')).toContain('__API__');   // la completa el Dockerfile, con la dirección de esa copia
    // Fotos y mapas de cualquier sitio con https, y la vista previa de una foto antes de subirla.
    expect(policy.get('img-src')).toEqual(expect.arrayContaining(["'self'", 'https:', 'blob:']));
  });

  test('ninguna otra página puede mostrar el sitio adentro', () => {
    expect(policy.get('frame-ancestors')).toEqual(["'none'"]);
    expect(headers.get('X-Frame-Options')).toBe('DENY');
  });

  test('la ubicación, que usa el mapa, queda permitida', () => {
    expect(headers.get('Permissions-Policy')).toContain('geolocation=(self)');
  });

  test('las demás', () => {
    expect(headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(headers.get('Strict-Transport-Security')).toBe('max-age=31536000');
  });

  test('producción manda las mismas, con su API; la política, en modo aviso', () => {
    const yaml = read('../render.yaml');
    const api = /key: VITE_API_URL\n *value: (\S+)\/api$/m.exec(yaml)?.[1] ?? '';
    const { 'Content-Security-Policy': csp, ...rest } = Object.fromEntries(headers);
    expect(Object.fromEntries([...yaml.matchAll(/^ *- path: \/\*\n *name: (\S+)\n *value: "(.+)"$/gm)].map(([, name, value]) => [name, value])))
      .toEqual({ ...rest, 'Content-Security-Policy-Report-Only': csp.replace('__API__', `${api} ${api.replace('http', 'ws')}`) });
  });
});
