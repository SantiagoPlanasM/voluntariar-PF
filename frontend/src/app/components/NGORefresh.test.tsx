// src/app/components/NGORefresh.test.tsx
//
// Lo que la ONG tiene abierto se actualiza sin pasar por "cargando" (el esqueleto achicaba la página y la ONG aparecía arriba de
// todo): después de aceptar o rechazar a alguien, y cuando llega un aviso en vivo porque se postuló alguien más.
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';

const { chat } = vi.hoisted(() => ({ chat: { notificationTick: 0 } }));
vi.mock('../../lib/ChatContext', () => ({ useChatOptional: () => chat }));
vi.mock('../../lib/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1', name: 'ONG', role: 'ngo' } }) }));
vi.mock('./NGOShortcuts', () => ({ NGOShortcuts: () => null }));
vi.mock('./MercadoPagoAccount', () => ({ MercadoPagoBanner: () => null }));
vi.mock('./MomentsFeed', () => ({ MomentsFeed: () => null }));
import { api } from '../../lib/api';
import { UiProvider } from '../ui/UiProvider';
import { NGOApplications } from './NGOApplications';
import { NGODashboard } from './NGODashboard';
import { NGOProjectDetail } from './NGOProjectDetail';

const persona = (id: string, volunteer_name: string) => ({
  id, user_id: `u-${id}`, project_id: 'proj-1', project_title: 'Huerta', status: 'pending', created_at: '2026-10-14 12:00:00',
  volunteer_name, volunteer_email: `${id}@example.com`, hours_logged: 0,
});
const JUAN = persona('juan', 'Juan Pérez');
const MARIA = persona('maria', 'María García');
const project = { id: 'proj-1', ngo_id: 'ngo-1', title: 'Huerta', type: 'fugaz', status: 'active', volunteers_needed: 9, current_volunteers: 1 };
const ngo = { id: 'ngo-1', name: 'Sustentando' };

/** `con`: la respuesta de la API con esa gente esperando. */
const PANTALLAS = {
  panel: { ruta: '/ngo/dashboard', titulo: 'Sustentando', cargando: 'Cargando el panel', aprobar: 'Aprobar a Juan Pérez en Huerta',
    pedido: () => vi.spyOn(api.ngos, 'me'),
    con: (gente: object[]) => ({ ngo, projects: [], pending_enrollments: gente,
      stats: { active_projects: 1, total_volunteers: 1, total_funding: 0, pending_enrollments: gente.length } }) as never },
  detalle: { ruta: '/ngo/dashboard/project/proj-1', titulo: 'Huerta', cargando: 'Cargando voluntariado', aprobar: 'Aprobar',
    pedido: () => vi.spyOn(api.enrollments, 'byProject'),
    con: (gente: object[]) => ({ enrollments: gente }) as never },
  postulaciones: { ruta: '/ngo/postulaciones', titulo: 'Postulaciones', cargando: 'Cargando', aprobar: 'Aprobar a Juan Pérez',
    pedido: () => vi.spyOn(api.enrollments, 'manage'),
    con: (gente: object[]) => ({ ngo, projects: [{ ...project, roles: [] }], enrollments: gente, truncated: false }) as never },
};
type Pantalla = (typeof PANTALLAS)[keyof typeof PANTALLAS];

const arbol = (p: Pantalla) => (
  <UiProvider><MemoryRouter initialEntries={[p.ruta]}><Routes>
    <Route path="/ngo/dashboard" element={<NGODashboard />} />
    <Route path="/ngo/dashboard/project/:projectId" element={<NGOProjectDetail />} />
    <Route path="/ngo/postulaciones" element={<NGOApplications />} />
  </Routes></MemoryRouter></UiProvider>
);
const abrir = (p: Pantalla) => {
  const { rerender } = render(arbol(p));
  /** ChatContext recibió `{ type: 'notification' }`. */
  return { avisar: () => { chat.notificationTick += 1; rerender(arbol(p)); } };
};
const conJuan = async (p: Pantalla) => {
  const vista = abrir(p);
  await screen.findByRole('button', { name: p.aprobar });
  return { ...vista, titulo: screen.getByRole('heading', { level: 1, name: p.titulo }) };
};
const aprobar = (p: Pantalla) => screen.getByRole('button', { name: p.aprobar });
/** Los pedidos quedan en vuelo: se contestan a mano, en el orden que haga falta. */
const enVuelo = (pedido: ReturnType<Pantalla['pedido']>) => {
  const respuestas: ((v: never) => void)[] = [];
  pedido.mockImplementation(() => new Promise<never>(r => { respuestas.push(r); }));
  return (n: number, v: never) => act(async () => { respuestas[n](v); });
};

