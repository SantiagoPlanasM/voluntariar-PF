// src/app/components/CreateVoluntariadoRoles.test.tsx — paso 3, Personas: lugares por rol y "Recibir postulaciones aunque
// esté completo" (§360). Decidido por el usuario el 01/12: con roles, el total es la suma de los lugares de cada rol (no se
// escribe aparte); el interruptor es por voluntariado y arranca apagado.
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';

vi.mock('../../lib/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u-ngo', name: 'ONG', email: 'o@x.com', role: 'ngo' } }) }));
vi.mock('../../lib/api', async () => {
  const actual = await vi.importActual<typeof import('../../lib/api')>('../../lib/api');
  return { ...actual, api: { ...actual.api, projects: { ...actual.api.projects, get: vi.fn(), update: vi.fn(), create: vi.fn() } } };
});
import { api } from '../../lib/api';
import { CreateVoluntariado } from './CreateVoluntariado';

const get = vi.mocked(api.projects.get);
const update = vi.mocked(api.projects.update);
const create = vi.mocked(api.projects.create);
window.scrollTo = vi.fn() as never;

const fill = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const ACCEPTS = 'Recibir postulaciones aunque esté completo';

/** Alta: pasos 1 y 2 (remoto, para no pedir el mapa), y queda en el paso 3. */
const toStep3 = () => {
  render(<MemoryRouter><CreateVoluntariado /></MemoryRouter>);
  fill('Título del voluntariado', 'Huerta comunitaria');
  fill('Descripción corta', 'Armamos una huerta con el barrio');
  click(/Remoto/);
  click(/^Continuar/);
  fill('Duración del evento', '1 jornada');
  click(/^Continuar/);
};
const addRole = (name: string) => { fill('Rol personalizado', name); click('Agregar rol'); };
const publish = async () => {
  click(/^Continuar/); click(/^Continuar/);
  click(/Publicar voluntariado/);
  await waitFor(() => expect(create).toHaveBeenCalled());
  return create.mock.calls[0][0];
};

beforeEach(() => {
  localStorage.clear();
  get.mockReset();
  update.mockReset().mockResolvedValue({ project: {} as never });
  create.mockReset().mockResolvedValue({ project: { id: 'p-nuevo' } as never });
});

describe('Crear voluntariado: lugares por rol (§360)', () => {
  test('sin roles: se escribe el total y el interruptor arranca apagado', async () => {
    toStep3();
    expect(screen.getByLabelText(ACCEPTS)).not.toBeChecked();
    expect(screen.queryByRole('region', { name: 'Lugares por rol' })).toBeNull();
    fill('Voluntarios necesarios', '7');
    const body = await publish();
    expect(body).toMatchObject({ volunteers_needed: 7, roles_needed: [], accepts_when_full: false });
  });

  test('con roles: cada rol arranca con 1 lugar, el total es la suma y no se escribe aparte', async () => {
    toStep3();
    addRole('Guía');
    addRole('Cocina');
    expect(screen.queryByLabelText('Voluntarios necesarios')).toBeNull();
    fill('Lugares para Guía', '3');
    expect(screen.getByLabelText('Lugares para Cocina')).toHaveValue(1);
    expect(screen.getByText('Total: 4')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText(ACCEPTS));
    const body = await publish();
    expect(body).toMatchObject({
      volunteers_needed: 4, accepts_when_full: true,
      roles_needed: [{ name: 'Guía', slots: 3 }, { name: 'Cocina', slots: 1 }],
    });
  });

  test('un rol sin lugares válidos no deja seguir', () => {
    toStep3();
    addRole('Guía');
    fill('Lugares para Guía', '0');
    click(/^Continuar/);
    expect(screen.getByText(/Cada rol necesita de 1 a 100000 lugares/)).toBeInTheDocument();
    expect(screen.getByLabelText('Lugares para Guía')).toBeInTheDocument();
  });

  test('quitar el último rol vuelve a pedir el total', () => {
    toStep3();
    addRole('Guía');
    click('Quitar rol Guía');
    expect(screen.getByLabelText('Voluntarios necesarios')).toBeInTheDocument();
  });
});

describe('Editar voluntariado: lugares por rol (§360)', () => {
  const PROJECT = {
    id: 'p1', ngo_id: 'n1', title: 'Jornada de limpieza', description: 'Limpiamos la costa de la laguna',
    category: 'Medio Ambiente', location: 'Remoto', modality: 'remoto', type: 'fugaz', duration: '1 jornada',
    volunteers_needed: 5, current_volunteers: 1, funding_goal: 0, current_funding: 0, cost_per_person: 0,
    roles_needed: ['Guía', 'Cocina'], roles: [{ id: 'r1', name: 'Guía', slots: 3, filled: 1 }, { id: 'r2', name: 'Cocina', slots: 2, filled: 0 }],
    accepts_when_full: false, requirements: [], latitude: null, longitude: null, status: 'active', followers: 0,
    comments: [], ratings: [], kpis: [], avg_rating: 0, can_manage: true, money_uses: [],
  };
  const mount = async () => {
    get.mockResolvedValue({ project: PROJECT as never });
    render(
      <MemoryRouter initialEntries={['/ngo/dashboard/project/p1/editar']}><Routes>
        <Route path="/ngo/dashboard/project/:projectId/editar" element={<CreateVoluntariado />} />
        <Route path="/ngo/dashboard/project/:projectId" element={<p>Detalle del voluntariado</p>} />
      </Routes></MemoryRouter>,
    );
    await screen.findByRole('heading', { name: 'Editar voluntariado' });
    click(/^Continuar/); click(/^Continuar/);
  };
  const guardar = async () => {
    click(/Guardar cambios/);
    await waitFor(() => expect(screen.getByText('Detalle del voluntariado')).toBeInTheDocument());
  };

  test('precarga los lugares de cada rol y, sin cambios, no manda nada', async () => {
    await mount();
    expect(screen.getByLabelText('Lugares para Guía')).toHaveValue(3);
    expect(screen.getByLabelText('Lugares para Cocina')).toHaveValue(2);
    expect(screen.getByText('Total: 5')).toBeInTheDocument();
    await guardar();
    expect(update).not.toHaveBeenCalled();
  });

  test('cambiar los lugares manda los roles y el total nuevo', async () => {
    await mount();
    fill('Lugares para Cocina', '4');
    await guardar();
    expect(update).toHaveBeenCalledWith('p1', {
      volunteers_needed: 7, roles_needed: [{ name: 'Guía', slots: 3 }, { name: 'Cocina', slots: 4 }],
    });
  });

  test('prender el interruptor manda solo eso', async () => {
    await mount();
    fireEvent.click(screen.getByLabelText(ACCEPTS));
    await guardar();
    expect(update).toHaveBeenCalledWith('p1', { accepts_when_full: true });
  });
});
