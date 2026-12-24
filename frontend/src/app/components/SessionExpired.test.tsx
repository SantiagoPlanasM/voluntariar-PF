// El Panel de la ONG y los perfiles propios existen solo con la sesión iniciada, y la portada lleva ahí a quien la tiene. Si una de esas
// pantallas vuelve a la portada con la sesión todavía puesta, la portada la abre de nuevo, y así sin parar: unos 80 pedidos por segundo.
// Pasaba solo, con el Panel abierto, si la sesión vencía o se cerraba en otra pestaña y llegaba un aviso en vivo.
//  - la sesión no vale más (401): se cierra, queda la portada y se ofrece volver a ingresar;
//  - cualquier otro error: la pantalla lo dice, con "Reintentar", y no se va a ningún lado.
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';

const { chat } = vi.hoisted(() => ({ chat: { notificationTick: 0 } }));
vi.mock('../../lib/ChatContext', () => ({ useChatOptional: () => chat }));
vi.mock('./NGOShortcuts', () => ({ NGOShortcuts: () => null }));
vi.mock('./MercadoPagoAccount', () => ({ MercadoPagoBanner: () => null, MercadoPagoAccountSection: () => null }));
import { api, ApiError, getToken, setToken, setUser, User } from '../../lib/api';
import { AuthProvider, useAuth } from '../../lib/AuthContext';
import { UiProvider } from '../ui/UiProvider';
import { CompanyOwnProfile } from './CompanyOwnProfile';
import { NGODashboard } from './NGODashboard';
import { NGOOwnProfile } from './NGOOwnProfile';
import { PublicFeed } from './PublicFeed';

const ngo = { ngo: { id: 'n1', name: 'Sustentando' }, projects: [], pending_enrollments: [],
  stats: { active_projects: 0, total_volunteers: 0, total_funding: 0, pending_enrollments: 0 } };
const company = { empresa: { id: 'e1', user_id: 'u1', name: 'TechCorp' } };
const SCREENS = [
  { path: '/ngo/dashboard', role: 'ngo', name: 'Sustentando', request: () => vi.spyOn(api.ngos, 'me'), data: ngo },
  { path: '/ngo/profile', role: 'ngo', name: 'Sustentando', request: () => vi.spyOn(api.ngos, 'me'), data: ngo },
  { path: '/company/profile', role: 'company', name: 'TechCorp', request: () => vi.spyOn(api.empresas, 'me'), data: company },
] as const;
type Screen = (typeof SCREENS)[number];

const Login = () => <p data-testid="ingreso">{useAuth().showAuthModal && useAuth().authModalIntent}</p>;
const app = (path: string) => (
  <AuthProvider><UiProvider><Login /><MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/" element={<PublicFeed />} />
    <Route path="/ngo/dashboard" element={<NGODashboard />} />
    <Route path="/ngo/profile" element={<NGOOwnProfile />} />
    <Route path="/company/profile" element={<CompanyOwnProfile />} />
  </Routes></MemoryRouter></UiProvider></AuthProvider>
);
/** Desde ahora la API contesta ese error. Se corta a los 10 pedidos para que el bucle no cuelgue la prueba. */
const failing = (s: Screen, error: () => Error) => {
  const request = s.request();
  request.mockImplementation(async () => {
    if (request.mock.calls.length > 10) return new Promise<never>(() => {});
    throw error();
  });
  return request;
};
const expired = () => new ApiError('Token inválido o expirado', 401);

beforeEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  vi.spyOn(api, 'stats').mockResolvedValue({} as never);
  vi.spyOn(api.projects, 'list').mockResolvedValue({ projects: [] } as never);
  vi.spyOn(api.empresas.patrocinios, 'list').mockResolvedValue({ patrocinios: [] });
});
const signIn = (s: Screen) => {
  const user = { id: 'u1', name: 'Sofía', email: 's@example.org', role: s.role } as User;
  setToken('tok');
  setUser(user);
  vi.spyOn(api.auth, 'me').mockResolvedValue({ user, profile: null });
};

describe.each(SCREENS)('$path', (s) => {
  test('con la sesión vencida: se cierra, queda la portada y se ofrece volver a ingresar', async () => {
    signIn(s);
    const request = failing(s, expired);
    render(app(s.path));
    expect(await screen.findByRole('button', { name: 'Crear cuenta' })).toBeInTheDocument();
    expect(screen.getByTestId('ingreso')).toHaveTextContent('Tu sesión se cerró. Volvé a ingresar.');
    expect(request).toHaveBeenCalledTimes(1);
    expect(getToken()).toBeNull();
  });

  test('con otro error: lo dice, con "Reintentar", y no se va', async () => {
    signIn(s);
    const request = failing(s, () => new ApiError('Error interno', 500));
    render(app(s.path));
    const retry = await screen.findByRole('button', { name: 'Reintentar' });
    expect(screen.getByRole('alert')).toHaveTextContent('Error interno');
    expect(request).toHaveBeenCalledTimes(1);

    request.mockReset().mockResolvedValue(s.data as never);
    fireEvent.click(retry);
    expect(await screen.findByRole('heading', { level: 1, name: s.name })).toBeInTheDocument();
    expect(getToken()).toBe('tok');
  });
});

test('el Panel abierto, la sesión que vence y un aviso en vivo: un solo pedido más', async () => {
  const [panel] = SCREENS;
  signIn(panel);
  const request = panel.request().mockResolvedValueOnce(panel.data as never);
  const { rerender } = render(app(panel.path));
  await screen.findByRole('heading', { level: 1, name: panel.name });

  failing(panel, expired);
  await act(async () => { chat.notificationTick += 1; rerender(app(panel.path)); });

  expect(await screen.findByRole('button', { name: 'Crear cuenta' })).toBeInTheDocument();
  expect(request).toHaveBeenCalledTimes(2);
  expect(getToken()).toBeNull();
});