beforeEach(() => {
  vi.restoreAllMocks();
  chat.notificationTick = 0;
  vi.spyOn(api.projects, 'get').mockResolvedValue({ project } as never);
  vi.spyOn(api.enrollments, 'updateStatus').mockResolvedValue({ message: 'ok' });
});

const DECIDE = [['el panel', PANTALLAS.panel], ['el detalle', PANTALLAS.detalle]] as const;
describe.each(DECIDE)('La ONG decide desde %s', (_, p) => {
  test('la pantalla sigue a la vista, avisa y no deja mandar la decisión dos veces', async () => {
    const pedido = p.pedido().mockResolvedValueOnce(p.con([JUAN]));
    const contestar = enVuelo(pedido);
    const { titulo } = await conJuan(p);
    fireEvent.click(aprobar(p));
    await waitFor(() => expect(pedido).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('Aprobaste a Juan Pérez')).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: p.cargando })).toBeNull();
    expect(titulo).toBeInTheDocument();   // el mismo elemento: no se volvió a montar
    expect(aprobar(p)).toBeDisabled();

    await contestar(0, p.con([]));
    expect(screen.queryByRole('button', { name: p.aprobar })).toBeNull();
  });

  test('si lo nuevo no llega, la pantalla queda como estaba y lo avisa', async () => {
    p.pedido().mockResolvedValueOnce(p.con([JUAN])).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const { titulo } = await conJuan(p);
    fireEvent.click(aprobar(p));
    expect(await screen.findByText('Se guardó, pero no pudimos actualizar la página. Recargala para verlo.')).toBeInTheDocument();
    expect(titulo).toBeInTheDocument();
  });

  test('si la primera carga falla, "Reintentar" sí muestra que está cargando', async () => {
    p.pedido().mockRejectedValueOnce(new TypeError('Failed to fetch')).mockReturnValueOnce(new Promise<never>(() => {}));
    abrir(p);
    fireEvent.click(await screen.findByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByRole('status', { name: p.cargando })).toBeInTheDocument();
  });
});

describe.each(Object.entries(PANTALLAS))('Llega un aviso en vivo con esto a la vista: %s', (_, p) => {
  test('aparece quien se acaba de postular, sin pasar por "cargando"', async () => {
    const pedido = p.pedido().mockResolvedValueOnce(p.con([JUAN]));
    const contestar = enVuelo(pedido);
    const { avisar, titulo } = await conJuan(p);
    avisar();
    expect(pedido).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('status', { name: p.cargando })).toBeNull();
    expect(titulo).toBeInTheDocument();

    await contestar(0, p.con([JUAN, MARIA]));
    expect(screen.getByText('María García')).toBeInTheDocument();
  });

  // Al abrir la app, la conexión en vivo también cuenta como un aviso.
  test('en la primera carga no pide dos veces a la vez: muestra lo que llega y recién ahí vuelve a pedir', async () => {
    const pedido = p.pedido();
    const contestar = enVuelo(pedido);
    const { avisar } = abrir(p);
    avisar();
    expect(pedido).toHaveBeenCalledTimes(1);
    await contestar(0, p.con([JUAN]));
    expect(aprobar(p)).toBeInTheDocument();
    expect(pedido).toHaveBeenCalledTimes(2);
  });

  test('los avisos de antes de entrar no cuentan: pide una sola vez', async () => {
    chat.notificationTick = 7;
    const pedido = p.pedido().mockResolvedValue(p.con([JUAN]));
    await conJuan(p);
    expect(pedido).toHaveBeenCalledTimes(1);
  });

  test('si ese pedido falla, la pantalla queda como estaba y no dice nada', async () => {
    const pedido = p.pedido().mockResolvedValueOnce(p.con([JUAN])).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const { avisar } = await conJuan(p);
    await act(async () => { avisar(); });
    expect(pedido).toHaveBeenCalledTimes(2);
    expect(aprobar(p)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText(/no pudimos/i)).toBeNull();
  });

  test('dos avisos seguidos: la respuesta más vieja llega última y no pisa a la nueva', async () => {
    const pedido = p.pedido().mockResolvedValueOnce(p.con([JUAN]));
    const contestar = enVuelo(pedido);
    const { avisar } = await conJuan(p);
    avisar();
    avisar();
    expect(pedido).toHaveBeenCalledTimes(3);
    await contestar(1, p.con([JUAN, MARIA]));
    await contestar(0, p.con([JUAN]));
    expect(screen.getByText('María García')).toBeInTheDocument();
  });

  test('si no había podido cargar, se recupera sola', async () => {
    p.pedido().mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce(p.con([JUAN]));
    const { avisar } = abrir(p);
    await screen.findByRole('button', { name: 'Reintentar' });
    await act(async () => { avisar(); });
    expect(aprobar(p)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reintentar' })).toBeNull();
  });
});
