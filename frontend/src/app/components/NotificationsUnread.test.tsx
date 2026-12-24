// src/app/components/NotificationsUnread.test.tsx
//
// §152: NotificationsScreen mostraba "N sin leer" contando las no leídas de la lista que recibe, que el
// backend limita a 50. Con más de 50 sin leer decía 50 o menos (lo mismo pasaba con `unread` del backend,
// que filtraba esas 50 en JS). Ahora usa `unread` de GET /api/notifications, que es un COUNT sobre todas.
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

const auth = { user: { id: 'u1', name: 'María', email: 'm@example.com', role: 'volunteer' } };
vi.mock('../../lib/AuthContext', () => ({ useAuth: () => auth }));

vi.mock('../../lib/api', async () => {
  const actual = await vi.importActual<typeof import('../../lib/api')>('../../lib/api');
  return { ...actual, api: { ...actual.api, notifications: { ...actual.api.notifications, list: vi.fn(), markAllRead: vi.fn() } } };
});

import { api } from '../../lib/api';
import { NotificationsScreen } from './NotificationsScreen';

const notif = (id: string, read: boolean) => ({
  id, user_id: 'u1', type: 'new_project', title: `Aviso ${id}`, body: '', read, created_at: '2026-10-14T12:00:00Z',
});

describe('NotificationsScreen: "N sin leer" sale del contador del backend', () => {
  beforeEach(() => { vi.mocked(api.notifications.list).mockReset(); vi.mocked(api.notifications.markAllRead).mockReset(); });

  test('la lista trae 1 no leída pero el backend cuenta 63 → "63 sin leer"', async () => {
    vi.mocked(api.notifications.list).mockResolvedValue({ notifications: [notif('a', false), notif('b', true)], unread: 63 });
    render(<MemoryRouter><NotificationsScreen /></MemoryRouter>);
    expect(await screen.findByText('63 sin leer')).toBeInTheDocument();
    expect(screen.queryByText('1 sin leer')).not.toBeInTheDocument();
    expect(screen.getByText('Marcar todo leído')).toBeInTheDocument();
  });

  // A 320 px el botón no entra al lado del título: empujaba toda la pantalla 27 px de costado.
  test('"Marcar todo leído" pasa abajo del título si no entra', async () => {
    vi.mocked(api.notifications.list).mockResolvedValue({ notifications: [notif('a', false)], unread: 1 });
    render(<MemoryRouter><NotificationsScreen /></MemoryRouter>);
    expect(await screen.findByRole('button', { name: 'Marcar todo leído' })).toHaveClass('ml-auto');
    expect(screen.getByRole('heading', { level: 1, name: 'Notificaciones' }).parentElement).toHaveClass('flex-wrap', 'min-h-14');
  });

  // Cada aviso repetía su ícono: grande en un círculo gris y otra vez, chiquito, encima.
  test('un solo ícono por aviso, en el color de su tipo; un tipo sin color propio es una novedad más', async () => {
    vi.mocked(api.notifications.list).mockResolvedValue({ unread: 0, notifications: [
      { ...notif('a', true), type: 'enrollment_approved' }, { ...notif('b', true), type: 'enrollment_rejected' }, { ...notif('c', true), type: 'donation_received' },
    ] });
    render(<MemoryRouter><NotificationsScreen /></MemoryRouter>);
    await screen.findByText('Aviso a');
    const icons = screen.getAllByRole('listitem').map(li => [...li.querySelectorAll('svg')]);
    expect(icons.map(i => i.length)).toEqual([1, 1, 1]);
    const circles = icons.map(([svg]) => svg.parentElement);
    expect(circles[0]).toHaveClass('w-11', 'bg-people', 'text-white');
    expect(circles[1]).toHaveClass('w-11', 'bg-ink-muted', 'text-on-ink');
    expect(circles[2]).toHaveClass('w-11', 'bg-ink', 'text-on-ink');
  });

  test('unread 0 → sin "sin leer" ni botón, aunque la lista traiga una con read=false', async () => {
    vi.mocked(api.notifications.list).mockResolvedValue({ notifications: [notif('a', false)], unread: 0 });
    render(<MemoryRouter><NotificationsScreen /></MemoryRouter>);
    await screen.findByText('Aviso a');
    expect(screen.queryByText(/sin leer/)).not.toBeInTheDocument();
    expect(screen.queryByText('Marcar todo leído')).not.toBeInTheDocument();
  });

  test('"Marcar todo leído" recarga y toma el contador nuevo del backend', async () => {
    vi.mocked(api.notifications.list)
      .mockResolvedValueOnce({ notifications: [notif('a', false)], unread: 70 })
      .mockResolvedValueOnce({ notifications: [notif('a', true)], unread: 0 });
    vi.mocked(api.notifications.markAllRead).mockResolvedValue(undefined as never);
    render(<MemoryRouter><NotificationsScreen /></MemoryRouter>);
    fireEvent.click(await screen.findByText('Marcar todo leído'));
    await waitFor(() => expect(screen.queryByText(/sin leer/)).not.toBeInTheDocument());
    expect(api.notifications.list).toHaveBeenCalledTimes(2);
  });

  test('mientras carga no muestra ningún "sin leer"', async () => {
    vi.mocked(api.notifications.list).mockReturnValue(new Promise(() => {}));   // nunca responde
    render(<MemoryRouter><NotificationsScreen /></MemoryRouter>);
    expect(screen.getByText('Notificaciones')).toBeInTheDocument();
    expect(screen.queryByText(/sin leer/)).not.toBeInTheDocument();
    expect(screen.queryByText('Marcar todo leído')).not.toBeInTheDocument();
  });

  test('si la carga falla, no queda un contador viejo', async () => {
    vi.mocked(api.notifications.list)
      .mockResolvedValueOnce({ notifications: [notif('a', false)], unread: 5 })
      .mockRejectedValueOnce(new TypeError('Failed to fetch'));   // sin conexión → mensaje genérico
    vi.mocked(api.notifications.markAllRead).mockResolvedValue(undefined as never);
    render(<MemoryRouter><NotificationsScreen /></MemoryRouter>);
    fireEvent.click(await screen.findByText('Marcar todo leído'));
    await screen.findByText(/No pudimos cargar tus notificaciones/);
    expect(screen.queryByText(/sin leer/)).not.toBeInTheDocument();
  });
});

test('un texto sin espacios (el mail de quien rechazó una invitación) se parte: no agranda la pantalla', async () => {
  const title = 'maria.fernandez.coordinacion@organizacioncordobesadevoluntarios.org.ar rechazó la invitación a tu equipo';
  vi.mocked(api.notifications.list).mockResolvedValue({ notifications: [{ ...notif('a', false), title }], unread: 1 });
  render(<MemoryRouter><NotificationsScreen /></MemoryRouter>);
  expect((await screen.findByText(title)).parentElement).toHaveClass('min-w-0', 'wrap-anywhere');
});
