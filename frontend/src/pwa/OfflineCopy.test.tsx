// A quién se le guarda la app en el dispositivo. El service worker la baja entera: a una visita le costaría el triple que ver
// la portada, por paneles que no va a usar.
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render } from '@testing-library/react';

const { auth } = vi.hoisted(() => ({ auth: { user: null as { role: string } | null } }));
vi.mock('../lib/AuthContext', () => ({ useAuth: () => auth }));

const register = vi.fn(async () => ({ waiting: null, addEventListener: () => {} }));
const setSw = () => Object.defineProperty(navigator, 'serviceWorker', { value: { register, controller: null, addEventListener: () => {} }, configurable: true });

async function mount() {
  vi.resetModules();   // que ya se registró queda en el módulo, y cada test es otra carga de la página
  const { OfflineCopy } = await import('./OfflineCopy');
  const ui = <OfflineCopy navigate={() => {}} />;
  const { rerender } = render(ui);
  await act(async () => {});
  return (user: typeof auth.user) => act(async () => { auth.user = user; rerender(<OfflineCopy navigate={() => {}} />); });
}

beforeEach(() => { setSw(); register.mockClear(); auth.user = null; });
afterEach(() => { Reflect.deleteProperty(navigator, 'serviceWorker'); Reflect.deleteProperty(navigator, 'standalone'); });

describe('OfflineCopy', () => {
  test('a una visita, nada', async () => {
    await mount();
    expect(register).not.toHaveBeenCalled();
  });

  test('con la sesión iniciada, al abrir', async () => {
    auth.user = { role: 'volunteer' };
    await mount();
    expect(register).toHaveBeenCalledTimes(1);
  });

  test('al iniciar sesión, sin esperar a la próxima visita; y una sola vez aunque salga y vuelva a entrar', async () => {
    const setUser = await mount();
    await setUser({ role: 'ngo' });
    expect(register).toHaveBeenCalledTimes(1);
    await setUser(null);
    await setUser({ role: 'ngo' });
    expect(register).toHaveBeenCalledTimes(1);
  });

  test('con la app instalada, aunque no haya entrado', async () => {
    Object.defineProperty(navigator, 'standalone', { value: true, configurable: true });
    await mount();
    expect(register).toHaveBeenCalledTimes(1);
  });
});
