// src/app/components/ProjectDetailsEnrollSheet.test.tsx
//
// §364 (visto en Chrome el 01/12 y decidido por el usuario): en el celular, la barra fija con rol + teléfono + botón
// ocupaba 257 de 667 px. Ahora la barra tiene solo los botones; "Inscribirme" abre una hoja con el rol, el teléfono y
// "Confirmar". La caja de escritorio no cambia (los campos siguen a la vista). Además, después de postularse se ve el rol
// ("Postulado · Guía", "Vas a ir · Guía").
// jsdom no aplica `min-[1160px]:hidden`: la caja de la derecha y la barra de abajo están las dos; la barra es la región
// "Cómo sumarte" (la caja es un `complementary` con el mismo nombre).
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

const project = (extra: Record<string, unknown> = {}) => ({
  project: {
    id: 'proj-1', ngo_id: 'ngo-1', title: 'Reforestación', status: 'active', type: 'fugaz', comments: [], kpis: [], ratings: [],
    avg_rating: 0, my_enrollment: null, funding_goal: 0, current_funding: 0, volunteers_needed: 4, current_volunteers: 1,
    roles_needed: ['Guía'], roles: [{ id: 'r1', name: 'Guía', slots: 3, filled: 1 }], accepts_when_full: false, ...extra,
  },
});
const mount = () => render(
  <MemoryRouter initialEntries={['/project/proj-1']}><Routes><Route path="/project/:id" element={<ProjectDetails />} /></Routes></MemoryRouter>);
const bar = async () => screen.findByRole('region', { name: 'Cómo sumarte' });
const as = (role: string | null) => { auth.user = role ? { id: `u-${role}`, name: 'X', email: 'x@x.com', role } : null; };

beforeEach(() => {
  vi.mocked(api.projects.get).mockReset().mockResolvedValue(project() as never);
  vi.mocked(api.enrollments.enroll).mockReset().mockResolvedValue({ enrollment: {} as never, message: 'ok' });
  auth.openAuthModal.mockReset();
  as('volunteer');
});

describe('ProjectDetails: hoja para inscribirse en el celular (§364)', () => {
  test('la barra del celular tiene solo el botón: ni rol ni teléfono', async () => {
    mount();
    const b = await bar();
    expect(within(b).getByRole('button', { name: 'Inscribirme' })).toBeInTheDocument();
    expect(within(b).queryByLabelText('Rol')).toBeNull();
    expect(within(b).queryByLabelText('Teléfono de contacto (opcional)')).toBeNull();
    // La caja de escritorio sigue con los dos campos.
    expect(screen.getAllByLabelText('Rol')).toHaveLength(1);
  });

  test('"Inscribirme" abre la hoja con el rol y el teléfono; "Confirmar" manda y la cierra', async () => {
    mount();
    fireEvent.click(within(await bar()).getByRole('button', { name: 'Inscribirme' }));
    const sheet = await screen.findByRole('dialog', { name: 'Inscribirte' });
    expect(api.enrollments.enroll).not.toHaveBeenCalled();
    fireEvent.change(within(sheet).getByLabelText('Rol'), { target: { value: 'r1' } });
    fireEvent.change(within(sheet).getByLabelText('Teléfono de contacto (opcional)'), { target: { value: '351 555 1234' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Confirmar' }));
    await waitFor(() => expect(api.enrollments.enroll).toHaveBeenCalledWith('proj-1', { phone: '351 555 1234', role_id: 'r1' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Inscribirte' })).toBeNull());
  });

  test('si el backend rechaza, el error se ve en la hoja y la hoja sigue abierta', async () => {
    vi.mocked(api.enrollments.enroll).mockRejectedValue(new Error('El rol "Guía" está completo'));
    mount();
    fireEvent.click(within(await bar()).getByRole('button', { name: 'Inscribirme' }));
    const sheet = await screen.findByRole('dialog', { name: 'Inscribirte' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Confirmar' }));
    expect(await within(sheet).findByRole('alert')).toHaveTextContent('El rol "Guía" está completo');
    expect(screen.getByRole('dialog', { name: 'Inscribirte' })).toBeInTheDocument();
    // Una sola vez: no se repite en la barra, que queda detrás de la hoja.
    const b = screen.getByRole('region', { name: 'Cómo sumarte', hidden: true });
    expect(within(b).queryByText('El rol "Guía" está completo')).toBeNull();
  });

  // Los botones eran un componente definido adentro de la pantalla: se volvía a montar en cada render, y al cerrar la hoja
  // el botón que la había abierto ya no existía.
  test('al cerrarla con Escape, el foco vuelve a "Inscribirme"', async () => {
    mount();
    const join = within(await bar()).getByRole('button', { name: 'Inscribirme' });
    join.focus();
    fireEvent.click(join);
    fireEvent.keyDown(await screen.findByRole('dialog', { name: 'Inscribirte' }), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Inscribirte' })).toBeNull());
    expect(within(await bar()).getByRole('button', { name: 'Inscribirme' })).toHaveFocus();
  });

  test('sin sesión, "Inscribirme" pide entrar y no abre la hoja', async () => {
    as(null);
    mount();
    fireEvent.click(within(await bar()).getByRole('button', { name: 'Inscribirme' }));
    expect(auth.openAuthModal).toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: 'Inscribirte' })).toBeNull();
  });
});

describe('ProjectDetails: el rol de la postulación a la vista (§364)', () => {
  test('pendiente: "Postulado · Guía"', async () => {
    vi.mocked(api.projects.get).mockResolvedValue(project({ my_enrollment: { status: 'pending', role_name: 'Guía' } }) as never);
    mount();
    expect((await screen.findAllByRole('button', { name: 'Postulado · Guía' })).length).toBeGreaterThan(0);
  });

  test('aprobada: "Vas a ir · Guía"', async () => {
    vi.mocked(api.projects.get).mockResolvedValue(project({ my_enrollment: { status: 'approved', role_name: 'Guía' } }) as never);
    mount();
    expect((await screen.findAllByText('Vas a ir · Guía')).length).toBeGreaterThan(0);
  });

  test('sin rol, como antes', async () => {
    vi.mocked(api.projects.get).mockResolvedValue(project({ my_enrollment: { status: 'pending', role_name: null } }) as never);
    mount();
    expect((await screen.findAllByRole('button', { name: 'Postulado' })).length).toBeGreaterThan(0);
  });
});
