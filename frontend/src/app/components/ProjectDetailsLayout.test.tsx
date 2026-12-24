// src/app/components/ProjectDetailsLayout.test.tsx
//
// La página del voluntariado va en una columna, con los botones en la barra de abajo, hasta 1160 px; desde ahí, en dos, con
// la caja a la derecha. A 1024 px (lo típico de un proyector) la barra lateral mide 244 y la caja 360: en dos columnas, al
// contenido le quedaban 340 px y los números de "Impacto" se pisaban.
// jsdom no calcula anchos: acá se miran las clases; las medidas se comprueban en Chrome.
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';

const { auth } = vi.hoisted(() => ({ auth: { user: null as Record<string, unknown> | null, openAuthModal: vi.fn() } }));
vi.mock('../../lib/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('../../lib/api', async () => {
  const actual = await vi.importActual<typeof import('../../lib/api')>('../../lib/api');
  return {
    ...actual,
    api: {
      ...actual.api,
      projects: { ...actual.api.projects, get: vi.fn() },
      follows: { ...actual.api.follows, projectStatus: vi.fn().mockResolvedValue({ following: false }) },
      posts: { ...actual.api.posts, list: vi.fn().mockResolvedValue({ posts: [] }) },
    },
  };
});
import { api } from '../../lib/api';
import { ProjectDetails } from './ProjectDetails';

const KPIS = [
  { id: 'k1', nombre: 'Árboles plantados', valor: 320, tipo_valor: 'numero', unidad: 'árboles' },
  { id: 'k2', nombre: 'Superficie recuperada', valor: 2, tipo_valor: 'numero', unidad: 'hectáreas' },
];
const mount = () => render(
  <MemoryRouter initialEntries={['/project/proj-1']}><Routes><Route path="/project/:id" element={<ProjectDetails />} /></Routes></MemoryRouter>);
/** Las clases del elemento que cambian de una columna a dos, con su ancho: "min-[1160px]:flex", "md:hidden"… */
const switches = (el: Element) => [...el.classList].filter(c => /:(hidden|flex|grid)$/.test(c));

const project = (extra: Record<string, unknown> = {}) => ({
  project: {
    id: 'proj-1', ngo_id: 'ngo-1', title: 'Reforestación', status: 'active', type: 'fugaz', comments: [], kpis: KPIS, ratings: [],
    avg_rating: 0, my_enrollment: null, funding_goal: 0, current_funding: 0, volunteers_needed: 4, current_volunteers: 1, ...extra,
  },
}) as never;

beforeEach(() => {
  auth.user = null;
  vi.mocked(api.projects.get).mockReset().mockResolvedValue(project());
});

test('los indicadores de "Impacto" van con coma decimal y punto de miles', async () => {
  vi.mocked(api.projects.get).mockResolvedValue(project({ kpis: [
    { id: 'k1', nombre: 'Superficie recuperada', valor: 1.5, tipo_valor: 'numero', unidad: 'hectáreas' },
    { id: 'k2', nombre: 'Kilos juntados', valor: 12500, tipo_valor: 'numero', unidad: 'kg' },
  ] }));
  mount();
  expect(await screen.findByText('1,5 hectáreas')).toBeInTheDocument();
  expect(screen.getByText('12.500 kg')).toBeInTheDocument();
});

test('un link largo se parte en todo lo que escribe la gente', async () => {
  vi.mocked(api.projects.get).mockResolvedValue(project({
    full_description: 'Completá la ficha', requirements: ['Traer guantes'], location: 'Plaza Colón', duration: 'Dos sábados',
    ratings: [{ id: 'r1', rating: 5, comment: 'Muy bueno', user_name: 'Ana' }],
  }));
  mount();
  expect(await screen.findByText('Completá la ficha')).toHaveClass('wrap-anywhere');
  for (const texto of ['Traer guantes', 'Plaza Colón', 'Dos sábados', 'Muy bueno', 'Árboles plantados']) expect(screen.getByText(texto)).toHaveClass('wrap-anywhere');
});

