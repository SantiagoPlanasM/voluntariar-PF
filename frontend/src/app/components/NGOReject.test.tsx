// src/app/components/NGOReject.test.tsx — rechazar a una persona pregunta antes, igual en el Panel, en el detalle del voluntariado
// y en Postulaciones: le manda un aviso y un mail, y en el celular el botón está al lado de "Aprobar".
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';

vi.mock('../../lib/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1', name: 'ONG', role: 'ngo' } }) }));
vi.mock('./NGOShortcuts', () => ({ NGOShortcuts: () => null }));
vi.mock('./MercadoPagoAccount', () => ({ MercadoPagoBanner: () => null }));
vi.mock('./MomentsFeed', () => ({ MomentsFeed: () => null }));
import { api } from '../../lib/api';
import { UiProvider } from '../ui/UiProvider';
import { NGOApplications } from './NGOApplications';
import { NGODashboard } from './NGODashboard';
import { NGOProjectDetail } from './NGOProjectDetail';

const juan = {
  id: 'e1', user_id: 'u-juan', project_id: 'proj-1', project_title: 'Huerta', status: 'pending', created_at: '2026-10-14 12:00:00',
  volunteer_name: 'Juan Pérez', volunteer_email: 'juan@example.com', interview: null,
};
const project = {
  id: 'proj-1', ngo_id: 'ngo-1', title: 'Huerta', type: 'fugaz', status: 'active', volunteers_needed: 9, current_volunteers: 1, roles: [],
};

const SCREENS = [
  { name: 'el Panel', path: '/ngo/dashboard', reject: 'Rechazar a Juan Pérez en Huerta' },
  { name: 'el detalle', path: '/ngo/dashboard/project/proj-1', reject: 'Rechazar' },
  { name: 'Postulaciones', path: '/ngo/postulaciones', reject: 'Rechazar a Juan Pérez' },
];
const mount = (path: string) => render(
  <UiProvider><MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/ngo/dashboard" element={<NGODashboard />} />
    <Route path="/ngo/dashboard/project/:projectId" element={<NGOProjectDetail />} />
    <Route path="/ngo/postulaciones" element={<NGOApplications />} />
  </Routes></MemoryRouter></UiProvider>);

/** Lo que cada pantalla manda para decidir: [ids, estado]. */
let sent: [string[], string][];
beforeEach(() => {
  vi.restoreAllMocks();
  sent = [];
  vi.spyOn(api.ngos, 'me').mockResolvedValue({
    ngo: { id: 'ngo-1', name: 'Sustentando' }, projects: [], pending_enrollments: [juan],
    stats: { active_projects: 1, total_volunteers: 1, total_funding: 0, pending_enrollments: 1 },
  } as never);
  vi.spyOn(api.projects, 'get').mockResolvedValue({ project } as never);
  vi.spyOn(api.enrollments, 'byProject').mockResolvedValue({ enrollments: [juan] } as never);
  vi.spyOn(api.enrollments, 'manage').mockResolvedValue({ ngo: { id: 'ngo-1', name: 'Sustentando' }, projects: [project], enrollments: [juan], truncated: false } as never);
  vi.spyOn(api.enrollments, 'updateStatus').mockImplementation(async (id, status) => { sent.push([[id], status]); return { message: 'ok' }; });
  vi.spyOn(api.enrollments, 'bulk').mockImplementation(async (ids, status) => {
    sent.push([ids, status]);
    return { results: [], summary: { applied: 1, unchanged: 0, full: 0, cancelled: 0, stale: 0, not_found: 0 } };
  });
});

describe.each(SCREENS)('Rechazar a una persona desde $name', ({ path, reject }) => {
  test('pregunta a quién y dice qué le llega; "Volver" no manda nada', async () => {
    mount(path);
    fireEvent.click(await screen.findByRole('button', { name: reject }));
    const dialog = await screen.findByRole('dialog', { name: '¿Rechazar a Juan Pérez?' });
    expect(dialog).toHaveTextContent('Le llega un aviso y un email de que no quedó en "Huerta".');
    expect(dialog).not.toHaveTextContent('cupo');   // estaba pendiente: no ocupaba ninguno
    fireEvent.click(within(dialog).getByRole('button', { name: 'Volver' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent).toEqual([]);
    expect(screen.getByRole('button', { name: reject })).toBeEnabled();
  });

  test('al confirmar, lo rechaza', async () => {
    mount(path);
    fireEvent.click(await screen.findByRole('button', { name: reject }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Rechazar' }));
    await waitFor(() => expect(sent).toEqual([[['e1'], 'rejected']]));
  });
});

test('Panel: en el celular "Rechazar" también se lee, no es una "X" suelta', async () => {
  mount('/ngo/dashboard');
  const label = within(await screen.findByRole('button', { name: 'Rechazar a Juan Pérez en Huerta' })).getByText('Rechazar');
  expect(label.className).not.toMatch(/\bhidden\b/);
});

test('Postulaciones: rechazar a una persona ya aprobada dice que su cupo queda libre', async () => {
  vi.spyOn(api.enrollments, 'manage').mockResolvedValue({
    ngo: { id: 'ngo-1', name: 'Sustentando' }, projects: [project], enrollments: [{ ...juan, status: 'approved' }], truncated: false,
  } as never);
  mount('/ngo/postulaciones');
  fireEvent.click(await screen.findByRole('tab', { name: /Aprobadas/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Rechazar a Juan Pérez' }));
  expect(await screen.findByRole('dialog', { name: '¿Rechazar a Juan Pérez?' }))
    .toHaveTextContent('Le llega un aviso y un email de que no quedó en "Huerta". Su cupo queda libre.');
});
