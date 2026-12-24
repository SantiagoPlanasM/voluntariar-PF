// src/app/components/NGOProjectDetailPanel.test.tsx — T7 de la revisión contra DESIGN.md (§339).
//
// El detalle del voluntariado de la ONG con las reglas de los paneles y los componentes comunes: la doble meta
// (`DualGoal`) en vez de dos cajitas propias, `Avatar` en vez de una inicial sobre color, "Impacto" en vez de "KPIs",
// el tipo con mayúscula, y los errores como avisos de la app (`useToast`) en vez de `alert()`.
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';
import { api, EnrollmentWithVolunteer, Project } from '../../lib/api';
import { UiProvider } from '../ui/UiProvider';

vi.mock('./MomentsFeed', () => ({ MomentsFeed: () => null }));
import { NGOProjectDetail } from './NGOProjectDetail';

const project = {
  id: 'proj-1', ngo_id: 'ngo-1', title: 'Reforestación', description: 'd', category: 'Medio Ambiente', location: 'Córdoba',
  type: 'fugaz', status: 'active', volunteers_needed: 10, current_volunteers: 2, funding_goal: 20000, current_funding: 8500, cost_per_person: 0,
} as Project;
const pending = { id: 'e1', user_id: 'u-ana', project_id: 'proj-1', status: 'pending', volunteer_name: 'Ana Gómez', volunteer_email: 'a@x.com' } as unknown as EnrollmentWithVolunteer;
const approved = { id: 'e2', user_id: 'u-beto', project_id: 'proj-1', status: 'approved', volunteer_name: 'Beto Ruiz', volunteer_email: 'b@x.com', hours_logged: 0 } as unknown as EnrollmentWithVolunteer;

const mount = () => render(
  <UiProvider><MemoryRouter initialEntries={['/ngo/dashboard/project/proj-1']}><Routes>
    <Route path="/ngo/dashboard/project/:projectId" element={<NGOProjectDetail />} />
    <Route path="/ngo/kpis/:projectId" element={<p>pantalla de impacto</p>} />
  </Routes></MemoryRouter></UiProvider>);

let alertSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(api.projects, 'get').mockResolvedValue({ project } as never);
  vi.spyOn(api.enrollments, 'byProject').mockResolvedValue({ enrollments: [pending, approved] });
  alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {});
});

