// src/pwa/install.ts — instalar la app en el dispositivo (§365).
// Chrome y Edge avisan que se puede con `beforeinstallprompt`, una sola vez y apenas carga: por eso se escucha desde
// main.tsx (watchInstall) y no desde la pantalla. Safari en iPhone no lo tiene: se instala a mano desde Compartir.
import { useSyncExternalStore } from 'react';

interface InstallPromptEvent extends Event { prompt(): Promise<unknown> }

let deferred: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const set = (e: InstallPromptEvent | null) => { deferred = e; listeners.forEach(fn => fn()); };
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

export function watchInstall() {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); set(e as InstallPromptEvent); });
  window.addEventListener('appinstalled', () => set(null));
}

export const isInstalled = () =>
  (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches) ||
  (navigator as { standalone?: boolean }).standalone === true;   // Safari en iPhone

/** iPhone o iPad (el iPad se presenta como Mac, pero con pantalla táctil). */
export const isIos = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

export async function promptInstall() {
  const e = deferred;
  if (!e) return;
  set(null);   // el navegador deja usarlo una sola vez
  await e.prompt();
}

export type InstallState = 'installed' | 'ready' | 'ios' | 'unavailable';

export function useInstall(): InstallState {
  const ready = useSyncExternalStore(subscribe, () => deferred !== null);
  if (isInstalled()) return 'installed';
  if (ready) return 'ready';
  return isIos() ? 'ios' : 'unavailable';
}
