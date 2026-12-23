// src/app/layout/AppShell.test.tsx
//
// Layout único (rediseño, DESIGN.md → Navegación por rol). Reemplaza a los tests de BottomNav, NGOBottomNav,
// CompanyBottomNav, NGOSidebarNav, CompanySidebarNav y del layout Root: las garantías son las mismas (cada rol ve
// su lista, el ítem activo se marca, los no leídos se cuentan, salir cierra la sesión), ahora sobre una sola pieza.
import { useState } from 'react';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import { Link, MemoryRouter, Routes, Route, useNavigate } from 'react-router';

const { auth, chat } = vi.hoisted(() => ({
  auth: {
    user: null as null | Record<string, unknown>,
    account: null as null | { name: string; avatar: string | null },
    logout: vi.fn(), openAuthModal: vi.fn(),
  },
  chat: { unreadTotal: 0 },
}));
vi.mock('../../lib/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('../../lib/ChatContext', () => ({ useChatOptional: () => chat }));
vi.mock('../components/AuthModal', () => ({ AuthModal: () => null }));
vi.mock('../../lib/api', async () => {
  const actual = await vi.importActual<typeof import('../../lib/api')>('../../lib/api');
  return { ...actual, api: { ...actual.api,
    notifications: { ...actual.api.notifications, unreadCount: vi.fn(), list: vi.fn().mockResolvedValue({ notifications: [], unread: 0 }) },
    team: { ...actual.api.team, mine: vi.fn() } } };
});

import { api } from '../../lib/api';
import { AppShell } from './AppShell';
import { NAV, flatSide, isActive, navRole } from './navConfig';

const as = (role: string | null) => {
  auth.user = role ? { id: `u-${role}`, name: 'Ana Pérez', email: 'ana@x.com', role, avatar: null } : null;
};

function app(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<AppShell />}>
          <Route path="*" element={<p>Pantalla</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

// En el DOM va primero la barra lateral (escritorio) y después la inferior (celular).
const sideBar = () => screen.getAllByRole('navigation', { name: 'Principal' })[0];
const tabBar = () => screen.getAllByRole('navigation', { name: 'Principal' })[1];
const labels = (nav: HTMLElement) => within(nav).getAllByRole('link').concat(within(nav).queryAllByRole('button'))
  .map(el => el.getAttribute('aria-label'));

// A la ONG y a la empresa las llevaba al Inicio de la voluntaria: "Hola, Admin. Empezá por una causa".
test.each([[null, '/'], ['volunteer', '/feed'], ['ngo', '/ngo/dashboard'], ['company', '/company/profile']])('el logo lleva a cada uno a su inicio (%s → %s)', (role, home) => {
  as(role);
  app('/momentos');   // en el celular, el logo está solo en las pantallas de inicio y en Momentos
  expect(screen.getAllByRole('link', { name: 'Sumate, inicio' }).map(l => l.getAttribute('href'))).toEqual([home, home]);
});

// El certificado salía impreso con la barra de navegación al costado.
test('al imprimir no salen la barra lateral, la de arriba ni la de abajo', () => {
  app('/momentos');
  for (const bar of [screen.getByRole('complementary'), screen.getByRole('banner'), tabBar()]) expect(bar).toHaveClass('print:hidden');
});

// Con el tema oscuro, el nombre del certificado salía gris claro sobre el papel.
test('se imprime siempre en claro, y al terminar vuelve el tema que había', () => {
  localStorage.setItem('v_theme', 'dark');
  app('/certificado/e1');
  const theme = () => document.documentElement.getAttribute('data-theme');
  expect(theme()).toBe('dark');
  fireEvent(window, new Event('beforeprint'));
  expect(theme()).toBe('light');
  fireEvent(window, new Event('afterprint'));
  expect(theme()).toBe('dark');
});

beforeEach(() => {
  as('volunteer');
  auth.account = null;
  chat.unreadTotal = 0;
  auth.logout.mockReset();
  auth.openAuthModal.mockReset();
  vi.mocked(api.notifications.unreadCount).mockReset().mockResolvedValue({ unread: 0 });
  vi.mocked(api.team.mine).mockReset().mockResolvedValue({ memberships: [] });
  localStorage.clear();
});

describe('navegación por rol (navConfig)', () => {
  test('voluntario: Inicio, Explorar, Crear, Mis voluntariados y Perfil abajo (cinco como máximo)', () => {
    expect(NAV.volunteer.tabs.map(i => i.label)).toEqual(['Inicio', 'Explorar', 'Crear', 'Mis voluntariados', 'Perfil']);
  });
  test('ONG: Panel, Explorar, Crear, Mensajes y Perfil abajo; en la lateral también Patrocinios, Publicaciones y Notificaciones', () => {
    expect(NAV.ngo.tabs.map(i => i.label)).toEqual(['Panel', 'Explorar', 'Crear', 'Mensajes', 'Perfil']);
    // La lateral tiene grupos (§320): flatSide da todos sus destinos.
    expect(flatSide(NAV.ngo.side).map(i => i.to)).toEqual(expect.arrayContaining(['/ngo/patrocinios', '/ngo/momentos', '/ngo/notifications']));
    expect(flatSide(NAV.ngo.side).map(i => i.to)).toContain('/ngo/equipo');   // §296
  });
  test('empresa: Notificaciones también en la barra inferior (en el celular no había otra forma de verlas)', () => {
    expect(NAV.company.tabs.map(i => i.label)).toEqual(['Panel', 'Explorar', 'Mensajes', 'Notificaciones', 'Perfil']);
  });
  test('ninguna barra inferior tiene más de cinco ítems', () => {
    for (const set of Object.values(NAV)) expect(set.tabs.length).toBeLessThanOrEqual(5);
  });
  test('navRole: un rol desconocido o sin sesión es visitante', () => {
    expect(navRole('ngo')).toBe('ngo');
    expect(navRole(undefined)).toBe('visitor');
    expect(navRole('admin')).toBe('visitor');
  });
  test('isActive: la ruta y sus subrutas; una que solo empieza igual no (/company/profilex)', () => {
    const profile = NAV.company.tabs.find(i => i.label === 'Perfil')!;
    expect(isActive(profile, '/company/profile')).toBe(true);
    expect(isActive(profile, '/company/profile/editar')).toBe(true);
    expect(isActive(profile, '/company/profilex')).toBe(false);
  });
  test('isActive: Panel de la ONG queda marcado en KPIs; "Crear" del voluntario nunca', () => {
    const panel = NAV.ngo.tabs.find(i => i.label === 'Panel')!;
    expect(isActive(panel, '/ngo/kpis/p1')).toBe(true);
    // §349: /ngo/empleados ya no existe (el equipo es /ngo/equipo).
    expect(isActive(panel, '/ngo/empleados/n1')).toBe(false);
    const create = NAV.volunteer.tabs.find(i => i.label === 'Crear')!;
    expect(isActive(create, '/momentos')).toBe(false);
  });
});

describe('<AppShell />', () => {
  test('voluntario: barra inferior con sus cinco destinos y el ítem activo marcado', () => {
    app('/explore');
    expect(labels(tabBar())).toEqual(['Inicio', 'Explorar', 'Crear', 'Mis voluntariados', 'Perfil']);
    expect(within(tabBar()).getByRole('link', { name: 'Explorar' })).toHaveAttribute('aria-current', 'page');
    expect(within(tabBar()).getByRole('link', { name: 'Inicio' })).not.toHaveAttribute('aria-current');
    expect(screen.getByText('Pantalla')).toBeInTheDocument();
  });

  test('ONG: la lateral lleva a /ngo/notifications con el contador de no leídas', async () => {
    as('ngo');
    vi.mocked(api.notifications.unreadCount).mockResolvedValue({ unread: 3 });
    app('/ngo/dashboard');
    const link = within(sideBar()).getByRole('link', { name: 'Notificaciones' });
    expect(link).toHaveAttribute('href', '/ngo/notifications');
    await waitFor(() => expect(within(link).getAllByText('3').length).toBeGreaterThan(0));
    expect(screen.getByText('Panel de la ONG')).toBeInTheDocument();
  });

  test('si falla el pedido de no leídas, no muestra contador ni rompe', async () => {
    as('ngo');
    vi.mocked(api.notifications.unreadCount).mockRejectedValue(new Error('red'));
    app('/ngo/notifications');
    const link = within(sideBar()).getByRole('link', { name: 'Notificaciones' });
    expect(link).toHaveAttribute('aria-current', 'page');
    await waitFor(() => expect(api.notifications.unreadCount).toHaveBeenCalled());
    expect(within(link).queryByText(/\d/)).not.toBeInTheDocument();
  });

  test('mensajes sin leer: el globito va solo en Mensajes y dice 9+ si son más de 9', () => {
    chat.unreadTotal = 12;
    app('/feed');
    const messages = within(sideBar()).getByRole('link', { name: 'Mensajes' });
    expect(within(messages).getAllByText('9+').length).toBeGreaterThan(0);
    expect(within(within(sideBar()).getByRole('link', { name: 'Explorar' })).queryByText('9+')).not.toBeInTheDocument();
  });

  // §305: la invitación a un equipo se ve en el Inicio y en "Equipos" del perfil; el punto en Perfil avisa desde
  // cualquier pantalla. Solo cuenta las invitaciones (los equipos activos no).
  test('invitaciones a equipos: el contador va en Perfil (barra inferior y lateral)', async () => {
    const m = (ngo_id: string, status: 'invited' | 'active') => ({ ngo_id, ngo_name: ngo_id, ngo_logo: null, role: 'coordinator' as const, status });
    vi.mocked(api.team.mine).mockResolvedValue({ memberships: [m('ngo-1', 'invited'), m('ngo-2', 'invited'), m('ngo-4', 'active')] });
    app('/explore');
    const tab = within(tabBar()).getByRole('link', { name: 'Perfil' });
    await waitFor(() => expect(within(tab).getByText('2')).toBeInTheDocument());
    expect(within(within(sideBar()).getByRole('link', { name: 'Perfil' })).getAllByText('2').length).toBeGreaterThan(0);
    expect(within(within(tabBar()).getByRole('link', { name: 'Inicio' })).queryByText('2')).not.toBeInTheDocument();
  });

  test('invitaciones: sin pendientes o si falla el pedido, Perfil va sin contador', async () => {
    vi.mocked(api.team.mine).mockResolvedValueOnce({ memberships: [{ ngo_id: 'ngo-4', ngo_name: 'T', ngo_logo: null, role: 'communicator', status: 'active' }] });
    const { unmount } = app('/explore');
    await waitFor(() => expect(api.team.mine).toHaveBeenCalled());
    expect(within(within(tabBar()).getByRole('link', { name: 'Perfil' })).queryByText(/\d/)).not.toBeInTheDocument();
    unmount();
    vi.mocked(api.team.mine).mockRejectedValueOnce(new Error('red'));
    app('/explore');
    await waitFor(() => expect(api.team.mine).toHaveBeenCalledTimes(2));
    expect(within(within(tabBar()).getByRole('link', { name: 'Perfil' })).queryByText(/\d/)).not.toBeInTheDocument();
  });

  test('invitaciones: al cambiar de pantalla se vuelve a consultar (aceptar borra el contador)', async () => {
    const invited = { ngo_id: 'ngo-1', ngo_name: 'S', ngo_logo: null, role: 'coordinator' as const, status: 'invited' as const };
    vi.mocked(api.team.mine).mockResolvedValueOnce({ memberships: [invited] })
      .mockResolvedValue({ memberships: [{ ...invited, status: 'active' }] });
    app('/feed');
    const tab = () => within(tabBar()).getByRole('link', { name: 'Perfil' });
    await waitFor(() => expect(within(tab()).getByText('1')).toBeInTheDocument());
    fireEvent.click(within(tabBar()).getByRole('link', { name: 'Explorar' }));
    await waitFor(() => expect(within(tab()).queryByText('1')).not.toBeInTheDocument());
  });

  test('ONG y empresa no consultan invitaciones (son de voluntarios)', async () => {
    as('ngo');
    app('/ngo/dashboard');
    await waitFor(() => expect(api.notifications.unreadCount).toHaveBeenCalled());
    expect(api.team.mine).not.toHaveBeenCalled();
  });

  test('barra superior en el Inicio del voluntario: logo, notificaciones y mensajes con su contador', async () => {
    chat.unreadTotal = 2;
    vi.mocked(api.notifications.unreadCount).mockResolvedValue({ unread: 1 });
    app('/feed');
    expect(await screen.findByRole('link', { name: 'Notificaciones, 1 sin leer' })).toHaveAttribute('href', '/notifications');
    expect(screen.getByRole('link', { name: 'Mensajes, 2 sin leer' })).toHaveAttribute('href', '/messages');
  });

  test('sin barra superior fuera de las pantallas de inicio', () => {
    app('/explore');
    expect(screen.queryByRole('link', { name: /^Notificaciones/ , hidden: false })).not.toBeNull(); // la de la lateral
    expect(screen.queryAllByRole('banner')).toHaveLength(0);
  });

  test('visitante: "Ingresar" (abajo) y "Crear cuenta" (lateral) abren el login; no hay "Cerrar sesión"', () => {
    as(null);
    app('/');
    fireEvent.click(within(tabBar()).getByRole('button', { name: 'Ingresar' }));
    expect(auth.openAuthModal).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Crear cuenta' }));
    expect(auth.openAuthModal).toHaveBeenLastCalledWith(expect.any(String), 'register');
    expect(screen.queryByRole('button', { name: 'Cerrar sesión' })).not.toBeInTheDocument();
    // En la portada, la barra superior ofrece ingresar
    expect(screen.getByRole('banner')).toHaveTextContent('Ingresar');
  });

  test('"Cerrar sesión" cierra la sesión y vuelve al inicio', () => {
    app('/explore');
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar sesión' }));
    expect(auth.logout).toHaveBeenCalledTimes(1);
  });

  test('el perfil se dibuja con el avatar de la persona (iniciales sin foto)', () => {
    app('/profile');
    const perfil = within(tabBar()).getByRole('link', { name: 'Perfil' });
    expect(perfil).toHaveTextContent('AP');
    expect(perfil).toHaveAttribute('aria-current', 'page');
    // El aro del ítem activo es redondo, como el avatar de una persona (T6, §334).
    const ring = perfil.querySelector('[data-initial]')!.parentElement!;
    expect(ring.className).toContain('ring-2');
    expect(ring.className).toContain('rounded-full');
  });

  // T6 (§335, hallazgo C9): en una ONG o una empresa, `user` es la persona que se registró ("Ana Pérez"). El avatar
  // de la cuenta es el de la organización (`account`, de /auth/me): su logo o las iniciales de su nombre.
  test('ONG con logo: el avatar de la cuenta es el logo de la organización, cuadrado', () => {
    as('ngo');
    auth.account = { name: 'Sustentando', avatar: 'https://img.test/logo.png' };
    app('/ngo/profile');
    const perfil = within(tabBar()).getByRole('link', { name: 'Perfil' });
    const img = perfil.querySelector('img')!;
    expect(img).toHaveAttribute('src', 'https://img.test/logo.png');
    expect(img.style.borderRadius).toBe('28%');
    expect(perfil).not.toHaveTextContent('AP');
    // También en la barra lateral (el grupo "Mi ONG").
    expect(within(sideBar()).getByRole('button', { name: 'Mi ONG' }).querySelector('img')).toHaveAttribute('src', 'https://img.test/logo.png');
  });

  test('empresa sin logo: las iniciales de la empresa, no las de la persona', () => {
    as('company');
    auth.account = { name: 'TechCorp', avatar: null };
    app('/company/dashboard');
    const perfil = within(tabBar()).getByRole('link', { name: 'Perfil' });
    expect(perfil).toHaveTextContent('TE');
    expect(perfil).not.toHaveTextContent('AP');
  });

  test('ONG sin `account` todavía (o si /auth/me falló): las iniciales del usuario, como antes', () => {
    as('ngo');
    app('/ngo/dashboard');
    expect(within(tabBar()).getByRole('link', { name: 'Perfil' })).toHaveTextContent('AP');
  });

  test('un voluntario se dibuja siempre con su propia foto, aunque quede un `account` colgado', () => {
    auth.account = { name: 'Sustentando', avatar: 'https://img.test/logo.png' };
    app('/feed');
    const perfil = within(tabBar()).getByRole('link', { name: 'Perfil' });
    expect(perfil).toHaveTextContent('AP');
    expect(perfil.querySelector('img')).toBeNull();
  });

  test('el botón de tema cambia a oscuro y lo recuerda', () => {
    app('/feed');
    fireEvent.click(screen.getByRole('button', { name: 'Cambiar a tema oscuro' }));
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(localStorage.getItem('v_theme')).toBe('dark');
    expect(screen.getByRole('button', { name: 'Cambiar a tema claro' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cambiar a tema claro' }));
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });

  // Para saltar el menú: sin <main>, el lector de pantalla lo leía entero en cada pantalla.
  test('la pantalla va en la región principal, sin el menú ni la barra de arriba', () => {
    app('/feed');
    const main = screen.getByRole('main');
    expect(within(main).getByText('Pantalla')).toBeInTheDocument();
    expect(within(main).queryByRole('navigation')).toBeNull();
    expect(within(main).queryByRole('banner')).toBeNull();
    expect(main.parentElement).toContainElement(screen.getByRole('banner'));
  });

  test('el título de la pestaña es el de la pantalla, también si aparece después de cargar', async () => {
    function Screen() {
      const [title, setTitle] = useState('');
      return title ? <h1>{title}</h1> : <button onClick={() => setTitle('Mis voluntariados')}>cargar</button>;
    }
    const { unmount } = render(
      <MemoryRouter initialEntries={['/participation']}><Routes><Route element={<AppShell />}><Route path="*" element={<Screen />} /></Route></Routes></MemoryRouter>);
    expect(document.title).toBe('Sumate');
    fireEvent.click(screen.getByText('cargar'));
    await waitFor(() => expect(document.title).toBe('Mis voluntariados · Sumate'));
    unmount();
    app('/feed');   // una pantalla sin título propio no hereda el de la anterior
    expect(document.title).toBe('Sumate');
  });

  test('el contenedor exterior no se encoge (flex-shrink-0, §128)', () => {
    const { container } = app('/feed');
    expect(container.firstElementChild).toHaveClass('flex-shrink-0');
  });
});

// D27 (Issue #28, sesión exploratoria §245): al pasar de una pantalla a otra se quedaba el scroll de la anterior
// (Explorar abría con scrollY = 1111). Criterio: una navegación nueva (link, navigate) vuelve arriba; "atrás" (POP)
// y un link a un #ancla no, para no pisar al navegador ni al ancla.
describe('volver arriba al cambiar de pantalla (D27)', () => {
  function Links() {
    const navigate = useNavigate();
    return (
      <>
        <Link to="/explore">a explorar</Link>
        <Link to="/ngo/profile#mercadopago">al ancla</Link>
        <button type="button" onClick={() => navigate(-1)}>atrás</button>
      </>
    );
  }
  const mount = () => render(
    <MemoryRouter initialEntries={['/feed']}>
      <Routes>
        <Route element={<AppShell />}>
          <Route path="*" element={<Links />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );

  test('un link a otra pantalla llama a scrollTo(0, 0)', () => {
    // Arrange
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    mount();
    scrollTo.mockClear();

    // Act
    fireEvent.click(screen.getByRole('link', { name: 'a explorar' }));

    // Assert
    expect(scrollTo).toHaveBeenCalledWith(0, 0);
    scrollTo.mockRestore();
  });

  test('"atrás" y un link con #ancla no vuelven arriba', () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    mount();
    fireEvent.click(screen.getByRole('link', { name: 'a explorar' }));
    scrollTo.mockClear();

    fireEvent.click(screen.getByRole('button', { name: 'atrás' }));
    fireEvent.click(screen.getByRole('link', { name: 'al ancla' }));

    expect(scrollTo).not.toHaveBeenCalled();
    scrollTo.mockRestore();
  });
});
