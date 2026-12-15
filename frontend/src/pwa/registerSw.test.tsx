// Registro del service worker y avisos (§365). Criterio de aceptación:
//  - la primera instalación no avisa ni recarga; una versión nueva avisa, y solo recarga si la persona toca "Actualizar";
//  - tocar una notificación con la app abierta navega a una ruta propia; sin service worker o si falla, la app anda igual;
//  - "Sin conexión" aparece y se va con la conexión.
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';

type Fn = (e?: unknown) => void;
class Emitter {
  on: Record<string, Fn[]> = {};
  addEventListener(t: string, fn: Fn) { (this.on[t] ??= []).push(fn); }
  emit(t: string, e?: unknown) { act(() => { for (const fn of this.on[t] ?? []) fn(e); }); }
}
class Worker extends Emitter { state = 'installing'; postMessage = vi.fn(); }
class Reg extends Emitter { waiting: Worker | null = null; installing: Worker | null = null; update = vi.fn(async () => {}); }
class Container extends Emitter { controller: object | null = null; reg = new Reg(); register = vi.fn(async () => this.reg); }

let sw: Container;
const navigate = vi.fn();
const reload = vi.fn();
const setSw = (v: unknown) => Object.defineProperty(navigator, 'serviceWorker', { value: v, configurable: true });

// El estado es del módulo: cada test lo carga de nuevo.
async function start() {
  vi.resetModules();
  const { registerSw } = await import('./registerSw');
  const { PwaNotices } = await import('../app/layout/PwaNotices');
  render(<PwaNotices />);
  await act(() => registerSw(navigate, reload));
}
function installNew() {
  const w = new Worker();
  sw.reg.installing = w;
  sw.reg.emit('updatefound');
  w.emit('statechange');          // todavía instalando: no hay nada para activar
  expect(notice()).not.toBeInTheDocument();
  w.state = 'installed';
  w.emit('statechange');
  return w;
}
const notice = () => screen.queryByText('Hay una versión nueva.');

beforeEach(() => { sw = new Container(); setSw(sw); navigate.mockReset(); reload.mockReset(); });
afterEach(() => { Reflect.deleteProperty(navigator, 'serviceWorker'); vi.restoreAllMocks(); vi.useRealTimers(); });

describe('versión nueva', () => {
  test('la primera instalación no avisa ni recarga', async () => {
    await start();
    expect(sw.register).toHaveBeenCalledWith('/sw.js');
    installNew();
    expect(notice()).not.toBeInTheDocument();
    sw.emit('controllerchange');
    expect(reload).not.toHaveBeenCalled();
  });

  test('con la app ya controlada: avisa, y "Actualizar" activa la nueva y recarga una vez', async () => {
    sw.controller = {};
    await start();
    const w = installNew();
    expect(notice()).toBeInTheDocument();
    expect(w.postMessage).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar' }));
    expect(w.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
    expect(reload).not.toHaveBeenCalled();
    sw.emit('controllerchange');
    sw.emit('controllerchange');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  test('si ya había una esperando de antes, avisa al abrir; "Más tarde" lo cierra sin actualizar', async () => {
    sw.controller = {};
    sw.reg.waiting = new Worker();
    await start();
    expect(notice()).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Más tarde' }));
    expect(notice()).not.toBeInTheDocument();
    expect(sw.reg.waiting.postMessage).not.toHaveBeenCalled();
  });

  test('una esperando pero la página sin controlar (recarga forzada): no avisa', async () => {
    sw.reg.waiting = new Worker();
    await start();
    expect(notice()).not.toBeInTheDocument();
  });

  test('actualizada desde otra pestaña: esta no se recarga sola', async () => {
    sw.controller = {};
    await start();
    installNew();
    sw.emit('controllerchange');
    expect(reload).not.toHaveBeenCalled();
  });

  test('al volver a la app pregunta por una nueva, a lo sumo una vez por hora', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    await start();
    const back = () => document.dispatchEvent(new Event('visibilitychange'));
    back();
    expect(sw.reg.update).not.toHaveBeenCalled();
    now.mockReturnValue(1_000_000 + 60 * 60 * 1000);
    sw.reg.update.mockRejectedValueOnce(new Error('sin red'));
    back();
    back();
    expect(sw.reg.update).toHaveBeenCalledTimes(1);
  });
});

test('tocar una notificación con la app abierta navega, y solo dentro de la app', async () => {
  await start();
  sw.emit('message', { data: { type: 'OPEN', url: '/notifications' } });
  sw.emit('message', { data: { type: 'OPEN', url: 'https://evil.test' } });
  sw.emit('message', { data: { type: 'OTRO', url: '/x' } });
  expect(navigate.mock.calls).toEqual([['/notifications'], ['/']]);
});

test('sin service worker, o si no se puede registrar, la app sigue', async () => {
  setSw(undefined);
  await start();
  setSw(sw);
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  sw.register.mockRejectedValue(new Error('no'));
  await start();
  expect(warn).toHaveBeenCalledTimes(1);
});

test('"Sin conexión" aparece al cortarse y se va al volver', async () => {
  await start();
  const offline = () => screen.queryByText(/Sin conexión/);
  expect(offline()).not.toBeInTheDocument();
  fireEvent(window, new Event('offline'));
  expect(offline()).toBeInTheDocument();
  fireEvent(window, new Event('online'));
  expect(offline()).not.toBeInTheDocument();
});
