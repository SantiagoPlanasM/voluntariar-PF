// src/app/components/ProjectMapPanel.test.tsx — T10 de la revisión contra DESIGN.md (§343).
//
// El mapa de Explorar (chico y ampliado) con los tokens y los componentes comunes: sin la paleta vieja, sin colores
// por categoría, "voluntariados" en vez de "proyectos", botones de ícono con nombre accesible, un solo "Cerrar" y los
// filtros de categoría con `aria-pressed`. Los marcadores y el encuadre se prueban en `ProjectMap.test.tsx`.
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import L from 'leaflet';
import { ProjectMap } from './ProjectMap';
import { FILTER_CATEGORIES } from '../volunteering/filterCategories';
import type { Project } from '../../lib/api';

const project = (id: string, category: string, extra: Partial<Project> = {}): Project => ({
  id, title: `Voluntariado ${id}`, category, latitude: -31.4, longitude: -64.18,
  location: 'Parque Sarmiento, Córdoba', ngo_name: `ONG ${id}`, ...extra,
} as unknown as Project);

const P1 = project('p1', 'Educación');
const P2 = project('p2', 'Salud');
const P3 = project('p3', 'Educación');
const REMOTO = project('r1', 'Salud', { modality: 'remoto' } as Partial<Project>);
const REMOTO2 = project('r2', 'Salud', { modality: 'remoto' } as Partial<Project>);

const mount = (projects: Project[]) => render(
  <MemoryRouter initialEntries={['/explore']}><Routes>
    <Route path="/explore" element={<ProjectMap projects={projects} />} />
    <Route path="/project/:id" element={<p>página del voluntariado</p>} />
  </Routes></MemoryRouter>);

const pins = (root: ParentNode) => Array.from(root.querySelectorAll<HTMLElement>('.custom-map-pin'));
const openModal = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Abrir mapa ampliado' }));
  return screen.getByRole('dialog', { name: 'Mapa de voluntariados' });
};

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(L.Map.prototype, 'panTo').mockImplementation(function (this: L.Map) { return this; });
  vi.spyOn(L.Map.prototype, 'flyTo').mockImplementation(function (this: L.Map) { return this; });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('Mapa de Explorar: cuántos hay', () => {
  test('dice cuántos voluntariados hay en el mapa, sin la palabra "proyectos"', () => {
    const { container } = mount([P1, P2]);
    expect(screen.getByText('2 en el mapa')).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/proyecto/i);
  });

  // Visto en Chrome (§341): el mapa decía "10 proyectos" y los filtros "12 voluntariados", sin explicar la diferencia.
  test('si hay remotos, que no tienen lugar, los cuenta aparte', () => {
    mount([P1, P2, REMOTO, REMOTO2]);
    expect(screen.getByText('2 en el mapa · 2 remotos')).toBeInTheDocument();
  });

  test('un solo remoto va en singular', () => {
    mount([P1, REMOTO]);
    expect(screen.getByText('1 en el mapa · 1 remoto')).toBeInTheDocument();
  });

  test('sin voluntariados con lugar: "0 en el mapa"', () => {
    mount([]);
    expect(screen.getByText('0 en el mapa')).toBeInTheDocument();
  });
});

