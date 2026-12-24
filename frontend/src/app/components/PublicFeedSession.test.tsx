// Con la sesión iniciada, la portada lleva a la pantalla de cada rol. Esa pantalla se baja en ese momento: mientras llega no se
// puede ver la portada, que invita a crear una cuenta a quien ya entró.
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';

const { auth, list } = vi.hoisted(() => ({
  auth: { user: null as { role: string } | null, initializing: false, openAuthModal: vi.fn() },
  list: vi.fn(async () => ({ projects: [] })),
}));
vi.mock('../../lib/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('../../lib/api', async () => {
  const actual = await vi.importActual<typeof import('../../lib/api')>('../../lib/api');
  return { ...actual, api: { ...actual.api, stats: vi.fn(async () => ({ active_projects: 0, volunteers: 0, ngos: 0 })), projects: { ...actual.api.projects, list } } };
});

import { PublicFeed } from './PublicFeed';

beforeEach(() => { list.mockClear(); });

describe('la portada con la sesión iniciada', () => {
  test.each([['volunteer', '/feed'], ['ngo', '/ngo/dashboard'], ['company', '/company/profile']])('%s: espera su pantalla sin mostrar la portada', async (role, path) => {
    auth.user = { role };
    let arrive!: (route: { element: React.ReactElement }) => void;
    const router = createMemoryRouter([{ path: '/', element: <PublicFeed /> }, { path, lazy: () => new Promise<{ element: React.ReactElement }>(r => { arrive = r; }) }]);
    render(<RouterProvider router={router} />);

    expect(router.state.navigation.location?.pathname).toBe(path);
    expect(screen.getByRole('status', { name: 'Cargando' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Crear cuenta' })).not.toBeInTheDocument();
    expect(list).not.toHaveBeenCalled();

    await act(async () => arrive({ element: <h1>Mi pantalla</h1> }));
    expect(screen.getByRole('heading', { name: 'Mi pantalla' })).toBeInTheDocument();
  });

  test('sin sesión, la portada', async () => {
    auth.user = null;
    render(<RouterProvider router={createMemoryRouter([{ path: '/', element: <PublicFeed /> }])} />);
    expect(await screen.findByRole('button', { name: 'Crear cuenta' })).toBeInTheDocument();
  });
});
