// src/app/components/ProjectDetailsMoneyUses.test.tsx — "A qué se destina el dinero" en la página del voluntariado
// (§359; DESIGN.md → Página del voluntariado, punto 8, y Reportes de impacto → Para el público: "Si la ONG no cargó
// destinos, la sección no aparece"). La hoja de donación lo repite en una línea (DESIGN.md → Donación, punto 4).
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';

const { auth } = vi.hoisted(() => ({
  auth: { user: { id: 'u-vol', name: 'Vol', email: 'v@x.com', role: 'volunteer' } as Record<string, unknown> | null, openAuthModal: vi.fn() },
}));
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

const USES = [{ concept: 'Plantines', amount: 12000 }, { concept: 'Herramientas', amount: 8500.5 }];
const project = (extra: Record<string, unknown> = {}) => ({
  project: {
    id: 'proj-1', ngo_id: 'ngo-1', title: 'Huerta', status: 'active', type: 'fugaz', comments: [], kpis: [], ratings: [],
    avg_rating: 0, my_enrollment: null, funding_goal: 100000, current_funding: 20000, volunteers_needed: 10, current_volunteers: 2,
    accepts_donations: true, money_uses: USES, ...extra,
  },
});
const mount = () => render(
  <MemoryRouter initialEntries={['/project/proj-1']}><Routes><Route path="/project/:id" element={<ProjectDetails />} /></Routes></MemoryRouter>);
const cargado = () => screen.findByRole('heading', { name: 'Cómo vamos' });

beforeEach(() => { vi.mocked(api.projects.get).mockReset().mockResolvedValue(project() as never); });

describe('ProjectDetails: a qué se destina el dinero', () => {
  test('con destinos: la sección los lista con su monto', async () => {
    mount();
    const section = (await screen.findByRole('heading', { name: 'A qué se destina el dinero' })).closest('section')!;
    const items = within(section).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('Plantines');
    expect(items[0]).toHaveTextContent('$ 12.000');
    expect(items[1]).toHaveTextContent('Herramientas');
    expect(items[1]).toHaveTextContent('$ 8.500,50');
  });

  test('sin destinos (lista vacía o sin el campo): la sección no se dibuja', async () => {
    vi.mocked(api.projects.get).mockResolvedValue(project({ money_uses: [] }) as never);
    mount();
    await cargado();
    expect(screen.queryByRole('heading', { name: 'A qué se destina el dinero' })).toBeNull();
  });

  test('la hoja de donación dice a qué se destina el aporte', async () => {
    mount();
    fireEvent.click((await screen.findAllByRole('button', { name: 'Donar' }))[0]);
    const dialog = screen.getByRole('dialog', { name: 'Donar a Huerta' });
    expect(dialog).toHaveTextContent('Tu aporte se destina a: Plantines y Herramientas.');
  });

  test('sin destinos, la hoja no tiene esa línea', async () => {
    vi.mocked(api.projects.get).mockResolvedValue(project({ money_uses: [] }) as never);
    mount();
    fireEvent.click((await screen.findAllByRole('button', { name: 'Donar' }))[0]);
    expect(screen.getByRole('dialog', { name: 'Donar a Huerta' })).not.toHaveTextContent('Tu aporte se destina a');
  });
});