describe('Mapa de Explorar: los controles', () => {
  test('los cuatro botones de ícono tienen nombre accesible y son `type="button"`', () => {
    mount([P1]);
    for (const name of ['Abrir mapa ampliado', 'Centrar en mi ubicación', 'Acercar', 'Alejar']) {
      expect(screen.getByRole('button', { name })).toHaveAttribute('type', 'button');
    }
  });

  test('Acercar y Alejar mueven el zoom del mapa', () => {
    const zoomIn = vi.spyOn(L.Map.prototype, 'zoomIn').mockImplementation(function (this: L.Map) { return this; });
    const zoomOut = vi.spyOn(L.Map.prototype, 'zoomOut').mockImplementation(function (this: L.Map) { return this; });
    mount([P1]);
    fireEvent.click(screen.getByRole('button', { name: 'Acercar' }));
    expect(zoomIn).toHaveBeenCalledTimes(1);
    expect(zoomOut).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Alejar' }));
    expect(zoomOut).toHaveBeenCalledTimes(1);
  });

  // Visto en Chrome (§343): en una columna de cuatro, en un celular bajo la tarjeta del elegido tapaba "Alejar".
  test('en el mapa chico van de a dos por renglón; en el ampliado, en columna', () => {
    mount([P1]);
    const chico = screen.getByRole('button', { name: 'Acercar' }).parentElement as HTMLElement;
    expect(chico.className.split(/\s+/)).toEqual(expect.arrayContaining(['grid', 'grid-cols-2']));
    expect(chico.querySelectorAll('button')).toHaveLength(4);
    const ampliado = within(openModal()).getByRole('button', { name: 'Acercar' }).parentElement as HTMLElement;
    expect(ampliado.className.split(/\s+/)).toEqual(expect.arrayContaining(['flex', 'flex-col']));
    expect(ampliado.className).not.toMatch(/grid/);
    expect(ampliado.querySelectorAll('button')).toHaveLength(3);
  });

  // En Explorar el alto del mapa cambia sin que cambie la ventana (la cabecera crece con los filtros elegidos).
  test('si cambia el tamaño del mapa chico, Leaflet se entera; al desmontar deja de mirar', () => {
    const observed: Element[] = [];
    let notify = () => {};
    const disconnect = vi.fn();
    vi.stubGlobal('ResizeObserver', class {
      constructor(cb: () => void) { notify = cb; }
      observe(el: Element) { observed.push(el); }
      disconnect = disconnect;
    });
    const invalidate = vi.spyOn(L.Map.prototype, 'invalidateSize');
    const { container, unmount } = mount([P1]);
    expect(observed).toEqual([container.querySelector('.leaflet-container')]);
    invalidate.mockClear();
    notify();
    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(disconnect).not.toHaveBeenCalled();
    unmount();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  test('sin ResizeObserver (navegadores viejos) el mapa se dibuja igual', () => {
    vi.stubGlobal('ResizeObserver', undefined);
    const { container } = mount([P1]);
    expect(pins(container)).toHaveLength(1);
  });

  test('el mapa ocupa todo el marco con `absolute inset-0` (el alto puede venir de `flex-1`)', () => {
    const { container } = mount([P1]);
    const leaflet = container.querySelector('.leaflet-container') as HTMLElement;
    expect(leaflet.className.split(/\s+/)).toEqual(expect.arrayContaining(['absolute', 'inset-0']));
    expect((leaflet.parentElement as HTMLElement).className.split(/\s+/)).toEqual(expect.arrayContaining(['relative', 'overflow-hidden']));
  });

  test('el alto lo pone quien lo usa (`className`), sin `!important`; solo, mide 280 px', () => {
    const { container, unmount } = mount([P1]);
    expect((container.firstElementChild as HTMLElement).className).toContain('h-[280px]');
    unmount();
    const alto = render(<MemoryRouter><ProjectMap projects={[P1]} className="h-[400px]" /></MemoryRouter>);
    const root = alto.container.firstElementChild as HTMLElement;
    expect(root.className).toContain('h-[400px]');
    expect(root.className).not.toContain('h-[280px]');
  });
});

describe('Mapa de Explorar: los pines', () => {
  // Leaflet hace de cada pin un botón que se alcanza con el teclado; sin `title` no tenía nombre.
  test('cada pin es un botón con el título de su voluntariado como nombre', () => {
    const { container } = mount([P1, P2]);
    const p = pins(container);
    expect(p.map(el => el.getAttribute('title'))).toEqual(['Voluntariado p1', 'Voluntariado p2']);
    expect(p.every(el => el.getAttribute('role') === 'button' && el.getAttribute('tabindex') === '0')).toBe(true);
  });

  test('el fondo del mapa mientras cargan los mosaicos y la tipografía van en el contenedor, sin `<style>`', () => {
    const { container } = mount([P1]);
    const leaflet = container.querySelector<HTMLElement>('.leaflet-container')!;
    expect(leaflet.style.backgroundColor).toBe('rgb(241, 243, 244)');
    expect(leaflet.style.fontFamily).toBe('inherit');
    expect(container.querySelector('style')).toBeNull();
  });
});

describe('Mapa de Explorar: la tarjeta del voluntariado elegido', () => {
  test('título, ONG y lugar; "Ver voluntariado" lleva a su página', () => {
    const { container } = mount([P1, P2]);
    fireEvent.click(pins(container)[1]);
    expect(screen.getByText('Voluntariado p2')).toBeInTheDocument();
    expect(screen.getByText('ONG p2')).toBeInTheDocument();
    expect(screen.getByText('Parque Sarmiento, Córdoba')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Ver voluntariado' }));
    expect(screen.getByText('página del voluntariado')).toBeInTheDocument();
  });

  test('sin ONG ni lugar no inventa textos ("Organización Solidaria", "Córdoba", "General")', () => {
    const pelado = project('x1', '', { ngo_name: undefined, location: '' } as Partial<Project>);
    const { container } = mount([pelado]);
    fireEvent.click(pins(container)[0]);
    expect(screen.getByText('Voluntariado x1')).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/Organización Solidaria|General|Córdoba/);
    // Ni renglones vacíos ni el ícono del lugar suelto.
    const card = screen.getByRole('button', { name: 'Ver voluntariado' }).parentElement as HTMLElement;
    expect(card.querySelectorAll('p')).toHaveLength(0);
  });

  test('con ONG y lugar, cada uno va en su renglón', () => {
    const { container } = mount([P1]);
    fireEvent.click(pins(container)[0]);
    const card = screen.getByRole('button', { name: 'Ver voluntariado' }).parentElement as HTMLElement;
    expect([...card.querySelectorAll('p')].map(p => p.textContent)).toEqual(['ONG p1', 'Parque Sarmiento, Córdoba']);
  });

  test('la foto es decorativa (el título ya está al lado): `alt` vacío', () => {
    const conFoto = project('f1', 'Salud', { image: 'https://example.com/f.jpg' } as Partial<Project>);
    const { container } = mount([conFoto]);
    fireEvent.click(pins(container)[0]);
    expect(container.querySelector('img[src="https://example.com/f.jpg"]')).toHaveAttribute('alt', '');
  });

  test('"Cerrar detalle" la saca y mide 44 px', () => {
    const { container } = mount([P1]);
    fireEvent.click(pins(container)[0]);
    const cerrar = screen.getByRole('button', { name: 'Cerrar detalle' });
    expect(cerrar.className.split(/\s+/)).toEqual(expect.arrayContaining(['w-11', 'h-11', 'flex-shrink-0']));
    fireEvent.click(cerrar);
    expect(screen.queryByText('Voluntariado p1')).toBeNull();
  });
});

describe('Mapa ampliado', () => {
  test('se llama "Mapa de voluntariados" y tiene un solo "Cerrar"', () => {
    mount([P1, P2]);
    const dialog = openModal();
    expect(within(dialog).getAllByRole('button', { name: 'Cerrar' })).toHaveLength(1);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cerrar' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  test('dice cuántos hay en el mapa y, con un filtro, cuántos de cuántos', () => {
    mount([P1, P2, P3, REMOTO]);
    const dialog = openModal();
    expect(within(dialog).getByText('3 en el mapa')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Salud (1)' }));
    expect(within(dialog).getByText('1 de 3 en el mapa')).toBeInTheDocument();
    expect(dialog.textContent).not.toMatch(/proyecto/i);
  });

  test('las categorías son las de los filtros; las que tienen voluntariados dicen cuántos', () => {
    mount([P1, P2, P3]);
    const dialog = openModal();
    expect(within(dialog).getByRole('button', { name: 'Educación (2)' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Salud (1)' })).toBeInTheDocument();
    for (const name of FILTER_CATEGORIES.filter(c => c !== 'Educación' && c !== 'Salud')) {
      expect(within(dialog).getByRole('button', { name })).toBeInTheDocument();
    }
  });

  test('`aria-pressed`: "Todos" marcado al abrir; elegir categorías lo desmarca y se pueden sumar varias', () => {
    mount([P1, P2, P3]);
    const dialog = openModal();
    const todos = within(dialog).getByRole('button', { name: 'Todos' });
    const salud = within(dialog).getByRole('button', { name: 'Salud (1)' });
    const educacion = within(dialog).getByRole('button', { name: 'Educación (2)' });
    expect(todos).toHaveAttribute('aria-pressed', 'true');
    expect(todos.className).toMatch(/bg-ink text-on-ink/);
    expect(salud).toHaveAttribute('aria-pressed', 'false');
    expect(salud.className).not.toMatch(/bg-ink/);
    fireEvent.click(salud);
    expect(salud).toHaveAttribute('aria-pressed', 'true');
    expect(todos).toHaveAttribute('aria-pressed', 'false');
    expect(todos.className).not.toMatch(/bg-ink/);
    expect(pins(dialog)).toHaveLength(1);
    fireEvent.click(educacion);
    expect(educacion).toHaveAttribute('aria-pressed', 'true');
    expect(pins(dialog)).toHaveLength(3);
    fireEvent.click(salud);
    expect(salud).toHaveAttribute('aria-pressed', 'false');
    expect(pins(dialog)).toHaveLength(2);
  });

  test('"Todos" saca los filtros', () => {
    mount([P1, P2, P3]);
    const dialog = openModal();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Salud (1)' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Todos' }));
    expect(within(dialog).getByRole('button', { name: 'Todos' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(dialog).getByRole('button', { name: 'Salud (1)' })).toHaveAttribute('aria-pressed', 'false');
    expect(pins(dialog)).toHaveLength(3);
    expect(within(dialog).getByText('3 en el mapa')).toBeInTheDocument();
  });

  test('el elegido y el seleccionado no llevan color en `style` (antes, un color por categoría)', () => {
    mount([P1, P2]);
    const dialog = openModal();
    const salud = within(dialog).getByRole('button', { name: 'Salud (1)' });
    fireEvent.click(salud);
    expect(salud.getAttribute('style')).toBeNull();
    expect(salud.className).toMatch(/bg-ink/);
    expect(salud.className).toMatch(/text-on-ink/);
    expect(salud.querySelector('[style]')).toBeNull();
  });

  test('una categoría sin voluntariados: lo dice y "Ver todos" vuelve a mostrarlos', () => {
    mount([P1, P2]);
    const dialog = openModal();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Animales' }));
    expect(pins(dialog)).toHaveLength(0);
    expect(within(dialog).getByText('No hay voluntariados en esas categorías')).toBeInTheDocument();
    expect(within(dialog).getByText('0 de 2 en el mapa')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Ver todos' }));
    expect(pins(dialog)).toHaveLength(2);
    expect(within(dialog).queryByText('No hay voluntariados en esas categorías')).toBeNull();
  });

  test('con voluntariados no muestra el aviso de "no hay"', () => {
    mount([P1]);
    expect(within(openModal()).queryByText('No hay voluntariados en esas categorías')).toBeNull();
  });

  // Antes, un mapa sin ningún voluntariado decía "No hay proyectos para las categorías seleccionadas" sin haber elegido ninguna.
  test('sin voluntariados y sin filtro tampoco habla de categorías', () => {
    mount([]);
    const dialog = openModal();
    expect(within(dialog).getByText('0 en el mapa')).toBeInTheDocument();
    expect(within(dialog).queryByText('No hay voluntariados en esas categorías')).toBeNull();
  });

  test('si el elegido deja de coincidir con el filtro, su tarjeta se va', () => {
    mount([P1, P2]);
    const dialog = openModal();
    fireEvent.click(pins(dialog)[0]);
    expect(within(dialog).getByText('Voluntariado p1')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Salud (1)' }));
    expect(within(dialog).queryByText('Voluntariado p1')).toBeNull();
  });

  test('"Ver voluntariado" cierra el mapa ampliado y lleva a la página', () => {
    mount([P1, P2]);
    const dialog = openModal();
    fireEvent.click(pins(dialog)[1]);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Ver voluntariado' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('página del voluntariado')).toBeInTheDocument();
  });

  // En Explorar, ir a la página desmonta el mapa y el diálogo se va solo. Acá el mapa queda montado: lo tiene que cerrar él.
  test('"Ver voluntariado" cierra el diálogo aunque el mapa siga en pantalla', () => {
    render(<MemoryRouter><ProjectMap projects={[P1]} /></MemoryRouter>);
    const dialog = openModal();
    fireEvent.click(pins(dialog)[0]);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Ver voluntariado' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'Abrir mapa ampliado' })).toBeInTheDocument();
  });

  test('las categorías para filtrar son siete, en este orden', () => {
    expect([...FILTER_CATEGORIES]).toEqual(['Medio Ambiente', 'Alimentación', 'Educación', 'Animales', 'Salud', 'Construcción', 'Tecnología']);
  });

  test('los controles del mapa ampliado tienen nombre accesible; no repite "Abrir mapa ampliado"', () => {
    mount([P1]);
    const dialog = openModal();
    for (const name of ['Centrar en mi ubicación', 'Acercar', 'Alejar']) {
      expect(within(dialog).getByRole('button', { name })).toHaveAttribute('type', 'button');
    }
    expect(within(dialog).queryByRole('button', { name: 'Abrir mapa ampliado' })).toBeNull();
  });
});

// Como `designRules.test.ts`: se lee el código, porque jsdom no dibuja.
describe('Mapa de Explorar: sin la interfaz vieja', () => {
  const src = readFileSync(resolve(__dirname, 'ProjectMap.tsx'), 'utf8');
  const explore = readFileSync(resolve(__dirname, 'ExploreScreen.tsx'), 'utf8');

  test('ninguna clase de la paleta vieja ni blanco fijo', () => {
    expect(src.match(/(?:bg|text|border|ring|shadow|from|to)-(?:gray|slate|zinc|blue|red|emerald|green|white|black)(?:-\d+)?(?:\/\d+)?\b/g) ?? []).toEqual([]);
  });

  test('sin `rounded-3xl`, sin sombras con nombre y sin `backdrop-blur`', () => {
    expect(src.match(/rounded-3xl|shadow-(?:xs|sm|md|lg|xl|2xl)\b|backdrop-blur/g) ?? []).toEqual([]);
  });

  test('un solo color fijo: la tinta de los pines, porque el mapa es claro en los dos temas', () => {
    expect([...new Set(src.match(/#[0-9a-fA-F]{6}\b/g) ?? [])]).toEqual(['#0F1419']);
  });

  test('ya no exporta colores por categoría', () => {
    expect(src).not.toMatch(/CATEGORY_COLORS|getCategoryColor/);
  });

  test('todo `<button` lleva `type="button"`', () => {
    const buttons = src.match(/<button\b/g) ?? [];
    expect(buttons.length).toBeGreaterThan(0);
    expect(src.match(/<button type="button"/g) ?? []).toHaveLength(buttons.length);
  });

  test('Explorar le da el alto al mapa sin `!` (antes `!h-[68vh] !rounded-2xl`)', () => {
    const tag = explore.match(/<ProjectMap\b[^>]*\/>/)?.[0] ?? '';
    expect(tag).toMatch(/className="/);
    expect(tag).not.toMatch(/!/);
  });
});
