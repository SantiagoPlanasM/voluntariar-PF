// @vitest-environment node
// El service worker (§365), con un scope de mentira. Criterio de aceptación:
//  - instalar guarda los archivos preguntando al sitio si cambiaron, y no guarda nada si alguno ya no está; activar borra solo
//    las versiones viejas de la app;
//  - abrir una pantalla: la red si responde (aunque sea un 404); sin red o si tarda, el index.html guardado;
//  - la API (otro origen) y lo que no es GET no se tocan nunca;
//  - push: siempre muestra algo; al tocarlo abre o enfoca la app, y solo en una ruta propia.
import { describe, test, expect, vi } from 'vitest';
import { installHandlers, safePath, type SwClient, type SwScope } from './swHandlers';

const ORIGIN = 'https://sitio.test';
const FILES = ['/index.html', '/assets/a.js'];

function setup({ windows = [] as SwClient[], waitMs = 30 } = {}) {
  const stores: Record<string, Record<string, Response>> = { 'app-vieja': {}, 'otra-cosa': {} };
  const added: Request[] = [];
  /** Lo que contesta el sitio al instalar: cada archivo con su tipo y las cabeceras de seguridad. */
  const file = (r: Request) => {
    const path = new URL(r.url).pathname;
    added.push(r);
    return new Response(`guardado ${path}`, { headers: { 'Content-Type': path === '/index.html' ? 'text/html; charset=utf-8' : 'application/javascript', 'X-Frame-Options': 'DENY' } });
  };
  const handlers: Record<string, (e: unknown) => void> = {};
  const sw = {
    location: { origin: ORIGIN },
    caches: {
      open: async (n: string) => {
        stores[n] ??= {};
        return {
          put: async (p: string, r: Response) => { stores[n][p] = r; },
          match: async (p: string) => stores[n][p]?.clone(),
        };
      },
      keys: async () => Object.keys(stores),
      delete: async (n: string) => delete stores[n],
    },
    clients: { claim: vi.fn(async () => {}), matchAll: vi.fn(async () => windows), openWindow: vi.fn(async () => null) },
    registration: { showNotification: vi.fn(async () => {}) },
    skipWaiting: vi.fn(async () => {}),
    fetch: vi.fn<(r: Request) => Promise<Response>>(async r => (r instanceof Request ? file(r) : new Response('de la red'))),
    addEventListener: (type: string, fn: (e: never) => void) => { handlers[type] = fn as (e: unknown) => void; },
  };
  installHandlers(sw as unknown as SwScope, FILES, 'v2', waitMs);
  const extend = async (type: string, event: Record<string, unknown> = {}) => {
    let p: Promise<unknown> | undefined;
    handlers[type]({ ...event, waitUntil: (x: Promise<unknown>) => { p = x; } });
    await p;
  };
  /** Devuelve el texto de la respuesta, o null si el service worker no se metió. */
  const get = async (url: string, { mode = 'cors', method = 'GET' } = {}) => {
    let r: Promise<Response> | null = null;
    handlers.fetch({ request: { url, mode, method }, respondWith: (x: Promise<Response>) => { r = x; } });
    return r === null ? null : (await (r as Promise<Response>)).text();
  };
  return { sw, stores, added, file, handlers, extend, get };
}