describe('Detalle del voluntariado de la ONG: la forma del panel', () => {
  test('el tipo va con mayúscula al lado de la categoría', async () => {
    mount();
    expect(await screen.findByText('Medio Ambiente · Fugaz')).toBeInTheDocument();
  });

  test('un tipo que no se conoce se muestra tal cual, sin romper', async () => {
    vi.spyOn(api.projects, 'get').mockResolvedValue({ project: { ...project, type: 'otro' } } as never);
    mount();
    expect(await screen.findByText('Medio Ambiente · otro')).toBeInTheDocument();
  });

  test('la doble meta: dinero y personas con su barra y su texto', async () => {
    mount();
    expect(await screen.findByText('$ 8.500')).toBeInTheDocument();
    expect(screen.getByText('de $ 20.000')).toBeInTheDocument();
    expect(screen.getByText('de 10 lugares')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Financiamiento' })).toHaveAttribute('aria-valuenow', '43');
    expect(screen.getByRole('progressbar', { name: 'Voluntarios' })).toHaveAttribute('aria-valuenow', '20');
  });

  // Acá también se aprueba: hay que saber para qué se anotó.
  test('si el voluntariado tiene roles, cada persona dice el suyo; si no tiene, nada', async () => {
    const roles = [{ id: 'r1', name: 'Separar reciclables', slots: 2, filled: 0 }];
    vi.spyOn(api.projects, 'get').mockResolvedValueOnce({ project: { ...project, roles } } as never);
    vi.spyOn(api.enrollments, 'byProject').mockResolvedValueOnce({
      enrollments: [{ ...pending, role_id: 'r1', role_name: 'Separar reciclables' }, { ...approved, role_id: null, role_name: null }] });
    const { unmount } = mount();
    await screen.findByText('Ana Gómez');
    expect(document.getElementById('postulacion-e1')).toHaveTextContent('Rol: Separar reciclables');
    expect(document.getElementById('postulacion-e2')).toHaveTextContent('Rol: Donde haga falta');
    unmount();
    mount();
    expect(await screen.findByText('Ana Gómez')).toBeInTheDocument();
    expect(screen.queryByText(/Rol:/)).not.toBeInTheDocument();
  });

  // Visto en Chrome a 375 px (§341): con `flex-1` solo (base 0) el título se achicaba hasta 68 px y se partía a mitad
  // de palabra, porque los dos botones nunca bajaban de renglón. Con una base, el `flex-wrap` de la cabecera los baja.
  // jsdom no calcula el layout: acá se cuida la clase; el resultado se miró en el navegador.
  test('el título reserva un ancho mínimo, así en celular los botones bajan de renglón en vez de aplastarlo', async () => {
    mount();
    const title = await screen.findByRole('heading', { level: 1, name: 'Reforestación' });
    const block = title.parentElement as HTMLElement;
    expect(block.className.split(/\s+/)).toEqual(expect.arrayContaining(['flex-1', 'basis-[200px]', 'min-w-0']));
    expect((block.parentElement as HTMLElement).className.split(/\s+/)).toContain('flex-wrap');
  });

  test('"Impacto" (antes "KPIs") lleva a los indicadores del voluntariado', async () => {
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Impacto' }));
    expect(await screen.findByText('pantalla de impacto')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /KPIs/ })).toBeNull();
  });

  test('cada inscripto va con su avatar: iniciales redondas si no tiene foto', async () => {
    const { container } = mount();
    await screen.findByText('Ana Gómez');
    const initials = [...container.querySelectorAll<HTMLElement>('[data-initial]')];
    expect(initials.map(el => el.textContent)).toEqual(['AG', 'BR']);
    expect(initials.every(el => el.style.borderRadius === '9999px')).toBe(true);
  });

  test('el botón de mensaje tiene nombre accesible, no solo `title`', async () => {
    mount();
    expect(await screen.findByRole('button', { name: 'Mensaje a Ana Gómez' })).toBeInTheDocument();
  });

  test('el filtro elegido se marca con aria-pressed', async () => {
    mount();
    const todos = await screen.findByRole('button', { name: 'Todos (2)' });
    expect(todos).toHaveAttribute('aria-pressed', 'true');
    const pendientes = screen.getByRole('button', { name: 'Pendientes (1)' });
    expect(pendientes).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(pendientes);
    expect(pendientes).toHaveAttribute('aria-pressed', 'true');
    expect(todos).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByText('Beto Ruiz')).toBeNull();
  });
});

