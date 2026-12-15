// "En este dispositivo" (Configuración, §365), con un navegador de mentira. Criterio de aceptación:
//  - lo que no se puede hacer no se muestra; sin nada para mostrar, no hay sección;
//  - instalar: el botón en Chrome/Edge, las instrucciones en iPhone, nada si ya está instalada;
//  - el interruptor pide permiso al tocarlo (nunca solo), anota el dispositivo y lo borra; si el backend falla, el
//    dispositivo no queda suscripto y se ve el error;
//  - la sesión: al entrar o cambiar la contraseña se vuelve a anotar; al salir, se desuscribe.
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { api } from '../../lib/api';
import { AuthProvider, useAuth } from '../../lib/AuthContext';
import { watchInstall } from '../../pwa/install';
import { dropPush, syncPush } from '../../pwa/push';
import { DeviceSection } from './DeviceSection';

watchInstall();

interface Sub { endpoint: string; unsubscribe: ReturnType<typeof vi.fn>; toJSON(): object }
let sub: Sub | null;
let seq = 0;
const makeSub = (): Sub => {
  const endpoint = `https://push/${++seq}`;
  const s: Sub = { endpoint, toJSON: () => ({ endpoint, keys: { p256dh: 'p', auth: 'a' } }), unsubscribe: vi.fn(async () => { if (sub === s) sub = null; return true; }) };
  return s;
};
const subscribe = vi.fn(async (_: unknown) => { sub = makeSub(); return sub; });
const notification = { permission: 'default', requestPermission: vi.fn(async () => notification.permission) };
const agent = vi.spyOn(navigator, 'userAgent', 'get');
const standalone = (v: boolean) => vi.stubGlobal('matchMedia', () => ({ matches: v, addEventListener() {}, removeEventListener() {} }));
const setSw = (v: unknown) => Object.defineProperty(navigator, 'serviceWorker', { value: v, configurable: true });

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)';
const section = () => screen.queryByRole('region', { name: 'En este dispositivo' });
const toggle = () => screen.findByRole('switch', { name: 'Notificaciones' });

