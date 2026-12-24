// src/app/components/NGOPatrocinios.test.tsx
import { MemoryRouter } from 'react-router';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { NGOPatrocinios } from './NGOPatrocinios';
import type { Patrocinio } from '../../lib/api';

vi.mock('../../lib/api', async () => {
  const actual = await vi.importActual<typeof import('../../lib/api')>('../../lib/api');
  return {
    ...actual,
    api: { ...actual.api, ngos: { ...actual.api.ngos, patrocinios: { list: vi.fn() } } },
  };
});

import { api } from '../../lib/api';

const pendiente: Patrocinio = {
  empresa_id: 'emp-1', project_id: 'proj-1', estado: 'propuesto', version: 1, my_accepted: false, mensaje: 'Queremos sumarnos',
  aporte: 0, created_at: '', updated_at: '', project_title: 'Reforestación Urbana',
  empresa_name: 'TechCorp', offer_money: 900000, offer_points: 1,
};
const list = (...patrocinios: Patrocinio[]) => vi.mocked(api.ngos.patrocinios.list).mockResolvedValue({ patrocinios });
const mount = () => render(<MemoryRouter><NGOPatrocinios /></MemoryRouter>);

beforeEach(() => { vi.mocked(api.ngos.patrocinios.list).mockReset(); });

describe('<NGOPatrocinios />', () => {
  test('muestra las propuestas pendientes con el mensaje de la empresa', async () => {
    list(pendiente);
    mount();

    await waitFor(() => expect(screen.getByText('TechCorp')).toBeInTheDocument());
    expect(screen.getByText('Queremos sumarnos')).toBeInTheDocument();
    expect(screen.getByText(/Reforestación Urbana/)).toBeInTheDocument();
  });

  test('sin propuestas, muestra el estado vacío', async () => {
    list();
    mount();
    await waitFor(() => expect(screen.getByText(/Todavía no recibiste propuestas/)).toBeInTheDocument());
  });

  test('el historial muestra etiqueta y color de cada estado decidido (REVISION S7)', async () => {
    list({ ...pendiente, estado: 'aceptado', project_id: 'proj-a' }, { ...pendiente, estado: 'rechazado', project_id: 'proj-r' });
    mount();
    const aceptado = await screen.findByText('Aceptado');
    expect(aceptado.className).toContain('bg-people-soft text-people-text');
    expect(screen.getByText('Rechazado').className).toContain('bg-surface-soft text-ink-soft');
  });

  test('cada fila del historial lleva a su acuerdo', async () => {
    list({ ...pendiente, estado: 'aceptado', project_id: 'proj-a' }, { ...pendiente, estado: 'rechazado', project_id: 'proj-r' });
    mount();
    await screen.findByText('Aceptado');
    expect(screen.getAllByRole('listitem').map(li => within(li).getByRole('link').getAttribute('href')))
      .toEqual(['/ngo/patrocinios/emp-1/proj-a', '/ngo/patrocinios/emp-1/proj-r']);
  });
});