describe('archivos guardados', () => {
  test('instalar guarda la lista, y lo que la página ya bajó no se baja de nuevo; no toma el control sola', async () => {
    const t = setup();
    await t.extend('install');
    expect(t.added.map(r => r.url)).toEqual(FILES.map(f => ORIGIN + f));
    expect(Object.keys(t.stores['app-v2'])).toEqual(FILES);
    expect(t.stores['app-v2']['/index.html'].headers.get('X-Frame-Options')).toBe('DENY');   // la copia sigue protegida
    expect(t.added.every(r => r.cache === 'no-cache')).toBe(true);   // pregunta siempre: si no cambió, la respuesta viene vacía
    expect(t.sw.skipWaiting).not.toHaveBeenCalled();
  });

  test.each([
    ['por un archivo que ya no está, el sitio contesta index.html', () => new Response('<html>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } })],
    ['un error del sitio', () => new Response('', { status: 503 })],
    ['sin red', () => { throw new TypeError('Failed to fetch'); }],
    ['la red se corta a mitad del archivo', () => new Response(new ReadableStream({ start: c => c.error(new TypeError('network error')) }))],
  ])('si falta uno no se instala, y sigue la versión que estaba: %s', async (_, answer) => {
    const t = setup();
    t.sw.fetch.mockImplementation(async r => (r.url.endsWith('/assets/a.js') ? answer() : t.file(r)));
    await expect(t.extend('install')).rejects.toThrow();
    expect(t.stores).not.toHaveProperty('app-v2');
  });

  test('activar borra las versiones viejas de la app y nada más', async () => {
    const t = setup();
    await t.extend('install');
    await t.extend('activate');
    expect(Object.keys(t.stores).sort()).toEqual(['app-v2', 'otra-cosa']);
    expect(t.sw.clients.claim).toHaveBeenCalledTimes(1);
  });

  test('"Actualizar" (SKIP_WAITING) la activa; otro mensaje no', () => {
    const t = setup();
    t.handlers.message({ data: { type: 'OTRO' } });
    t.handlers.message({});
    expect(t.sw.skipWaiting).not.toHaveBeenCalled();
    t.handlers.message({ data: { type: 'SKIP_WAITING' } });
    expect(t.sw.skipWaiting).toHaveBeenCalledTimes(1);
  });
});

describe('pedidos', () => {
  test('abrir una pantalla con red: la de la red, aunque esté guardada', async () => {
    const t = setup();
    await t.extend('install');
    expect(await t.get(`${ORIGIN}/feed`, { mode: 'navigate' })).toBe('de la red');
  });

  test('sin red: el index.html guardado, en cualquier ruta', async () => {
    const t = setup();
    await t.extend('install');
    t.sw.fetch.mockRejectedValue(new TypeError('Failed to fetch'));
    expect(await t.get(`${ORIGIN}/project/5`, { mode: 'navigate' })).toBe('guardado /index.html');
  });

  test('la red no responde: pasada la espera, lo guardado', async () => {
    const t = setup();
    await t.extend('install');
    t.sw.fetch.mockReturnValue(new Promise(() => {}));
    expect(await t.get(`${ORIGIN}/`, { mode: 'navigate' })).toBe('guardado /index.html');
  });

  test('tarda y no hay nada guardado: espera a la red; y si falla, falla', async () => {
    const t = setup({ waitMs: 5 });
    t.sw.fetch.mockReturnValue(new Promise(r => { setTimeout(() => r(new Response('tarde')), 30); }));
    expect(await t.get(`${ORIGIN}/`, { mode: 'navigate' })).toBe('tarde');
    t.sw.fetch.mockRejectedValue(new TypeError('sin red'));
    await expect(t.get(`${ORIGIN}/`, { mode: 'navigate' })).rejects.toThrow('sin red');
  });

  test('un archivo de la lista sale de lo guardado; si falta, de la red', async () => {
    const t = setup();
    expect(await t.get(`${ORIGIN}/assets/a.js`)).toBe('de la red');
    await t.extend('install');
    t.sw.fetch.mockClear();
    expect(await t.get(`${ORIGIN}/assets/a.js`)).toBe('guardado /assets/a.js');
    expect(t.sw.fetch).not.toHaveBeenCalled();
  });

  test('no se mete con la API, con otros sitios, con un POST ni con archivos fuera de la lista', async () => {
    const t = setup();
    await t.extend('install');
    expect(await t.get('https://api.test/api/projects')).toBeNull();
    expect(await t.get('https://api.test/index.html', { mode: 'navigate' })).toBeNull();
    expect(await t.get(`${ORIGIN}/assets/a.js`, { method: 'POST' })).toBeNull();
    expect(await t.get(`${ORIGIN}/volunteers_hero_bg.png`)).toBeNull();
  });
});

describe('push', () => {
  const push = (data: unknown) => ({ data: data === undefined ? null : { json: () => { if (data === 'roto') throw new SyntaxError('x'); return data; } } });

  test('muestra el título, el texto y guarda a dónde ir', async () => {
    const t = setup();
    await t.extend('push', push({ title: '¡Te aceptaron!', body: 'En "Huerta"', url: '/notifications' }));
    expect(t.sw.registration.showNotification).toHaveBeenCalledWith('¡Te aceptaron!',
      expect.objectContaining({ body: 'En "Huerta"', data: { url: '/notifications' } }));
  });

  test.each([['sin cuerpo', undefined], ['cuerpo roto', 'roto'], ['null', null], ['vacío', { title: '' }]])('%s: muestra el aviso genérico', async (_n, data) => {
    const t = setup();
    await t.extend('push', push(data));
    expect(t.sw.registration.showNotification).toHaveBeenCalledWith('Sumate', expect.objectContaining({ body: 'Tenés una notificación nueva.', data: { url: '/' } }));
  });

  const click = (url?: unknown) => ({ notification: { close: vi.fn(), data: url === undefined ? null : { url } } });

  test('tocarla con la app cerrada la abre ahí', async () => {
    const t = setup();
    const e = click('/ngo/notifications');
    await t.extend('notificationclick', e);
    expect(e.notification.close).toHaveBeenCalled();
    expect(t.sw.clients.openWindow).toHaveBeenCalledWith('/ngo/notifications');
  });

  test('con la app abierta: la trae al frente y le dice a dónde ir, sin otra ventana', async () => {
    const win = { focus: vi.fn(async () => {}), postMessage: vi.fn() };
    const t = setup({ windows: [win] });
    await t.extend('notificationclick', click('/notifications'));
    expect(win.postMessage).toHaveBeenCalledWith({ type: 'OPEN', url: '/notifications' });
    expect(win.focus).toHaveBeenCalled();
    expect(t.sw.clients.openWindow).not.toHaveBeenCalled();
  });

  test('nunca sale de la app', async () => {
    const t = setup();
    await t.extend('notificationclick', click('https://evil.test'));
    await t.extend('notificationclick', click());
    expect(t.sw.clients.openWindow.mock.calls).toEqual([['/'], ['/']]);
    for (const bad of ['//evil.test', '/\\evil.test', 'evil', '', null, 5]) expect(safePath(bad)).toBe('/');
    expect(safePath('/a/b?c=1')).toBe('/a/b?c=1');
  });
});