beforeEach(() => {
  sub = null;
  subscribe.mockClear();
  notification.permission = 'default';
  notification.requestPermission.mockReset().mockImplementation(async () => (notification.permission = 'granted'));
  vi.stubGlobal('Notification', notification);
  vi.stubGlobal('PushManager', class {});
  standalone(false);
  agent.mockReturnValue('Mozilla/5.0 (Linux; Android 16) Chrome/150');
  setSw({ getRegistration: async () => ({ pushManager: { getSubscription: async () => sub, subscribe } }) });
  vi.spyOn(api.push, 'key').mockResolvedValue({ key: 'CLAVE' });
  vi.spyOn(api.push, 'subscribe').mockResolvedValue({ message: 'ok' });
  vi.spyOn(api.push, 'unsubscribe').mockResolvedValue({ message: 'ok' });
});
afterEach(() => {
  fireEvent(window, new Event('appinstalled'));
  Reflect.deleteProperty(navigator, 'serviceWorker');
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('notificaciones', () => {
  test('apagadas: no pide permiso solo; al tocar lo pide, anota el dispositivo y queda prendido', async () => {
    render(<DeviceSection />);
    const sw = await toggle();
    expect(sw).toHaveAttribute('aria-checked', 'false');
    expect(sw).toHaveAccessibleDescription('Te avisamos aunque la app esté cerrada.');
    expect(notification.requestPermission).not.toHaveBeenCalled();
    fireEvent.click(sw);
    await waitFor(() => expect(sw).toHaveAttribute('aria-checked', 'true'));
    expect(subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: 'CLAVE' });
    expect(api.push.subscribe).toHaveBeenCalledWith(sub!.toJSON());
  });

  test('mientras el navegador responde (la primera vez puede tardar medio minuto) dice que está activando', async () => {
    let done: (s: Sub) => void = () => {};
    subscribe.mockImplementationOnce(() => new Promise<Sub>(r => { done = r; }));
    render(<DeviceSection />);
    const sw = await toggle();
    fireEvent.click(sw);
    expect(await screen.findByRole('status')).toHaveTextContent('Activando… La primera vez puede tardar.');
    expect(sw).toBeDisabled();
    await waitFor(() => expect(subscribe).toHaveBeenCalled());
    await act(async () => { done(sub = makeSub()); });
    await waitFor(() => expect(sw).toBeEnabled());
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    expect(sw).toHaveAccessibleDescription('Te avisamos aunque la app esté cerrada.');
  });

  test('prendidas: al tocar se desuscribe acá y en el servidor', async () => {
    const old = sub = makeSub();
    notification.permission = 'granted';
    render(<DeviceSection />);
    const sw = await toggle();
    expect(sw).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(sw);
    await waitFor(() => expect(sw).toHaveAttribute('aria-checked', 'false'));
    expect(old.unsubscribe).toHaveBeenCalled();
    expect(api.push.unsubscribe).toHaveBeenCalledWith(old.endpoint);
  });

  test('rechaza el permiso: queda el texto de bloqueadas, sin interruptor', async () => {
    notification.requestPermission.mockImplementation(async () => (notification.permission = 'denied'));
    render(<DeviceSection />);
    fireEvent.click(await toggle());
    expect(await screen.findByText(/Están bloqueadas/)).toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    expect(subscribe).not.toHaveBeenCalled();
  });

  test('cierra el pedido sin responder: sigue apagado y puede probar de nuevo', async () => {
    notification.requestPermission.mockResolvedValue('default');
    render(<DeviceSection />);
    const sw = await toggle();
    fireEvent.click(sw);
    await waitFor(() => expect(sw).toBeEnabled());
    expect(sw).toHaveAttribute('aria-checked', 'false');
    expect(subscribe).not.toHaveBeenCalled();
  });

  test('el servidor falla al anotar: error a la vista y el dispositivo no queda suscripto', async () => {
    vi.mocked(api.push.subscribe).mockRejectedValue(new TypeError('Failed to fetch'));
    render(<DeviceSection />);
    const sw = await toggle();
    fireEvent.click(sw);
    expect(await screen.findByRole('alert')).toHaveTextContent(/No pudimos|conexión/);
    expect(sw).toHaveAttribute('aria-checked', 'false');
    expect(sub).toBeNull();
  });

  test('al apagar, si el servidor falla: error a la vista, pero acá ya quedó apagado', async () => {
    sub = makeSub();
    notification.permission = 'granted';
    vi.mocked(api.push.unsubscribe).mockRejectedValue(new TypeError('Failed to fetch'));
    render(<DeviceSection />);
    const sw = await toggle();
    fireEvent.click(sw);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(sw).toHaveAttribute('aria-checked', 'false');
    expect(sub).toBeNull();
  });

  test('una suscripción de otra clave se descarta antes de pedir la nueva', async () => {
    const old = sub = makeSub();   // hay suscripción pero sin permiso: figura apagado
    render(<DeviceSection />);
    fireEvent.click(await toggle());
    await waitFor(() => expect(subscribe).toHaveBeenCalled());
    expect(old.unsubscribe.mock.invocationCallOrder[0]).toBeLessThan(subscribe.mock.invocationCallOrder[0]);
  });

  test.each([
    ['el servidor no tiene claves', () => { vi.mocked(api.push.key).mockResolvedValue({ key: null }); }],
    ['el servidor no responde', () => { vi.mocked(api.push.key).mockRejectedValue(new TypeError('x')); }],
    ['sin service worker registrado', () => { setSw({ getRegistration: async () => undefined }); }],
    ['navegador sin service worker', () => { setSw(undefined); }],
  ])('%s: no se ofrece, y sin nada más no hay sección', async (_n, prepare) => {
    prepare();
    render(<DeviceSection />);
    await act(async () => { await new Promise(r => setTimeout(r, 20)); });
    expect(api.push.key).toHaveBeenCalled();
    expect(section()).not.toBeInTheDocument();
  });

  test('ya bloqueadas en el navegador: lo dice', async () => {
    notification.permission = 'denied';
    render(<DeviceSection />);
    expect(await screen.findByText(/Están bloqueadas/)).toBeInTheDocument();
  });
});

describe('instalar', () => {
  test('Chrome/Edge: el botón abre el pedido del navegador y se va', async () => {
    render(<DeviceSection />);
    await toggle();
    expect(screen.queryByRole('button', { name: 'Instalar Sumate' })).not.toBeInTheDocument();
    const e = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt: vi.fn(async () => {}) });
    fireEvent(window, e);
    expect(e.defaultPrevented).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Instalar Sumate' }));
    expect(e.prompt).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Instalar Sumate' })).not.toBeInTheDocument());
  });

  test('iPhone sin instalar: las instrucciones, y las notificaciones piden instalar primero', async () => {
    agent.mockReturnValue(IPHONE);
    render(<DeviceSection />);
    expect(screen.getByText(/Agregar a inicio/)).toBeInTheDocument();
    expect(await screen.findByText(/primero instalá la app/)).toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });

  test('iPhone con la app instalada: sin instrucciones y con el interruptor', async () => {
    agent.mockReturnValue(IPHONE);
    standalone(true);
    render(<DeviceSection />);
    expect(await toggle()).toBeInTheDocument();
    expect(screen.queryByText(/Agregar a inicio/)).not.toBeInTheDocument();
  });
});

