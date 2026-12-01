// src/app/components/CreateVoluntariadoMoney.test.tsx — paso 4, "Dinero": a qué se destina el dinero (§359).
// DESIGN.md → Crear un voluntariado: "4. Dinero: meta de financiamiento y a qué se destina (opcional)". La ONG agrega
// destinos (concepto + monto) y los quita; viajan con el alta y, al editar, se mandan solo si cambiaron.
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
const agregar = (concept: string, amount: string) => { fill('Concepto', concept); fill('Monto', amount); click('Agregar destino'); };

/** Alta: completa los pasos 1 a 3 (remoto, para no pedir el mapa) y deja el formulario en el paso 4. */
const toStep4 = () => {
  render(<MemoryRouter><CreateVoluntariado /></MemoryRouter>);
  fill('Título del voluntariado', 'Huerta comunitaria');
  fill('Descripción corta', 'Armamos una huerta con el barrio');
  click(/Remoto/);
  click(/^Continuar/);
  fill('Duración del evento', '1 jornada');
  click(/^Continuar/);
  fill('Voluntarios necesarios', '10');
  click(/^Continuar/);
};

beforeEach(() => {
  localStorage.clear();
  get.mockReset();
  update.mockReset().mockResolvedValue({ project: {} as never });
  create.mockReset().mockResolvedValue({ project: { id: 'p-nuevo' } as never });
});

describe('Crear voluntariado: a qué se destina el dinero', () => {
  test('el paso 4 lo ofrece como opcional, con concepto y monto', () => {
    toStep4();
    expect(screen.getByRole('heading', { name: 'Dinero' })).toBeInTheDocument();
    const block = screen.getByRole('region', { name: 'A qué se destina el dinero' });
    expect(block).toHaveTextContent(/A qué se destina el dinero\s*\(opcional\)/);
    expect(screen.getByLabelText('Concepto')).toHaveAttribute('maxLength', '80');
    expect(screen.getByLabelText('Monto')).toHaveAttribute('type', 'number');
  });

  test('agregar dos destinos los lista con su monto y el total; quitar uno lo saca', () => {
    toStep4();
    agregar('  Plantines  ', '12000');
    agregar('Herramientas', '8500');
    expect(screen.getByText('Plantines')).toBeInTheDocument();
    expect(screen.getByText('$ 12.000')).toBeInTheDocument();
    expect(screen.getByText('$ 8.500')).toBeInTheDocument();
    expect(screen.getByText('Total: $ 20.500')).toBeInTheDocument();
    // Los campos se vacían para el próximo.
    expect(screen.getByLabelText('Concepto')).toHaveValue('');
    expect(screen.getByLabelText('Monto')).toHaveValue(null);
    click('Quitar destino Plantines');
    expect(screen.queryByText('Plantines')).toBeNull();
    expect(screen.getByText('Total: $ 8.500')).toBeInTheDocument();
  });

  test('un destino inválido muestra el error y no se agrega; al escribir, el error se va', () => {
    toStep4();
    agregar('Plantines', '0');
    expect(screen.getByText('Poné un monto mayor a 0')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Quitar destino/ })).toBeNull();
    fill('Monto', '100');
    expect(screen.queryByText('Poné un monto mayor a 0')).toBeNull();
    agregar('A', '100');
    expect(screen.getByText('El concepto tiene que tener al menos 2 caracteres')).toBeInTheDocument();
  });

  test('Enter en el monto también agrega', () => {
    toStep4();
    fill('Concepto', 'Transporte');
    fill('Monto', '3500');
    fireEvent.keyDown(screen.getByLabelText('Monto'), { key: 'Enter' });
    expect(screen.getByRole('button', { name: 'Quitar destino Transporte' })).toBeInTheDocument();
  });

  test('con 10 destinos no se ofrecen más campos', () => {
    toStep4();
    for (let i = 1; i <= 10; i++) agregar(`Destino ${i}`, String(i * 100));
    expect(screen.getAllByRole('button', { name: /Quitar destino/ })).toHaveLength(10);
    expect(screen.queryByLabelText('Concepto')).toBeNull();
    expect(screen.getByText('Llegaste al máximo de 10 destinos.')).toBeInTheDocument();
  });

  test('con un solo destino, el resumen dice "1 destino"', () => {
    toStep4();
    agregar('Plantines', '12000');
    click(/^Continuar/);
    expect(screen.getByText('1 destino · $ 12.000')).toBeInTheDocument();
  });

  test('"Empezar de nuevo" también borra los destinos del borrador', () => {
    localStorage.setItem('v_draft_project_u-ngo', JSON.stringify({
      form: {}, moneyUses: [{ concept: 'Plantines', amount: 12000 }], step: 4,
    }));
    render(<MemoryRouter><CreateVoluntariado /></MemoryRouter>);
    expect(screen.getByRole('button', { name: 'Quitar destino Plantines' })).toBeInTheDocument();
    click('Empezar de nuevo');
    expect(localStorage.getItem('v_draft_project_u-ngo')).toBeNull();
  });

  test('se publican con el voluntariado (el concepto, recortado) y el resumen de "Revisar" los cuenta', async () => {
    toStep4();
    agregar('  Plantines  ', '12000');
    agregar('Herramientas', '8500');
    click(/^Continuar/);
    expect(screen.getByText('2 destinos · $ 20.500')).toBeInTheDocument();
    click(/Publicar voluntariado/);
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create.mock.calls[0][0].money_uses).toEqual([{ concept: 'Plantines', amount: 12000 }, { concept: 'Herramientas', amount: 8500 }]);
  });

  test('sin destinos el resumen dice "Sin detallar" y se manda la lista vacía', async () => {
    toStep4();
    click(/^Continuar/);
    expect(screen.getByText('Sin detallar')).toBeInTheDocument();
    click(/Publicar voluntariado/);
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create.mock.calls[0][0].money_uses).toEqual([]);
  });

  test('quedan en el borrador del alta', () => {
    toStep4();
    agregar('Plantines', '12000');
    const saved = JSON.parse(localStorage.getItem('v_draft_project_u-ngo') ?? '{}');
    expect(saved.moneyUses).toEqual([{ concept: 'Plantines', amount: 12000 }]);
  });
});

