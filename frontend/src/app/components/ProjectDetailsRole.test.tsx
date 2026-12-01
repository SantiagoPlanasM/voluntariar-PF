// src/app/components/ProjectDetailsRole.test.tsx
//
// Elegir el rol al postularse (§360). Con roles, el voluntario elige uno o "Donde haga falta" (la opción de entrada, que
// no manda role_id). Cada rol dice cuántos lugares le quedan; uno completo no se puede elegir, salvo que la ONG reciba
// postulaciones aunque esté completo. Sin roles no hay selector. Como el teléfono, se dibuja dos veces (escritorio y
// celular): se usa el primero.
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';

const { auth } = vi.hoisted(() => ({
  auth: { user: null as Record<string, unknown> | null, openAuthModal: vi.fn() },
}));
vi.mock('../../lib/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('../../lib/api', async () => {
  const actual = await vi.importActual<typeof import('../../lib/api')>('../../lib/api');
  return {
    ...actual,
    api: {
      ...actual.api,
      projects: { ...actual.api.projects, get: vi.fn() },
      enrollments: { ...actual.api.enrollments, enroll: vi.fn() },
      follows: { ...actual.api.follows, projectStatus: vi.fn().mockResolvedValue({ following: false }) },
      posts: { ...actual.api.posts, list: vi.fn().mockResolvedValue({ posts: [] }) },
    },
  };
});
import { api } from '../../lib/api';
import { ProjectDetails } from './ProjectDetails';

const ROLES = [{ id: 'r1', name: 'Guía', slots: 3, filled: 1 }, { id: 'r2', name: 'Cocina', slots: 1, filled: 1 }];
const project = (extra: Record<string, unknown> = {}) => ({
  project: {
    id: 'proj-1', ngo_id: 'ngo-1', title: 'Reforestación', status: 'active', type: 'fugaz', comments: [], kpis: [], ratings: [],
    avg_rating: 0, my_enrollment: null, funding_goal: 0, current_funding: 0, volunteers_needed: 4, current_volunteers: 2,
    roles_needed: ['Cocina', 'Guía'], roles: ROLES, accepts_when_full: false, ...extra,
  },
});
const mount = () => render(
  <MemoryRouter initialEntries={['/project/proj-1']}><Routes><Route path="/project/:id" element={<ProjectDetails />} /></Routes></MemoryRouter>);
const as = (role: string | null) => { auth.user = role ? { id: `u-${role}`, name: 'X', email: 'x@x.com', role } : null; };

beforeEach(() => {
  vi.mocked(api.projects.get).mockReset().mockResolvedValue(project() as never);
  vi.mocked(api.enrollments.enroll).mockReset().mockResolvedValue({ enrollment: {} as never, message: 'ok' });
  as('volunteer');
});

describe('ProjectDetails: rol al postularse (§360)', () => {
  test('por defecto "Donde haga falta": no manda role_id', async () => {
    mount();
    const [select] = await screen.findAllByLabelText('Rol');
    expect(select).toHaveValue('');
    fireEvent.click(screen.getAllByRole('button', { name: 'Inscribirme' })[0]);
    await waitFor(() => expect(api.enrollments.enroll).toHaveBeenCalledWith('proj-1', {}));
  });

  test('el rol elegido va con la postulación; los lugares que quedan se ven en cada opción', async () => {
    mount();
    const [select] = await screen.findAllByLabelText('Rol');
    expect(within(select).getByRole('option', { name: 'Guía · 2 lugares' })).toBeEnabled();
    fireEvent.change(select, { target: { value: 'r1' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Inscribirme' })[0]);
    await waitFor(() => expect(api.enrollments.enroll).toHaveBeenCalledWith('proj-1', { role_id: 'r1' }));
  });

  test('un rol con un lugar dice "1 lugar"', async () => {
    vi.mocked(api.projects.get).mockResolvedValue(project({ roles: [{ id: 'r1', name: 'Guía', slots: 2, filled: 1 }] }) as never);
    mount();
    const [select] = await screen.findAllByLabelText('Rol');
    expect(within(select).getByRole('option', { name: 'Guía · 1 lugar' })).toBeInTheDocument();
  });

  test('un rol completo no se puede elegir', async () => {
    mount();
    const [select] = await screen.findAllByLabelText('Rol');
    expect(within(select).getByRole('option', { name: 'Cocina · completo' })).toBeDisabled();
  });

  test('con "Recibir postulaciones aunque esté completo", el rol completo sí se puede elegir', async () => {
    vi.mocked(api.projects.get).mockResolvedValue(project({ accepts_when_full: true }) as never);
    mount();
    const [select] = await screen.findAllByLabelText('Rol');
    expect(within(select).getByRole('option', { name: 'Cocina · completo' })).toBeEnabled();
  });

  test('sin roles no hay selector', async () => {
    vi.mocked(api.projects.get).mockResolvedValue(project({ roles: [], roles_needed: [] }) as never);
    mount();
    await screen.findAllByRole('button', { name: 'Inscribirme' });
    expect(screen.queryByLabelText('Rol')).not.toBeInTheDocument();
  });

  test('una ONG no ve el selector', async () => {
    as('ngo');
    mount();
    await screen.findByRole('heading', { name: 'Reforestación' });
    expect(screen.queryByLabelText('Rol')).not.toBeInTheDocument();
  });
});