describe('la sesión', () => {
  const user = { id: 'u1', name: 'María', email: 'm@x.com', role: 'volunteer' };
  function Probe() {
    const { user: u, login, logout, replaceToken } = useAuth();
    return <><p>{u ? u.name : 'nadie'}</p><button onClick={() => void login('m@x.com', 'x')}>entrar</button><button onClick={logout}>salir</button><button onClick={() => replaceToken('t2')}>clave</button></>;
  }
  const mount = () => render(<AuthProvider><Probe /></AuthProvider>);

  test('al abrir con sesión y al cambiar la contraseña se vuelve a anotar; al salir se desuscribe', async () => {
    const s = sub = makeSub();
    localStorage.setItem('v_token', 't1');
    vi.spyOn(api.auth, 'me').mockResolvedValue({ user, profile: null } as never);
    mount();
    await screen.findByText('María');
    await waitFor(() => expect(api.push.subscribe).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByText('clave'));
    await waitFor(() => expect(api.push.subscribe).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByText('salir'));
    await waitFor(() => expect(s.unsubscribe).toHaveBeenCalledTimes(1));
  });

  test('al entrar, si el dispositivo ya tenía suscripción, se anota a nombre de esa cuenta', async () => {
    sub = makeSub();
    vi.spyOn(api.auth, 'login').mockResolvedValue({ token: 't1', user } as never);
    vi.spyOn(api.auth, 'me').mockResolvedValue({ user, profile: null } as never);
    mount();
    expect(api.push.subscribe).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('entrar'));
    await waitFor(() => expect(api.push.subscribe).toHaveBeenCalledTimes(1));
  });

  test('si la sesión venció (401), también se desuscribe', async () => {
    const s = sub = makeSub();
    localStorage.setItem('v_token', 't1');
    vi.stubGlobal('fetch', async () => ({ ok: false, status: 401, json: async () => ({ error: 'x' }) }));
    vi.mocked(api.auth.me).mockRestore?.();
    mount();
    await waitFor(() => expect(s.unsubscribe).toHaveBeenCalledTimes(1));
    expect(api.push.subscribe).not.toHaveBeenCalled();
  });

  test('sin suscripción no se anota nada, y un error no se escapa', async () => {
    await syncPush();
    await dropPush();
    expect(api.push.subscribe).not.toHaveBeenCalled();
    const s = sub = makeSub();
    vi.mocked(api.push.subscribe).mockRejectedValue(new Error('x'));
    s.unsubscribe.mockRejectedValue(new Error('x'));
    await expect(syncPush()).resolves.toBeUndefined();
    await expect(dropPush()).resolves.toBeUndefined();
  });
});