describe('Editar voluntariado: a qué se destina el dinero', () => {
  const PROJECT = {
    id: 'p1', ngo_id: 'n1', title: 'Jornada de limpieza', description: 'Limpiamos la costa de la laguna',
    category: 'Medio Ambiente', location: 'Remoto', modality: 'remoto', type: 'fugaz', duration: '1 jornada',
    volunteers_needed: 10, current_volunteers: 0, funding_goal: 50000, current_funding: 0, cost_per_person: 0,
    roles_needed: [], requirements: [], latitude: null, longitude: null, status: 'active', followers: 0,
    comments: [], ratings: [], kpis: [], avg_rating: 0, can_manage: true,
    money_uses: [{ concept: 'Bolsas', amount: 3000 }, { concept: 'Guantes', amount: 4500 }],
  };
  const mount = () => {
    get.mockResolvedValue({ project: PROJECT as never });
    render(
      <MemoryRouter initialEntries={['/ngo/dashboard/project/p1/editar']}><Routes>
        <Route path="/ngo/dashboard/project/:projectId/editar" element={<CreateVoluntariado />} />
        <Route path="/ngo/dashboard/project/:projectId" element={<p>Detalle del voluntariado</p>} />
      </Routes></MemoryRouter>,
    );
  };
  const guardar = async () => {
    click(/Guardar cambios/);
    await waitFor(() => expect(screen.getByText('Detalle del voluntariado')).toBeInTheDocument());
  };

  test('precarga los destinos y, si no se tocan, no los manda', async () => {
    mount();
    await screen.findByRole('heading', { name: 'Editar voluntariado' });
    click(/^Continuar/); click(/^Continuar/); click(/^Continuar/);
    expect(screen.getByRole('button', { name: 'Quitar destino Bolsas' })).toBeInTheDocument();
    expect(screen.getByText('$ 4.500')).toBeInTheDocument();
    await guardar();
    expect(update).not.toHaveBeenCalled();
  });

  test('quitar uno y agregar otro manda la lista nueva entera', async () => {
    mount();
    await screen.findByRole('heading', { name: 'Editar voluntariado' });
    click(/^Continuar/); click(/^Continuar/); click(/^Continuar/);
    click('Quitar destino Bolsas');
    agregar('Agua', '900');
    await guardar();
    expect(update).toHaveBeenCalledWith('p1', { money_uses: [{ concept: 'Guantes', amount: 4500 }, { concept: 'Agua', amount: 900 }] });
  });
});