describe('ProjectDetails: los botones entran en la caja', () => {
  const bar = async () => within(await screen.findByRole('region', { name: 'Cómo sumarte' }));

  test('voluntaria: "Cupos completos" y "Meta cumplida" pasan de renglón si no entran', async () => {
    vi.mocked(api.projects.get).mockResolvedValue(project({ current_volunteers: 4, funding_goal: 100, current_funding: 100, accepts_donations: true }));
    mount();
    const lleno = (await bar()).getByRole('button', { name: 'Cupos completos' });
    expect(lleno.parentElement).toHaveClass('flex-wrap');
    expect((await bar()).getByRole('button', { name: 'Meta cumplida' })).toHaveClass('!px-2.5');
  });

  test('un rol largo se corta con "…" y el lector de pantalla lo lee entero', async () => {
    const rol = 'Coordinación de voluntarios y logística';   // el tope es 40
    vi.mocked(api.projects.get).mockResolvedValue(project({ my_enrollment: { id: 'e1', status: 'pending', role_name: rol } }));
    mount();
    const postulado = (await bar()).getByRole('button', { name: `Postulado · ${rol}` });
    expect(postulado).toHaveClass('max-w-full');
    expect(within(postulado).getByText(`Postulado · ${rol}`)).toHaveClass('truncate');
  });

  test('empresa: "Patrocinar este proyecto" y "Donar", también', async () => {
    auth.user = { id: 'u-emp', name: 'X', email: 'x@x.com', role: 'company' };
    vi.mocked(api.projects.get).mockResolvedValue(project({ accepts_donations: true }));
    mount();
    expect((await bar()).getByRole('link', { name: 'Patrocinar este proyecto' }).parentElement).toHaveClass('flex-wrap');
  });
});

describe('ProjectDetails: terminado o cancelado', () => {
  test.each([['completed', 'Finalizado'], ['cancelled', 'Cancelado']])('%s: "%s" sobre la foto y en el lugar de Inscribirme', async (status, label) => {
    vi.mocked(api.projects.get).mockResolvedValue(project({ status }));
    mount();
    expect(await screen.findAllByRole('button', { name: label })).toHaveLength(2);   // la barra y la caja
    expect(screen.getByText(label, { selector: 'span' })).toHaveClass('absolute', 'bottom-3', 'left-3');
    // En la tarjeta, "Ver cómo salió" trae a esta página: acá no llevaba a ningún lado.
    expect(screen.queryByRole('link', { name: 'Ver cómo salió' })).toBeNull();
  });

  test('activo: sin etiqueta', async () => {
    mount();
    await screen.findAllByRole('button', { name: 'Inscribirme' });
    expect(screen.queryByText(/^(Finalizado|Cancelado)$/)).toBeNull();
  });
});

describe('ProjectDetails: una columna hasta 1160 px', () => {
  test('la caja de la derecha y la barra de abajo se turnan en el mismo ancho: nunca faltan los botones ni están dos veces', async () => {
    mount();
    const box = await screen.findByRole('complementary', { name: 'Cómo sumarte' });
    expect(box).toHaveClass('hidden');
    expect(switches(box)).toEqual(['min-[1160px]:flex']);
    expect(switches(screen.getByRole('region', { name: 'Cómo sumarte' }))).toEqual(['min-[1160px]:hidden']);
    expect(switches(box.parentElement!)).toEqual(['min-[1160px]:grid']);
    expect(box.parentElement).toHaveClass('min-[1160px]:grid-cols-[minmax(0,1fr)_360px]');
  });

  test('una ONG que mira el voluntariado de otra no tiene botones: sin barra, en vez de una franja vacía', async () => {
    auth.user = { id: 'u-ngo', name: 'X', email: 'x@x.com', role: 'ngo' };
    const { unmount } = mount();
    await screen.findByRole('complementary', { name: 'Cómo sumarte' });
    expect(screen.queryByRole('region', { name: 'Cómo sumarte' })).toBeNull();
    unmount();
    vi.mocked(api.projects.get).mockResolvedValue(project({ can_manage: true }));   // la dueña sí: "Ver en el panel"
    mount();
    expect(await screen.findByRole('region', { name: 'Cómo sumarte' })).toHaveTextContent('Ver en el panel');
  });

  test('"Cómo vamos" está en la columna mientras no está la caja, que repite lo mismo', async () => {
    mount();
    const section = await screen.findByRole('region', { name: 'Cómo vamos' });
    expect(switches(section.parentElement!)).toEqual(['min-[1160px]:hidden']);
  });

  test('cada indicador tiene al menos 160 px, y una unidad larga corta en vez de pisar al de al lado', async () => {
    mount();
    const list = (await screen.findByRole('region', { name: 'Impacto del voluntariado' })).querySelector('dl')!;
    expect(list).toHaveClass('grid-cols-[repeat(auto-fill,minmax(160px,1fr))]');
    expect(screen.getByText('2 hectáreas')).toHaveClass('break-words');
  });
});
