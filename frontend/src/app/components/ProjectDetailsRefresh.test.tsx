// src/app/components/ProjectDetailsRefresh.test.tsx
//
// Después de comentar, reseñar o inscribirse, la página se actualiza sin pasar por "cargando": el esqueleto la achicaba, y la
// persona aparecía arriba de todo, lejos de lo que acababa de escribir.
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';

const { auth } = vi.hoisted(() => ({
  auth: { user: { id: 'u1', name: 'María García', email: 'm@example.com', role: 'volunteer' } as object | null, openAuthModal: vi.fn() },
}));
vi.mock('../../lib/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('../../lib/api', async () => {
  const actual = await vi.importActual<typeof import('../../lib/api')>('../../lib/api');
  return {
    ...actual,
    api: {
      ...actual.api,
      projects: { ...actual.api.projects, get: vi.fn(), comment: vi.fn(), rate: vi.fn() },
      enrollments: { ...actual.api.enrollments, enroll: vi.fn() },
      follows: { ...actual.api.follows, projectStatus: vi.fn().mockResolvedValue({ following: false }) },
      posts: { ...actual.api.posts, list: vi.fn().mockResolvedValue({ posts: [] }) },
    },
  };
});
import { api } from '../../lib/api';
import { UiProvider } from '../ui/UiProvider';
import { ProjectDetails } from './ProjectDetails';

const project = (extra: Record<string, unknown> = {}) => ({
  project: {
    id: 'proj-1', ngo_id: 'ngo-1', title: 'Reforestación', status: 'active', type: 'fugaz', comments: [], kpis: [], ratings: [],
    avg_rating: 0, my_enrollment: { id: 'e1', status: 'approved' }, funding_goal: 0, current_funding: 0, volunteers_needed: 4,
    current_volunteers: 1, ...extra,
  },
}) as never;

const comentar = () => {
  fireEvent.change(screen.getByRole('textbox', { name: 'Comentario' }), { target: { value: 'Llevo palas' } });
  fireEvent.click(screen.getByRole('button', { name: 'Publicar comentario' }));
};
const ACCIONES = [
  ['comentar', {}, comentar, { comments: [{ id: 'c1', user_name: 'María García', comment: 'Llevo palas' }] }, 'Llevo palas'],
  ['reseñar', {}, () => fireEvent.click(screen.getByRole('button', { name: 'Guardar reseña' })),
    { ratings: [{ id: 'r1', user_id: 'u1', user_name: 'María García', rating: 5, comment: 'Volvería' }] }, 'Reseñas (1)'],
  ['inscribirse', { my_enrollment: null }, () => fireEvent.click(screen.getAllByRole('button', { name: 'Inscribirme' })[0]),
    { my_enrollment: { id: 'e1', status: 'pending' } }, 'Postulado'],
] as const;

const App = () => (
  <UiProvider>
    <MemoryRouter initialEntries={['/project/proj-1']}><Routes><Route path="/project/:id" element={<ProjectDetails />} /></Routes></MemoryRouter>
  </UiProvider>
);
const mount = async () => {
  render(<App />);
  return screen.findByRole('heading', { level: 1, name: 'Reforestación' });
};

const MARIA = auth.user;
beforeEach(() => {
  auth.user = MARIA;
  vi.mocked(api.projects.comment).mockReset().mockResolvedValue({} as never);
  vi.mocked(api.projects.rate).mockReset().mockResolvedValue({} as never);
  vi.mocked(api.enrollments.enroll).mockReset().mockResolvedValue({} as never);
});

// Quien ya estaba postulada y entraba sin sesión: al ingresar seguía diciendo "Inscribirme" y, al tocarlo, "Ya estás inscripto".
describe('ProjectDetails: ingresar desde la página', () => {
  const ingresar = async () => {
    auth.user = null;
    const { rerender } = render(<App />);
    const title = await screen.findByRole('heading', { level: 1, name: 'Reforestación' });
    expect(screen.getAllByRole('button', { name: 'Inscribirme' }).length).toBeGreaterThan(0);
    auth.user = MARIA;
    rerender(<App />);
    return title;
  };

  test('dice que ya estás postulada, sin pasar por "cargando"', async () => {
    vi.mocked(api.projects.get).mockReset().mockResolvedValueOnce(project({ my_enrollment: null })).mockResolvedValueOnce(project({ my_enrollment: { id: 'e1', status: 'pending' } }));
    const title = await ingresar();
    expect(screen.queryByRole('status', { name: 'Cargando voluntariado' })).toBeNull();
    expect((await screen.findAllByText('Postulado')).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Inscribirme' })).toBeNull();
    expect(title).toBeInTheDocument();
  });

  test('si no se puede volver a pedir, la página queda como estaba: no se guardó nada, así que no dice nada', async () => {
    vi.mocked(api.projects.get).mockReset().mockResolvedValueOnce(project({ my_enrollment: null })).mockRejectedValue(new TypeError('Failed to fetch'));
    const title = await ingresar();
    await waitFor(() => expect(api.projects.get).toHaveBeenCalledTimes(2));
    expect(title).toBeInTheDocument();
    expect(screen.queryByText(/no pudimos/i)).toBeNull();
  });
});

describe('ProjectDetails: después de una acción', () => {
  test.each(ACCIONES)('%s: la página sigue a la vista mientras llega lo nuevo', async (_, before, action, after, shown) => {
    let answer: (v: never) => void = () => {};
    vi.mocked(api.projects.get).mockReset().mockResolvedValueOnce(project(before))
      .mockImplementationOnce(() => new Promise<never>(r => { answer = r; }));
    const title = await mount();
    action();
    await waitFor(() => expect(api.projects.get).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('status', { name: 'Cargando voluntariado' })).toBeNull();
    expect(title).toBeInTheDocument();   // el mismo elemento: no se volvió a montar

    await act(async () => { answer(project({ ...before, ...after })); });
    expect((await screen.findAllByText(shown)).length).toBeGreaterThan(0);
  });

  test('si lo nuevo no llega, la página queda como estaba y lo avisa', async () => {
    vi.mocked(api.projects.get).mockReset().mockResolvedValueOnce(project()).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const title = await mount();
    comentar();
    expect(await screen.findByText('Se guardó, pero no pudimos actualizar la página. Recargala para verlo.')).toBeInTheDocument();
    expect(title).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Comentario' })).toHaveValue('');
  });
});
