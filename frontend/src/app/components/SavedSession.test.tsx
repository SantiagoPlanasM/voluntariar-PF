// src/app/components/SavedSession.test.tsx — recargar con la sesión iniciada y la API que tarda en contestar.
//
// Mientras AuthContext verificaba la sesión guardada no decía quién era, así que las pantallas que miran `user` pedían
// iniciar sesión. En producción la API se duerme: podía durar casi un minuto. Va con el AuthProvider de verdad.
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';
import type { ReactElement } from 'react';
import { AuthProvider } from '../../lib/AuthContext';
import { UiProvider } from '../ui/UiProvider';
import { MyParticipation } from './MyParticipation';
import { NotificationsScreen } from './NotificationsScreen';
import { CertificatePage } from './CertificatePage';
import { SettingsScreen } from './SettingsScreen';
import { VolunteerProfile } from './VolunteerProfile';
import { AdminValidations } from './AdminValidations';

const SCREENS: [string, ReactElement][] = [
  ['Mis voluntariados', <MyParticipation />], ['Notificaciones', <NotificationsScreen />], ['Certificado', <CertificatePage />],
  ['Configuración', <SettingsScreen />], ['Perfil', <VolunteerProfile />], ['Validaciones', <AdminValidations />],
];
const ASKS_TO_LOG_IN = /iniciá sesión|no estás logueado/i;

const mount = (screen: ReactElement) => render(
  <MemoryRouter initialEntries={['/pantalla/e1']}>
    <AuthProvider><UiProvider>
      <Routes><Route path="/pantalla/:enrollmentId" element={screen} /></Routes>
    </UiProvider></AuthProvider>
  </MemoryRouter>,
).container;

describe('con la API sin contestar', () => {
  beforeEach(() => { vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {}))); });
  afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

  test.each(SCREENS)('%s: con la sesión guardada no pide iniciar sesión', (_, screen) => {
    localStorage.setItem('v_token', 'tok-123');
    localStorage.setItem('v_user', JSON.stringify({ id: 'u1', name: 'María García', email: 'maria@example.com', role: 'volunteer' }));
    expect(mount(screen)).not.toHaveTextContent(ASKS_TO_LOG_IN);
  });

  test.each(SCREENS)('%s: sin sesión la pide enseguida, sin esperar a la API', (_, screen) => {
    expect(mount(screen)).toHaveTextContent(ASKS_TO_LOG_IN);
  });
});
