// src/app/layout/MenuCounts.test.tsx — los números del menú, después de hacer algo sin cambiar de pantalla.
//
// Se pedían al cambiar de pantalla y con cada aviso en vivo: al aprobar a alguien desde el Panel, el menú seguía en 4 con 3 en la
// lista, y con todos los avisos leídos decía "Notificaciones 9+".
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';

const { auth } = vi.hoisted(() => ({ auth: { user: null as null | Record<string, unknown>, account: null, logout: vi.fn(), openAuthModal: vi.fn() } }));
vi.mock('../../lib/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('../../lib/ChatContext', () => ({ useChatOptional: () => null }));
vi.mock('../components/AuthModal', () => ({ AuthModal: () => null }));

import { api } from '../../lib/api';
import { AppShell } from './AppShell';

/** Lo que tiene el servidor; una escritura lo baja en uno, salvo que falle. */
let quedan = 4;
let falla = false;
const servidor = vi.fn(async (_url: string, opts?: RequestInit) => {
  if (opts?.method) {
    if (falla) return new Response(JSON.stringify({ error: 'No se pudo' }), { status: 500 });
    quedan -= 1;
  }
  const memberships = Array.from({ length: quedan }, (_, i) => ({ ngo_id: `n${i}`, status: 'invited' }));
  return new Response(JSON.stringify({ unread: quedan, pending: quedan, memberships }), { status: 200 });
});

const ACCIONES: [string, string, string, () => Promise<unknown>][] = [
  ['decidir una postulación', 'ngo', 'Postulaciones', () => api.enrollments.updateStatus('e1', 'approved')],
  ['decidir varias juntas', 'ngo', 'Postulaciones', () => api.enrollments.bulk(['e1', 'e2'], 'rejected')],
  ['abrir un aviso', 'company', 'Notificaciones', () => api.notifications.markRead('n1')],
  ['marcar todos los avisos como leídos', 'volunteer', 'Notificaciones', () => api.notifications.markAllRead()],
  ['aceptar una invitación a un equipo', 'volunteer', 'Perfil', () => api.team.accept('n0')],
  ['rechazarla', 'volunteer', 'Perfil', () => api.team.leave('n0')],
];
const link = async (role: string, name: string) => {
  auth.user = { id: 'u1', name: 'Ana Pérez', email: 'ana@x.com', role, avatar: null };
  render(<MemoryRouter initialEntries={['/ngo/postulaciones']}><Routes>
    <Route element={<AppShell />}><Route path="*" element={<p>Pantalla</p>} /></Route>
  </Routes></MemoryRouter>);
  const item = within(screen.getAllByRole('navigation', { name: 'Principal' })[0]).getByRole('link', { name: new RegExp(`${name}$`) });
  await waitFor(() => expect(within(item).getAllByText('4').length).toBeGreaterThan(0));
  return item;
};

beforeEach(() => { quedan = 4; falla = false; servidor.mockClear(); vi.stubGlobal('fetch', servidor); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('el menú cuenta lo mismo que la pantalla', () => {
  test.each(ACCIONES)('al %s, el número baja sin cambiar de pantalla', async (_, role, name, accion) => {
    const item = await link(role, name);
    await act(async () => { await accion(); });
    await waitFor(() => expect(within(item).getAllByText('3').length).toBeGreaterThan(0));
    expect(within(item).queryByText('4')).toBeNull();
  });

  test('si no se guardó, no vuelve a pedir nada', async () => {
    await link('ngo', 'Postulaciones');
    falla = true;
    servidor.mockClear();
    await act(async () => { await api.enrollments.updateStatus('e1', 'approved').catch(() => {}); });
    expect(servidor).toHaveBeenCalledTimes(1);
  });
});
