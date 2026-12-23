// Toda pantalla tiene un título principal (<h1>): con él, el lector de pantalla dice dónde está la persona y el armazón pone
// el título de la pestaña. Faltaba en las que piden iniciar sesión, en las de error y en el certificado.
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';
import type { ReactElement } from 'react';

const { auth } = vi.hoisted(() => ({ auth: { user: null as Record<string, unknown> | null, initializing: false, openAuthModal: vi.fn() } }));
vi.mock('../../lib/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('../../lib/api', async () => {
  const actual = await vi.importActual<typeof import('../../lib/api')>('../../lib/api');
  return { ...actual, api: { ...actual.api, enrollments: { ...actual.api.enrollments, my: vi.fn() } } };
});

import { api } from '../../lib/api';
import { AdminValidations } from './AdminValidations';
import { CertificatePage } from './CertificatePage';
import { MyParticipation } from './MyParticipation';
import { NotFoundPage } from './NotFoundPage';
import { NotificationsScreen } from './NotificationsScreen';
import { SettingsScreen } from './SettingsScreen';
import { VolunteerProfile } from './VolunteerProfile';

const mount = (el: ReactElement) => render(
  <MemoryRouter initialEntries={['/certificado/e1']}><Routes><Route path="/certificado/:enrollmentId" element={el} /></Routes></MemoryRouter>);

beforeEach(() => { auth.user = null; });

describe('título principal', () => {
  test.each([
    ['Notificaciones', <NotificationsScreen />, 'Iniciá sesión para ver tus notificaciones'],
    ['Mis voluntariados', <MyParticipation />, 'Mis voluntariados'],
    ['Configuración', <SettingsScreen />, 'Iniciá sesión para ver tu configuración.'],
    ['Perfil', <VolunteerProfile />, 'No estás logueado'],
    ['Validaciones', <AdminValidations />, 'Iniciá sesión para ver las validaciones.'],
    ['Certificado', <CertificatePage />, 'Iniciá sesión para ver tu certificado.'],
    ['una dirección que no existe', <NotFoundPage />, 'No encontramos esta página'],
  ])('%s, sin sesión', (_, el, title) => {
    mount(el);
    expect(screen.getAllByRole('heading', { level: 1 }).map(h => h.textContent)).toEqual([title]);
  });

  test('el certificado', async () => {
    auth.user = { id: 'u1', name: 'María García', email: 'm@x.com', role: 'volunteer' };
    vi.mocked(api.enrollments.my).mockResolvedValue({ enrollments: [
      { id: 'e1', status: 'approved', project_status: 'completed', title: 'Merienda solidaria', ngo_name: 'Sustentando', hours_logged: 4 },
    ] } as never);
    mount(<CertificatePage />);
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent('Certificado de participación');
  });
});
