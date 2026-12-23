// src/app/components/NGOProjectDetailManage.test.tsx — administrar el voluntariado desde el panel de la ONG (§255).
//
// Antes el detalle del panel solo mostraba las inscripciones: no había forma de editar el voluntariado.
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';
import { api, EnrollmentWithVolunteer, Project } from '../../lib/api';
import { UiProvider } from '../ui/UiProvider';

vi.mock('./MomentsFeed', () => ({ MomentsFeed: () => null }));
import { NGOProjectDetail } from './NGOProjectDetail';

const project = {
  id: 'proj-1', ngo_id: 'ngo-1', title: 'Reforestación', description: 'd', category: 'Medio Ambiente', location: 'Córdoba',
  type: 'fugaz', status: 'active', volunteers_needed: 10, current_volunteers: 1, funding_goal: 0, current_funding: 0, cost_per_person: 0,
} as Project;

const mount = () => render(
  <MemoryRouter initialEntries={['/ngo/dashboard/project/proj-1']}><Routes>
    <Route path="/ngo/dashboard/project/:projectId" element={<NGOProjectDetail />} />
    <Route path="/ngo/dashboard/project/:projectId/editar" element={<p>Formulario de edición</p>} />
  </Routes></MemoryRouter>);

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(api.projects, 'get').mockResolvedValue({ project } as never);
  vi.spyOn(api.enrollments, 'byProject').mockResolvedValue({ enrollments: [] });
});

describe('Panel de la ONG: editar el voluntariado', () => {
  test('"Editar" abre el formulario de edición de ese voluntariado', async () => {
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Editar' }));
    expect(screen.getByText('Formulario de edición')).toBeInTheDocument();
  });
});

