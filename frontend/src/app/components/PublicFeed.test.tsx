// La lista de la portada: decía "17 voluntariados activos" y abajo "Proyectos destacados 18", porque contaba uno terminado.
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

vi.mock('../../lib/AuthContext', () => ({ useAuth: () => ({ user: null, initializing: false, openAuthModal: vi.fn() }) }));
vi.mock('../../lib/api', async () => {
  const actual = await vi.importActual<typeof import('../../lib/api')>('../../lib/api');
  return {
    ...actual,
    api: { ...actual.api, stats: vi.fn().mockResolvedValue({ active_projects: 1, volunteers: 0, ngos: 0 }), projects: { ...actual.api.projects, list: vi.fn() } },
  };
});

import { api } from '../../lib/api';
import { PublicFeed } from './PublicFeed';

const list = vi.mocked(api.projects.list);
const HUERTA = {
  id: 'p1', ngo_id: 'n1', ngo_name: 'Sustentando', title: 'Huerta comunitaria', status: 'active', type: 'fugaz', category: 'Educación',
  volunteers_needed: 10, current_volunteers: 2, funding_goal: 0, current_funding: 0, cost_per_person: 0,
};
const mount = () => render(<MemoryRouter><PublicFeed /></MemoryRouter>);

beforeEach(() => { list.mockReset().mockResolvedValue({ projects: [HUERTA] } as never); });

describe('PublicFeed: solo voluntariados activos', () => {
  test('al entrar, por categoría y al buscar', async () => {
    mount();
    await screen.findByRole('heading', { name: 'Huerta comunitaria' });
    expect(list).toHaveBeenLastCalledWith({ status: 'active' });

    fireEvent.click(screen.getByRole('button', { name: 'Educación' }));
    await waitFor(() => expect(list).toHaveBeenLastCalledWith({ status: 'active', category: 'Educación' }));

    fireEvent.change(screen.getByRole('searchbox', { name: 'Buscar proyectos' }), { target: { value: ' huerta ' } });
    fireEvent.submit(screen.getByRole('search'));
    await waitFor(() => expect(list).toHaveBeenLastCalledWith({ status: 'active', category: 'Educación', search: 'huerta' }));
  });
});

// Con la API caída decía "No encontramos voluntariados con esos filtros", y "Limpiar filtros" no volvía a pedir nada.
describe('PublicFeed: sin resultados y sin conexión', () => {
  const EMPTY = 'No encontramos voluntariados con esos filtros';

  test('si no se pudo cargar lo dice, y "Reintentar" vuelve a pedir', async () => {
    list.mockRejectedValue(new TypeError('Failed to fetch'));
    mount();
    expect(await screen.findByRole('alert')).toHaveTextContent('No pudimos cargar los voluntariados. Revisá tu conexión.');
    expect(screen.queryByText(EMPTY)).toBeNull();
    expect(screen.getByRole('heading', { name: 'Proyectos destacados' })).toBeInTheDocument();   // sin un "0" que no es cierto

    list.mockResolvedValue({ projects: [HUERTA] } as never);
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    await screen.findByRole('heading', { name: 'Huerta comunitaria' });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Proyectos destacados 1' })).toBeInTheDocument();
  });

  test.each([['lo buscado', 'Todos'], ['lo buscado y la categoría', 'Educación']])('"Limpiar filtros" saca %s y vuelve a pedir, una vez', async (_, category) => {
    mount();
    await screen.findByRole('heading', { name: 'Huerta comunitaria' });
    list.mockResolvedValue({ projects: [] });
    fireEvent.click(screen.getByRole('button', { name: category }));
    fireEvent.change(screen.getByRole('searchbox', { name: 'Buscar proyectos' }), { target: { value: 'zzz' } });
    fireEvent.submit(screen.getByRole('search'));
    await screen.findByText(EMPTY);

    list.mockReset().mockResolvedValue({ projects: [HUERTA] } as never);
    fireEvent.click(screen.getByRole('button', { name: 'Limpiar filtros' }));
    await screen.findByRole('heading', { name: 'Huerta comunitaria' });
    expect(list.mock.calls).toEqual([[{ status: 'active' }]]);
    expect(screen.getByRole('searchbox', { name: 'Buscar proyectos' })).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Todos' })).toHaveAttribute('aria-pressed', 'true');
  });
});