// Aceptar cierra el acuerdo y no tiene vuelta: se decide adentro, con los puntos a la vista.
describe('<NGOPatrocinios />: qué ofrece cada propuesta y dónde se decide', () => {
  test.each([
    [900000, 1, 'Ofrece $ 900.000 y 1 punto más'],
    [150000.5, 2, 'Ofrece $ 150.000,50 y 2 puntos más'],
    [900000, 0, 'Ofrece $ 900.000'],
    [0, 1, 'Ofrece 1 punto, sin dinero'],
    [0, 3, 'Ofrece 3 puntos, sin dinero'],
    [0, 0, 'Todavía no cargó qué aporta'],
  ])('con %s de dinero y %s puntos más: "%s"', async (offer_money, offer_points, text) => {
    list({ ...pendiente, offer_money, offer_points });
    mount();
    const line = within(await screen.findByRole('article')).getByText(/^(Ofrece|Todavía no cargó)/);
    expect(line.textContent!.replace(/\s/g, ' ')).toBe(text);
  });

  test('una sola acción, "Ver acuerdo", que lleva al suyo; desde la lista no se acepta ni se rechaza', async () => {
    list(pendiente, { ...pendiente, project_id: 'proj-2', project_title: 'Huerta', my_accepted: true });
    mount();
    const cards = await screen.findAllByRole('article');
    expect(cards.map(c => within(c).getAllByRole('link').map(l => [l.textContent, l.getAttribute('aria-label'), l.getAttribute('href')]))).toEqual([
      [['Ver acuerdo', 'Ver acuerdo: Reforestación Urbana', '/ngo/patrocinios/emp-1/proj-1']],
      [['Ver acuerdo', 'Ver acuerdo: Huerta', '/ngo/patrocinios/emp-1/proj-2']],
    ]);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  test('cada pendiente dice si le toca a la ONG, si falta la empresa o si ya no se puede', async () => {
    list(
      pendiente, { ...pendiente, project_id: 'proj-2', project_title: 'Huerta', my_accepted: true },
      { ...pendiente, project_id: 'proj-3', project_title: 'Censo', project_status: 'cancelled' },
    );
    mount();
    const [first, second, third] = await screen.findAllByRole('article');
    expect(within(first).getByText('Te toca aceptar')).toBeInTheDocument();
    expect(within(second).getByText('Falta que acepte la empresa')).toBeInTheDocument();
    expect(within(second).queryByText('Te toca aceptar')).not.toBeInTheDocument();
    expect(within(third).getByText('El voluntariado está cancelado: ya no se puede aceptar')).toBeInTheDocument();
    expect(within(third).queryByText('Te toca aceptar')).not.toBeInTheDocument();
  });
});

// T7 de la revisión contra DESIGN.md (§339): la pantalla con las reglas de los paneles y los componentes comunes.
describe('<NGOPatrocinios />: la forma del panel', () => {
  test('mientras carga muestra un esqueleto con nombre, no un spinner', async () => {
    vi.mocked(api.ngos.patrocinios.list).mockReturnValue(new Promise(() => {}));
    const { container } = mount();
    expect(screen.getByRole('status', { name: 'Cargando propuestas' })).toBeInTheDocument();
    expect(container.querySelector('.skeleton')).not.toBeNull();
    expect(container.querySelector('.animate-spin')).toBeNull();
  });

  test('la empresa sin logo va con sus iniciales en el avatar cuadrado; con logo, la imagen', async () => {
    list(
      pendiente,
      { ...pendiente, project_id: 'proj-2', empresa_name: 'Banco Sur', empresa_logo: 'https://res.cloudinary.com/x/logo.png' },
      { ...pendiente, project_id: 'proj-3', estado: 'rechazado', empresa_name: 'Molinos Río' },
    );
    const { container } = mount();
    await screen.findByText('TechCorp');
    const initials = [...container.querySelectorAll<HTMLElement>('[data-initial]')];
    // Pendiente sin logo y la del historial sin logo (antes: un cuadrado gris vacío).
    expect(initials.map(el => el.textContent)).toEqual(['TE', 'MR']);
    expect(initials.every(el => el.style.borderRadius === '28%')).toBe(true);
    const img = container.querySelector('img');
    expect(img).toHaveAttribute('src', 'https://res.cloudinary.com/x/logo.png');
    expect(img!.style.borderRadius).toBe('28%');
  });

  test('"Reintentar" después de un error de carga: se va el error y vuelve el esqueleto', async () => {
    vi.mocked(api.ngos.patrocinios.list)
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockReturnValueOnce(new Promise(() => {}));
    mount();
    expect(await screen.findByRole('alert')).toHaveTextContent('No pudimos cargar las propuestas');
    fireEvent.click(screen.getByRole('button', { name: /Reintentar/ }));
    expect(await screen.findByRole('status', { name: 'Cargando propuestas' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
