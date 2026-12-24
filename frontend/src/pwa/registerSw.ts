// src/pwa/registerSw.ts — registra el service worker y avisa cuando hay una versión nueva esperando (§365).
import { safePath } from './swHandlers';

const CHECK_EVERY_MS = 60 * 60 * 1000;

let started = false;
let waiting: ServiceWorker | null = null;
let reloadOnChange = false;
const listeners = new Set<() => void>();

export const onUpdate = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const hasUpdate = () => waiting !== null;

/** "Actualizar": la versión nueva toma el control y recién ahí se recarga. */
export function applyUpdate() {
  if (!waiting) return;
  reloadOnChange = true;
  waiting.postMessage({ type: 'SKIP_WAITING' });
}

function found(worker: ServiceWorker) {
  waiting = worker;
  listeners.forEach(fn => fn());
}

/** Una vez por carga de la página. `navigate`: a dónde ir al tocar una notificación con la app ya abierta. `reload` se
 *  reemplaza en los tests. */
export async function registerSw(navigate: (path: string) => void, reload = () => window.location.reload()) {
  const container = navigator.serviceWorker;
  if (!container || started) return;
  started = true;
  container.addEventListener('message', (e: MessageEvent) => {
    if (e.data?.type === 'OPEN') navigate(safePath(e.data.url));
  });
  // La primera instalación también cambia el controlador: solo se recarga si la persona tocó "Actualizar".
  container.addEventListener('controllerchange', () => {
    if (!reloadOnChange) return;
    reloadOnChange = false;
    reload();
  });
  try {
    const reg = await container.register('/sw.js');
    if (reg.waiting && container.controller) found(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const next = reg.installing;
      next?.addEventListener('statechange', () => {
        if (next.state === 'installed' && container.controller) found(next);   // sin controlador: es la primera vez
      });
    });
    // Una app instalada puede quedar días abierta: se vuelve a preguntar al traerla al frente, a lo sumo una vez por hora.
    let last = Date.now();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < CHECK_EVERY_MS) return;
      last = Date.now();
      reg.update().catch(() => {});   // sin conexión: la próxima
    });
  } catch (err) {
    console.warn('[pwa] no se pudo registrar el service worker', err);   // la app anda igual, sin PWA
  }
}
