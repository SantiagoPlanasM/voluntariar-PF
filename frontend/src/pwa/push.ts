// src/pwa/push.ts — notificaciones push de ESTE dispositivo (§365). El navegador da una suscripción y el backend la guarda.
import { api } from '../lib/api';
import { isInstalled, isIos } from './install';

// `serviceWorker.ready` no responde nunca si no hay uno registrado (por ejemplo, en desarrollo): getRegistration sí.
const registration = async () => (await navigator.serviceWorker?.getRegistration()) ?? null;
const current = async () => (await (await registration())?.pushManager?.getSubscription()) ?? null;

export type PushState =
  | 'unavailable'     // el navegador o el servidor no lo tienen: no se ofrece
  | 'needs-install'   // iPhone: solo con la app instalada
  | 'denied'          // bloqueadas en el navegador: hay que cambiarlo ahí
  | 'off' | 'on';

export async function getPushState(): Promise<PushState> {
  const { key } = await api.push.key();
  if (!key) return 'unavailable';
  if (isIos() && !isInstalled()) return 'needs-install';
  if (!('Notification' in window) || !('PushManager' in window) || !(await registration())) return 'unavailable';
  if (Notification.permission === 'denied') return 'denied';
  return Notification.permission === 'granted' && (await current()) ? 'on' : 'off';
}

/** Pide permiso (tiene que venir de un toque) y anota el dispositivo. Si el backend falla, no queda a medias. */
export async function enablePush(): Promise<PushState> {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission === 'denied' ? 'denied' : 'off';
  const reg = await registration();
  const { key } = await api.push.key();
  if (!reg || !key) return 'unavailable';
  // Una suscripción de antes puede ser de otra clave del servidor: se empieza de cero.
  await (await current())?.unsubscribe();
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  try {
    await api.push.subscribe(sub.toJSON());
  } catch (err) {
    await sub.unsubscribe();
    throw err;
  }
  return 'on';
}

export async function disablePush(): Promise<void> {
  const sub = await current();
  if (!sub) return;
  await sub.unsubscribe();   // desde acá el servicio de push ya no entrega, aunque falle el pedido de abajo
  await api.push.unsubscribe(sub.endpoint);
}

/** Con la sesión iniciada: vuelve a anotar el dispositivo si tenía push (el backend lo saca al cambiar la contraseña). */
export async function syncPush(): Promise<void> {
  try {
    const sub = await current();
    if (sub) await api.push.subscribe(sub.toJSON());
  } catch { /* se reintenta la próxima vez que se abre la app */ }
}

/** Al cerrar la sesión: este dispositivo deja de recibir lo de esa cuenta. El backend borra la fila con el primer 410. */
export async function dropPush(): Promise<void> {
  try { await (await current())?.unsubscribe(); } catch { /* sin push, nada que hacer */ }
}