describe('Detalle del voluntariado de la ONG: los errores son avisos de la app, no alert()', () => {
  test('si aprobar falla, avisa con el mensaje del servidor', async () => {
    vi.spyOn(api.enrollments, 'updateStatus').mockRejectedValue(new Error('No quedan cupos'));
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /Aprobar/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No quedan cupos');
    expect(alertSpy).not.toHaveBeenCalled();
    // El botón vuelve a estar activo para reintentar.
    await waitFor(() => expect(screen.getByRole('button', { name: /Aprobar/ })).toBeEnabled());
  });

  test('sin conexión al rechazar: el aviso no muestra el error en inglés del navegador', async () => {
    vi.spyOn(api.enrollments, 'updateStatus').mockRejectedValue(new TypeError('Failed to fetch'));
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /Rechazar/ }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Rechazar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No pudimos guardar tu decisión. Revisá tu conexión y probá de nuevo.');
  });

  test('mientras se guarda la decisión, ni "Aprobar" ni "Rechazar" de esa fila mandan otra', async () => {
    const update = vi.spyOn(api.enrollments, 'updateStatus').mockReturnValue(new Promise(() => {}));
    mount();
    const aprobar = await screen.findByRole('button', { name: /Aprobar/ });
    fireEvent.click(aprobar);
    await waitFor(() => expect(aprobar).toHaveAttribute('aria-disabled', 'true'));
    expect(aprobar).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(aprobar);
    expect(update).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: /Rechazar/ })).toBeDisabled();
  });

  test('"Guardar" las horas está deshabilitado hasta que se escribe algo', async () => {
    mount();
    const horas = await screen.findByRole('spinbutton', { name: 'Horas de Beto Ruiz' });
    expect(screen.getByRole('button', { name: 'Guardar' })).toBeDisabled();
    fireEvent.change(horas, { target: { value: '2' } });
    expect(screen.getByRole('button', { name: 'Guardar' })).toBeEnabled();
  });

  test('al guardar las horas lo dice, el campo queda con lo guardado y "Guardar" se apaga hasta que el número cambie', async () => {
    vi.spyOn(api.enrollments, 'logHours').mockResolvedValue({} as never);
    mount();
    const horas = await screen.findByRole('spinbutton', { name: 'Horas de Beto Ruiz' }) as HTMLInputElement;
    const guardar = screen.getByRole('button', { name: 'Guardar' });
    const write = (value: string) => fireEvent.change(horas, { target: { value } });
    write('4.0');
    fireEvent.click(guardar);
    expect(await screen.findByText('Guardaste 4 horas de Beto Ruiz')).toBeInTheDocument();
    expect(horas.value).toBe('4');
    expect(guardar).toBeDisabled();
    write('7.5');
    expect(guardar).toBeEnabled();
    write('4');
    expect(guardar).toBeDisabled();
    write('7.5');
    fireEvent.click(guardar);
    expect(await screen.findByText('Guardaste 7,5 horas de Beto Ruiz')).toBeInTheDocument();
    write('1');
    fireEvent.click(guardar);
    expect(await screen.findByText('Guardaste 1 hora de Beto Ruiz')).toBeInTheDocument();
  });

  test('las horas de antes: se ven, vaciar el campo pide un número y no manda nada', async () => {
    vi.spyOn(api.enrollments, 'byProject').mockResolvedValue({ enrollments: [{ ...approved, hours_logged: 2.5 }] });
    const log = vi.spyOn(api.enrollments, 'logHours').mockResolvedValue({} as never);
    mount();
    const horas = await screen.findByRole('spinbutton', { name: 'Horas de Beto Ruiz' });
    expect(horas).toHaveValue(2.5);
    expect(screen.getByRole('button', { name: 'Guardar' })).toBeDisabled();
    fireEvent.change(horas, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Ingresá un número de horas válido');
    expect(log).not.toHaveBeenCalled();
  });

  test('un número que se escribe mientras se guarda el anterior no se pierde', async () => {
    let done = () => {};
    vi.spyOn(api.enrollments, 'logHours').mockReturnValue(new Promise(resolve => { done = () => resolve({} as never); }));
    mount();
    const horas = await screen.findByRole('spinbutton', { name: 'Horas de Beto Ruiz' });
    fireEvent.change(horas, { target: { value: '4' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    fireEvent.change(horas, { target: { value: '6' } });
    done();
    expect(await screen.findByText('Guardaste 4 horas de Beto Ruiz')).toBeInTheDocument();
    expect(horas).toHaveValue(6);
    expect(screen.getByRole('button', { name: 'Guardar' })).toBeEnabled();
  });

  test('horas negativas: avisa y no manda nada', async () => {
    const log = vi.spyOn(api.enrollments, 'logHours').mockResolvedValue({} as never);
    mount();
    fireEvent.change(await screen.findByRole('spinbutton', { name: 'Horas de Beto Ruiz' }), { target: { value: '-2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Ingresá un número de horas válido');
    expect(log).not.toHaveBeenCalled();
    expect(alertSpy).not.toHaveBeenCalled();
  });

  test('si guardar las horas falla, avisa; si anda, manda el número', async () => {
    const log = vi.spyOn(api.enrollments, 'logHours').mockRejectedValueOnce(new Error('No autorizado')).mockResolvedValue({} as never);
    mount();
    fireEvent.change(await screen.findByRole('spinbutton', { name: 'Horas de Beto Ruiz' }), { target: { value: '3.5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No autorizado');
    expect(alertSpy).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Guardar' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    await waitFor(() => expect(log).toHaveBeenCalledTimes(2));
    expect(log).toHaveBeenLastCalledWith('e2', 3.5);
  });
});
