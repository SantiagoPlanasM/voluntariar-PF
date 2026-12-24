// src/app/components/ExploreMapLayout.test.tsx — T10 (§343).
//
// Visto en Chrome a 375 px (§341): en la vista de mapa, el botón flotante "Lista" tapaba la tarjeta del voluntariado
// elegido, porque el mapa medía 68vh y seguía por debajo del botón. Ahora la pantalla mide lo que se ve, el mapa llena
// lo que deja la cabecera y abajo queda el lugar del botón. jsdom no calcula el layout: acá se cuidan las clases; el
// resultado se midió en el navegador (375×640, 375×812, 390×844, 768×1024 y 1440, con y sin filtros).
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

vi.mock('../../lib/AuthContext', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('./ProjectMap', () => ({
  ProjectMap: ({ className }: { className?: string }) => <div data-testid="mapa" data-class={className} />,
}));
vi.mock('../../lib/api', async () => {
  const actual = await vi.importActual<typeof import('../../lib/api')>('../../lib/api');
  return { ...actual, api: { ...actual.api, projects: { ...actual.api.projects, list: vi.fn(), recommended: vi.fn() } } };
});

import { api } from '../../lib/api';
import { ExploreScreen } from './ExploreScreen';

const project = {
  id: 'p1', ngo_id: 'ngo-1', title: 'Huerta comunitaria', description: '', category: 'Educación', location: 'Córdoba',
  type: 'fugaz', status: 'active', volunteers_needed: 5, current_volunteers: 0, funding_goal: 0, current_funding: 0,
  cost_per_person: 0, followers: 0, ngo_name: 'Sustentando',
};
const classes = (el: Element) => el.className.split(/\s+/);

beforeEach(() => {
  vi.mocked(api.projects.list).mockReset().mockResolvedValue({ projects: [project] } as never);
  vi.mocked(api.projects.recommended).mockReset().mockResolvedValue({ recommendations: [], based_on_history: false } as never);
});

describe('Explorar: el alto de la vista de mapa', () => {
  const mount = async () => {
    const utils = render(<MemoryRouter><ExploreScreen /></MemoryRouter>);
    await screen.findByText('Huerta comunitaria');
    const root = utils.container.firstElementChild as HTMLElement;
    return { root, column: root.firstElementChild as HTMLElement };
  };

  test('en la lista, la pantalla crece con el contenido y deja lugar abajo para el botón', async () => {
    const { root, column } = await mount();
    expect(classes(root)).toEqual(expect.arrayContaining(['min-h-screen', 'pb-24']));
    expect(classes(root)).not.toContain('flex-col');
    expect(classes(column)).not.toContain('flex-1');
  });

  test('en el mapa, la pantalla mide lo que se ve y el relleno de abajo es el lugar de "Lista"', async () => {
    const { root, column } = await mount();
    fireEvent.click(screen.getByRole('button', { name: 'Mapa' }));
    expect(classes(root)).toEqual(expect.arrayContaining([
      'flex', 'flex-col', 'min-h-[calc(100dvh-56px-env(safe-area-inset-bottom,0px))]', 'md:min-h-dvh', 'pb-[76px]', 'md:pb-[92px]',
    ]));
    expect(classes(root)).not.toContain('min-h-screen');
    expect(classes(root)).not.toContain('pb-24');
    expect(classes(column)).toEqual(expect.arrayContaining(['flex-1', 'flex', 'flex-col', 'w-full']));
  });

  test('el mapa llena lo que deja la cabecera, con un mínimo, y sin `!important`', async () => {
    await mount();
    fireEvent.click(screen.getByRole('button', { name: 'Mapa' }));
    expect((await screen.findByTestId('mapa')).dataset.class).toBe('flex-1 min-h-[280px]');
  });

  test('al volver a la lista se va el alto fijo', async () => {
    const { root, column } = await mount();
    fireEvent.click(screen.getByRole('button', { name: 'Mapa' }));
    fireEvent.click(screen.getByRole('button', { name: 'Lista' }));
    expect(classes(root)).toContain('min-h-screen');
    expect(classes(root)).not.toContain('flex-col');
    expect(classes(column)).not.toContain('flex-1');
  });

  test('el botón flotante queda a 16 px de la barra de abajo en el celular y a 32 px del borde en escritorio', async () => {
    await mount();
    // El relleno de la vista de mapa sale de acá: 16 + 44 + 16 = 76 px y 32 + 44 + 16 = 92 px.
    expect(classes(screen.getByRole('button', { name: 'Mapa' }))).toEqual(expect.arrayContaining([
      'fixed', 'h-11', 'bottom-[calc(72px+env(safe-area-inset-bottom,0px))]', 'md:bottom-8',
    ]));
  });
});