// §256: finalizar o cancelar desde el panel (el PUT ya aceptaba `status`, pero ninguna pantalla lo usaba). Con
// confirmación propia (useConfirm), porque los dos sacan el voluntariado de circulación; se puede volver a activar.
describe('Panel de la ONG: finalizar o cancelar el voluntariado', () => {
  const mountWithUi = (status = 'active', dates: Partial<Project> = {}) => {
    vi.spyOn(api.projects, 'get').mockResolvedValue({ project: { ...project, ...dates, status } } as never);
    return render(
      <UiProvider><MemoryRouter initialEntries={['/ngo/dashboard/project/proj-1']}><Routes>
        <Route path="/ngo/dashboard/project/:projectId" element={<NGOProjectDetail />} />
      </Routes></MemoryRouter></UiProvider>);
  };
  const estado = () => screen.getByRole('region', { name: 'Estado del voluntariado' });

  test('activo: lo dice y ofrece finalizar y cancelar (no "Volver a activar")', async () => {
    mountWithUi();
    await screen.findByRole('region', { name: 'Estado del voluntariado' });
    expect(within(estado()).getByText('Activo')).toBeInTheDocument();
    expect(within(estado()).getByRole('button', { name: 'Finalizar' })).toBeInTheDocument();
    expect(within(estado()).getByRole('button', { name: 'Cancelar voluntariado' })).toBeInTheDocument();
    expect(within(estado()).queryByRole('button', { name: 'Volver a activar' })).not.toBeInTheDocument();
  });

  test('finalizar pide confirmación; al confirmar manda completed y muestra "Finalizado"', async () => {
    const update = vi.spyOn(api.projects, 'update').mockResolvedValue({ project: { ...project, status: 'completed' } } as never);
    mountWithUi();
    fireEvent.click(await screen.findByRole('button', { name: 'Finalizar' }));
    const dialog = screen.getByRole('dialog', { name: '¿Finalizar este voluntariado?' });
    expect(dialog).toHaveTextContent('Si lo finalizás, a las personas que aprobaste les avisamos que terminó y que ya tienen su certificado.');
    expect(dialog).toHaveTextContent('Deja de recibir inscripciones y donaciones');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Finalizar voluntariado' }));
    await waitFor(() => expect(within(estado()).getByText('Finalizado')).toBeInTheDocument());
    expect(update).toHaveBeenCalledWith('proj-1', { status: 'completed' });
    expect(within(estado()).getByRole('button', { name: 'Volver a activar' })).toBeInTheDocument();
    expect(within(estado()).queryByRole('button', { name: 'Finalizar' })).not.toBeInTheDocument();
  });

  // Se puede finalizar antes de tiempo, pero sabiendo que no pasó: las personas van a ver un certificado.
  test.each([
    ['falta', { start_date: '2027-01-16' }, 'Es el 16 de enero de 2027: todavía no pasó. Si lo finalizás, a las personas que aprobaste les avisamos'],
    ['dura varios días y no terminó', { start_date: '2027-01-10', end_date: '2027-01-20' }, 'Termina el 20 de enero de 2027: todavía no pasó. Si lo finalizás,'],
    ['es hoy', { start_date: '2027-01-15' }, '¿Finalizar este voluntariado?Si lo finalizás,'],
    ['ya pasó', { start_date: '2027-01-02', end_date: '2027-01-14' }, '¿Finalizar este voluntariado?Si lo finalizás,'],
  ])('finalizar uno que %s: la pregunta lo dice', async (_, dates, text) => {
    vi.useFakeTimers({ now: new Date('2027-01-15T23:30:00-03:00'), toFake: ['Date'] });
    try {
      mountWithUi('active', dates);
      fireEvent.click(await screen.findByRole('button', { name: 'Finalizar' }));
      expect(screen.getByRole('dialog', { name: '¿Finalizar este voluntariado?' })).toHaveTextContent(text);
    } finally { vi.useRealTimers(); }
  });

  test('cancelar avisa que sale de Explorar y manda cancelled', async () => {
    const update = vi.spyOn(api.projects, 'update').mockResolvedValue({ project: { ...project, status: 'cancelled' } } as never);
    mountWithUi();
    fireEvent.click(await screen.findByRole('button', { name: 'Cancelar voluntariado' }));
    const dialog = screen.getByRole('dialog', { name: '¿Cancelar este voluntariado?' });
    expect(dialog).toHaveTextContent('Les avisamos a las personas que aprobaste y a las que esperan tu respuesta.');
    expect(dialog).toHaveTextContent('Deja de aparecer en Explorar');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar voluntariado' }));
    await waitFor(() => expect(within(estado()).getByText('Cancelado')).toBeInTheDocument());
    expect(update).toHaveBeenCalledWith('proj-1', { status: 'cancelled' });
  });

  // El backend cancela las entrevistas programadas y no deja aceptar a nadie: la pantalla queda igual sin recargar.
  test('al cancelar: no se ofrece aprobar ni entrevistar, dice por qué, y la entrevista programada ya no está', async () => {
    const pending = { id: 'e1', user_id: 'u1', project_id: 'proj-1', status: 'pending', volunteer_name: 'Ana', volunteer_email: 'a@x.com',
      interview: { id: 'i1', enrollment_id: 'e1', date: '2030-03-10', time: '18:00', link: null, place: 'Sede', note: null, status: 'scheduled' } };
    const approved = { id: 'e2', user_id: 'u2', project_id: 'proj-1', status: 'approved', volunteer_name: 'Beto', volunteer_email: 'b@x.com', interview: null };
    vi.spyOn(api.enrollments, 'byProject').mockResolvedValue({ enrollments: [pending, approved] as unknown as EnrollmentWithVolunteer[] });
    vi.spyOn(api.projects, 'update').mockResolvedValue({ project: { ...project, status: 'cancelled' } } as never);
    mountWithUi();
    const why = 'Este voluntariado está cancelado. Para aceptar gente o programar entrevistas, hay que volver a activarlo.';
    expect(await screen.findByRole('button', { name: 'Aprobar' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reprogramar' })).toBeInTheDocument();
    expect(screen.queryByText(why)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar voluntariado' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancelar voluntariado' }));
    expect(await screen.findByText(why)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Aprobar' })).not.toBeInTheDocument();
    expect(screen.queryByText(/10 de mar/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Agendar entrevista' })).not.toBeInTheDocument();
    // Lo que sigue andando: rechazar y cargar las horas de quien ya fue.
    expect(screen.getByRole('button', { name: 'Rechazar' })).toBeInTheDocument();
    expect(screen.getByLabelText('Horas de Beto')).toBeInTheDocument();
  });

  test('finalizado: se puede seguir aprobando (sirve para certificar horas)', async () => {
    vi.spyOn(api.enrollments, 'byProject').mockResolvedValue({ enrollments: [
      { id: 'e1', user_id: 'u1', project_id: 'proj-1', status: 'pending', volunteer_name: 'Ana', volunteer_email: 'a@x.com', interview: null },
    ] as unknown as EnrollmentWithVolunteer[] });
    mountWithUi('completed');
    expect(await screen.findByRole('button', { name: 'Aprobar' })).toBeInTheDocument();
    expect(screen.queryByText(/está cancelado/)).not.toBeInTheDocument();
  });

  test('"Volver" en la confirmación no cambia nada', async () => {
    const update = vi.spyOn(api.projects, 'update');
    mountWithUi();
    fireEvent.click(await screen.findByRole('button', { name: 'Cancelar voluntariado' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Volver' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(update).not.toHaveBeenCalled();
    expect(within(estado()).getByText('Activo')).toBeInTheDocument();
  });

  test('cancelado: "Volver a activar" manda active sin pedir confirmación', async () => {
    const update = vi.spyOn(api.projects, 'update').mockResolvedValue({ project: { ...project, status: 'active' } } as never);
    mountWithUi('cancelled');
    await screen.findByRole('region', { name: 'Estado del voluntariado' });
    expect(within(estado()).getByText('Cancelado')).toBeInTheDocument();
    fireEvent.click(within(estado()).getByRole('button', { name: 'Volver a activar' }));
    await waitFor(() => expect(within(estado()).getByText('Activo')).toBeInTheDocument());
    expect(update).toHaveBeenCalledWith('proj-1', { status: 'active' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  test('si el cambio falla, lo dice y el estado no cambia', async () => {
    vi.spyOn(api.projects, 'update').mockRejectedValue(new Error('No pudimos guardar el cambio.'));
    mountWithUi();
    fireEvent.click(await screen.findByRole('button', { name: 'Finalizar' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Finalizar voluntariado' }));
    expect(await within(estado()).findByRole('alert')).toHaveTextContent('No pudimos guardar el cambio.');
    expect(within(estado()).getByText('Activo')).toBeInTheDocument();
  });
});
