// src/pwa/swHandlers.ts — qué hace el service worker (PWA, §365). sw.ts lo instala; acá está la lógica, con tests.
//
//  - Guarda los archivos de la app, con todas sus pantallas (index.html, JS, CSS, fuentes e íconos), una caché por versión.
//  - Abrir una pantalla: primero la red; si no hay o tarda, el index.html guardado. Así, con conexión, siempre entra la
//    última versión desplegada.
//  - La API NUNCA se guarda: está en otro origen y acá no se toca. Cupos o donaciones viejas serían datos falsos.
//  - Una versión nueva espera a que la persona toque "Actualizar" (mensaje SKIP_WAITING): no cambia sola a mitad de uso.
//  - Push: muestra la notificación y, al tocarla, abre la pantalla de notificaciones.
import { APP_NAME } from './brand';

/** Lo que se usa del scope del service worker (la lib "WebWorker" de TypeScript choca con "DOM"). */
export interface SwClient { focus(): Promise<unknown>; postMessage(msg: unknown): void }
export interface SwScope {
  location: { origin: string };
  caches: Pick<CacheStorage, 'open' | 'keys' | 'delete'>;
  clients: {
    claim(): Promise<void>;
    matchAll(o: { type: 'window'; includeUncontrolled: boolean }): Promise<readonly SwClient[]>;
    openWindow(url: string): Promise<unknown>;
  };
  registration: { showNotification(title: string, options: NotificationOptions): Promise<void> };
  skipWaiting(): Promise<void>;
  fetch(req: Request): Promise<Response>;
  addEventListener(type: string, fn: (event: never) => void): void;
}
interface Extendable { waitUntil(p: Promise<unknown>): void }
interface FetchEvt { request: Request; respondWith(r: Promise<Response>): void }
interface PushEvt extends Extendable { data: { json(): unknown } | null }
interface ClickEvt extends Extendable { notification: { close(): void; data?: { url?: unknown } | null } }

export const CACHE_PREFIX = 'app-';
export const SHELL = '/index.html';
/** Con una red que no responde, cuánto se espera antes de abrir con lo guardado. */
export const NETWORK_WAIT_MS = 4000;

/** Solo una ruta de esta app: ni otro sitio ni "//otro.com". */
export const safePath = (url: unknown): string =>
  typeof url === 'string' && /^\/(?![/\\])/.test(url) ? url : '/';

export function installHandlers(sw: SwScope, files: string[], version: string, waitMs = NETWORK_WAIT_MS) {
  const name = CACHE_PREFIX + version;
  const saved = async (path: string) => (await sw.caches.open(name)).match(path);

  /** Un archivo entero, con sus cabeceras. `no-cache`: pregunta si cambió, y lo que la página ya bajó no se baja de nuevo. */
  async function download(file: string): Promise<Response> {
    const res = await sw.fetch(new Request(new URL(file, sw.location.origin), { cache: 'no-cache' }));
    // Si justo hubo otro deploy, el archivo ya no está y el sitio contesta index.html con un 200. Guardado con ese nombre
    // dejaría la app en blanco: esta versión no se instala y sigue la que estaba.
    const isPage = res.headers.get('content-type')?.startsWith('text/html');
    if (!res.ok || (isPage && file !== SHELL)) throw new Error(`el sitio no tiene ${file}`);
    return new Response(await res.blob(), res);
  }

  sw.addEventListener('install', (e: Extendable) => {
    e.waitUntil((async () => {
      const all = await Promise.all(files.map(download));
      const cache = await sw.caches.open(name);
      await Promise.all(files.map((f, i) => cache.put(f, all[i])));
    })());
  });

  sw.addEventListener('activate', (e: Extendable) => {
    e.waitUntil((async () => {
      const old = (await sw.caches.keys()).filter(k => k.startsWith(CACHE_PREFIX) && k !== name);
      await Promise.all(old.map(k => sw.caches.delete(k)));
      await sw.clients.claim();
    })());
  });

  sw.addEventListener('message', (e: { data?: { type?: string } }) => {
    if (e.data?.type === 'SKIP_WAITING') void sw.skipWaiting();
  });

  async function openScreen(req: Request): Promise<Response> {
    const network = sw.fetch(req);
    network.catch(() => {});   // si gana la espera, que el fallo posterior no quede suelto
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        network,
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('sin respuesta')), waitMs); }),
      ]);
    } catch {
      return (await saved(SHELL)) ?? network;
    } finally {
      clearTimeout(timer);
    }
  }

  sw.addEventListener('fetch', (e: FetchEvt) => {
    const { request } = e;
    const url = new URL(request.url);
    if (request.method !== 'GET' || url.origin !== sw.location.origin) return;
    if (request.mode === 'navigate') e.respondWith(openScreen(request));
    else if (files.includes(url.pathname)) e.respondWith(saved(url.pathname).then(r => r ?? sw.fetch(request)));
  });

  sw.addEventListener('push', (e: PushEvt) => {
    let msg: { title?: unknown; body?: unknown; url?: unknown } = {};
    try { msg = (e.data?.json() as typeof msg) ?? {}; } catch { /* sin cuerpo o no es JSON: el aviso genérico */ }
    // Siempre se muestra algo: los navegadores cancelan el permiso si llega un push y no hay aviso.
    e.waitUntil(sw.registration.showNotification(typeof msg.title === 'string' && msg.title ? msg.title : APP_NAME, {
      body: typeof msg.body === 'string' ? msg.body : 'Tenés una notificación nueva.',
      icon: '/icons/icon-192.png',
      badge: '/icons/badge-96.png',
      data: { url: safePath(msg.url) },
    }));
  });

  sw.addEventListener('notificationclick', (e: ClickEvt) => {
    e.notification.close();
    const url = safePath(e.notification.data?.url);
    e.waitUntil((async () => {
      const [open] = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true });
      if (!open) return sw.clients.openWindow(url);
      open.postMessage({ type: 'OPEN', url });   // navega sin recargar (registerSw.ts)
      return open.focus();
    })());
  });
}
