// src/app/components/NGORefresh.test.tsx
//
// Lo que la ONG tiene abierto se actualiza sin pasar por "cargando" (el esqueleto achicaba la página y la ONG aparecía arriba de
// todo): después de aceptar o rechazar a alguien, y cuando llega un aviso en vivo porque se postuló alguien más. En Postulaciones, lo
// elegido sigue a la lista: no se decide sobre quien ya no se ve. En el detalle, un refresco que venía en camino no pisa lo recién guardado,
// y una entrevista que agendó otra persona del equipo no se pisa sin avisar.
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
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
    fireEvent.click(aprobar(p));
    expect(api.enrollments.updateStatus).toHaveBeenCalledTimes(1);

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

describe('El detalle: se guarda algo mientras viene en camino un refresco con lo de antes', () => {
  const p = PANTALLAS.detalle;
  /** Se postuló Juan y salió el refresco. Cada pedido trae lo que había en la base cuando salió, y llega recién cuando se lo suelta. */
  const conRefrescoEnCamino = async (maria: object) => {
    const base = { project: { ...project }, maria: { ...MARIA, ...maria } as typeof MARIA & { interview?: object }, nuevos: [] as object[] };
    const respuestas: (() => void)[] = [];
    vi.spyOn(api.projects, 'get').mockImplementation(async () => ({ project: { ...base.project } }) as never);
    p.pedido().mockImplementation(() => {
      const foto = { enrollments: [{ ...base.maria }, ...base.nuevos] } as never;
      return new Promise(r => { respuestas.push(() => r(foto)); });
    });
    const { avisar } = abrir(p);
    const llega = (n: number) => act(async () => { respuestas[n](); });
    await llega(0);
    base.nuevos = [JUAN];
    avisar();
    expect(respuestas).toHaveLength(2);
    return { base, llega };
  };

  test('finalizar: sigue finalizado', async () => {
    const { base, llega } = await conRefrescoEnCamino({ status: 'approved' });
    vi.spyOn(api.projects, 'update').mockImplementation(async () => { base.project.status = 'completed'; return { project: { ...base.project } } as never; });
    fireEvent.click(screen.getByRole('button', { name: 'Finalizar' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Finalizar voluntariado' }));
    expect(await screen.findByText('Finalizado')).toBeInTheDocument();
    await llega(1);
    expect(screen.getByText('Finalizado')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Finalizar' })).not.toBeInTheDocument();
  });

  test('cargar horas: siguen las que se guardaron, y quien se postuló aparece igual', async () => {
    const { base, llega } = await conRefrescoEnCamino({ status: 'approved' });
    vi.spyOn(api.enrollments, 'logHours').mockImplementation(async (_, hours) => { base.maria.hours_logged = hours; return {} as never; });
    const horas = screen.getByRole('spinbutton', { name: 'Horas de María García' });
    fireEvent.change(horas, { target: { value: '4' } });
    fireEvent.click(screen.getByRole('button', { name: /Guardar/ }));
    expect(await screen.findByText('Guardaste 4 horas de María García')).toBeInTheDocument();
    await llega(1);
    expect(horas).toHaveValue(4);
    await llega(2);
    expect(horas).toHaveValue(4);
    expect(screen.getByText('Juan Pérez')).toBeInTheDocument();
  });

  test('marcar la entrevista como realizada: sigue realizada', async () => {
    const interview = { id: 'i1', enrollment_id: 'maria', date: '2020-01-10', time: '15:00', link: null, place: null, note: null, status: 'scheduled' };
    const { base, llega } = await conRefrescoEnCamino({ interview });
    vi.spyOn(api.enrollments, 'updateInterview').mockImplementation(async () => {
      base.maria.interview = { ...interview, status: 'done' };
      return { interview: base.maria.interview } as never;
    });
    fireEvent.click(screen.getByRole('button', { name: 'Marcar realizada' }));
    expect(await screen.findByText('Entrevista realizada')).toBeInTheDocument();
    await llega(1);
    expect(screen.getByText('Entrevista realizada')).toBeInTheDocument();
  });
});

describe('El detalle: otra persona del equipo cambia la entrevista mientras completo el formulario', () => {
  const p = PANTALLAS.detalle;
  const entrevista = (over: object = {}) => ({ id: 'i1', enrollment_id: 'maria', date: '2030-03-29', time: '18:00', link: null, place: 'Plaza', note: null, status: 'scheduled', ...over });
  const con = (interview: object | null) => p.con([{ ...MARIA, interview }]);
  const campo = (label: string) => screen.getByLabelText(label);
  const guardar = () => fireEvent.click(screen.getByRole('button', { name: 'Guardar entrevista' }));
  /** Abro el formulario con `antes`, lo completo para el 27 y, sin guardar, la entrevista pasa a ser `despues`. */
  const mientras = async (antes: object | null, boton: string, despues: object | null) => {
    const pedido = p.pedido().mockResolvedValueOnce(con(antes)).mockResolvedValue(con(despues));
    const mandado = {
      agendar: vi.spyOn(api.enrollments, 'scheduleInterview').mockResolvedValue({ interview: entrevista({ date: '2030-03-27' }) } as never),
      cambiar: vi.spyOn(api.enrollments, 'updateInterview').mockResolvedValue({ interview: entrevista({ date: '2030-03-27' }) } as never),
    };
    const { avisar } = abrir(p);
    fireEvent.click(await screen.findByRole('button', { name: boton }));
    fireEvent.change(campo('Fecha de la entrevista'), { target: { value: '2030-03-27' } });
    fireEvent.change(campo('Hora de la entrevista'), { target: { value: '10:00' } });
    fireEvent.change(campo('Lugar de la entrevista'), { target: { value: 'Sede' } });
    avisar();
    await waitFor(() => expect(pedido).toHaveBeenCalledTimes(2));
    await act(async () => {});
    return mandado;
  };
  const NUEVA = { date: '2030-03-27', time: '10:00', place: 'Sede' };

  test.each([
    ['la agendó: lo dice y no la pisa', null, 'Agendar entrevista', entrevista(), /otra persona del equipo.*29 de mar.*18:00/, 'cambiar'],
    ['la cambió de día: lo mismo', entrevista({ date: '2030-03-28' }), 'Reprogramar', entrevista(), /otra persona del equipo.*29 de mar.*18:00/, 'cambiar'],
    ['la canceló: lo mismo', entrevista(), 'Reprogramar', entrevista({ status: 'cancelled' }), /otra persona del equipo.*canceló/, 'agendar'],
  ] as const)('%s; si se guarda de nuevo, vale lo mío', async (_, antes, boton, despues, dice, manda) => {
    const mandado = await mientras(antes, boton, despues);
    guardar();
    expect(await screen.findByRole('alert')).toHaveTextContent(dice);
    expect(mandado.agendar).not.toHaveBeenCalled();
    expect(mandado.cambiar).not.toHaveBeenCalled();
    expect(campo('Fecha de la entrevista')).toHaveValue('2030-03-27');   // lo que completé sigue ahí

    guardar();
    await waitFor(() => expect(mandado[manda]).toHaveBeenCalledWith('maria', NUEVA));
  });

  test('si no cambió nada, guarda de una', async () => {
    const mandado = await mientras(entrevista(), 'Reprogramar', { ...entrevista() });
    guardar();
    await waitFor(() => expect(mandado.cambiar).toHaveBeenCalledWith('maria', NUEVA));
  });
});

describe('Postulaciones, con gente elegida: la lista cambia sola', () => {
  const p = PANTALLAS.postulaciones;
  const LUCIA = persona('lucia', 'Lucía Soto');
  /** María se bajó y otra persona de la ONG ya aprobó a Juan. */
  const DESPUES = [{ ...JUAN, status: 'approved' }, LUCIA];
  const barra = () => screen.getByRole('region', { name: 'Elegidas' });
  const elegirLasTres = async (despues: object[]) => {
    p.pedido().mockResolvedValueOnce(p.con([JUAN, MARIA, LUCIA])).mockResolvedValue(p.con(despues));
    const bulk = vi.spyOn(api.enrollments, 'bulk').mockImplementation(async (ids) => ({
      results: [], summary: { applied: ids.length, unchanged: 0, full: 0, cancelled: 0, stale: 0, not_found: 0 } }));
    const vista = await conJuan(p);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Elegir las 3 que se ven con estos filtros' }));
    expect(barra()).toHaveTextContent('3 elegidas');
    return { ...vista, bulk };
  };
  const preguntar = async (boton: string) => {
    fireEvent.click(within(barra()).getByRole('button', { name: boton }));
    return screen.findByRole('dialog');
  };

  test('quien ya no se ve no cuenta en la barra ni en la pregunta, y no se decide', async () => {
    const { avisar, bulk } = await elegirLasTres(DESPUES);
    await act(async () => { avisar(); });
    expect(barra()).toHaveTextContent('1 elegida');
    const pregunta = await preguntar('Rechazar 1');
    expect(pregunta).toHaveTextContent('¿Rechazar 1 postulación?');
    fireEvent.click(within(pregunta).getByRole('button', { name: 'Rechazar' }));
    await waitFor(() => expect(bulk).toHaveBeenCalledWith(['lucia'], 'rejected'));
  });

  test('si cambia con la pregunta abierta, se decide lo que sigue a la vista y el resumen lo dice', async () => {
    const { avisar, bulk } = await elegirLasTres(DESPUES);
    const pregunta = await preguntar('Rechazar 3');
    await act(async () => { avisar(); });
    fireEvent.click(within(pregunta).getByRole('button', { name: 'Rechazar' }));
    expect(await screen.findByText('1 rechazada · 2 cambiaron mientras tanto')).toBeInTheDocument();
    expect(bulk.mock.calls).toEqual([[['lucia'], 'rejected']]);
  });

  test('si no queda ninguna a la vista, la barra se va', async () => {
    const { avisar } = await elegirLasTres([]);
    await act(async () => { avisar(); });
    expect(screen.queryByRole('region', { name: 'Elegidas' })).not.toBeInTheDocument();
  });
});
