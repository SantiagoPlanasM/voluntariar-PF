// src/app/components/SponsorPreselect.test.tsx
//
// REVISION.md F6: el selector de "Proponer patrocinio" de la empresa se llenaba con
// `api.projects.list({ status: 'active' })` sin `limit` → solo los 20 primeros (el default del backend).
// El botón "Patrocinar este proyecto" de ProjectDetails llevaba al perfil sin decir cuál proyecto: si no
// estaba entre esos 20, la empresa no podía patrocinarlo. Ahora el botón lleva `?proponer=<id>` y el perfil
// abre el formulario con ese proyecto ya elegido (aunque no esté en la lista).
//
// Si la empresa ya tiene una propuesta o un acuerdo ahí, los dos caminos llevan a verlo: se seguía ofreciendo patrocinar, y
// el formulario se abría sin ese proyecto. Una rechazada se puede volver a proponer.
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation, useNavigationType } from 'react-router';
import type { Patrocinio, Project } from '../../lib/api';

vi.mock('../../lib/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u-comp', name: 'TechCorp', email: 'c@example.com', role: 'company' }, logout: vi.fn(), openAuthModal: vi.fn() }),
}));

vi.mock('../../lib/api', async () => {
  const actual = await vi.importActual<typeof import('../../lib/api')>('../../lib/api');
  return {
    ...actual,
    api: {
      ...actual.api,
      empresas: { ...actual.api.empresas, me: vi.fn(), patrocinios: { list: vi.fn(), propose: vi.fn(), withdraw: vi.fn() } },
      projects: { ...actual.api.projects, list: vi.fn(), get: vi.fn() },
      follows: { ...actual.api.follows, projectStatus: vi.fn() },
      posts: { ...actual.api.posts, list: vi.fn() },
    },
  };
});

import { api } from '../../lib/api';
import { CompanyOwnProfile } from './CompanyOwnProfile';
import { ProjectDetails } from './ProjectDetails';

const empresa = { id: 'emp-1', user_id: 'u-comp', name: 'TechCorp', industry: '', description: '', mission: '', location: '', followers: 0 };
const project = (n: number, extra: Partial<Project> = {}) =>
  ({ id: `proj-${n}`, title: `Proyecto ${n}`, status: 'active', ngo_id: 'ngo-1', ...extra }) as Project;
const first20 = Array.from({ length: 20 }, (_, i) => project(i + 1));

/** El acuerdo, para ver a cuál se llegó y si reemplazó a la dirección anterior ("atrás" no vuelve al formulario). */
function Agreement() {
  return <p>acuerdo {useLocation().pathname} {useNavigationType()}</p>;
}
const Query = () => <p data-testid="query">{useLocation().search}</p>;
const mount = (url: string) =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/company/profile" element={<><CompanyOwnProfile /><Query /></>} />
        <Route path="/company/patrocinios/:empresaId/:projectId" element={<Agreement />} />
      </Routes>
    </MemoryRouter>);
/** Los patrocinios de la empresa: uno en `proj-5`, con ese estado. */
const sponsored = (estado: Patrocinio['estado']) => vi.mocked(api.empresas.patrocinios.list).mockResolvedValue({
  patrocinios: [{ empresa_id: 'emp-1', project_id: 'proj-5', estado, aporte: 0, created_at: '', updated_at: '', project_title: 'Proyecto 5', project_status: 'active' }],
} as never);

describe('Proponer patrocinio con el proyecto preseleccionado (?proponer=)', () => {
  beforeEach(() => {
    vi.mocked(api.empresas.me).mockReset().mockResolvedValue({ empresa } as never);
    vi.mocked(api.empresas.patrocinios.list).mockReset().mockResolvedValue({ patrocinios: [] } as never);
    vi.mocked(api.empresas.patrocinios.propose).mockReset().mockResolvedValue({ message: 'ok' } as never);
    vi.mocked(api.projects.list).mockReset().mockResolvedValue({ projects: first20 } as never);
    vi.mocked(api.projects.get).mockReset();
  });

  test('pide la lista con un limit explícito (no el default de 20 del backend)', async () => {
    mount('/company/profile');
    await waitFor(() => expect(api.projects.list).toHaveBeenCalled());
    const params = vi.mocked(api.projects.list).mock.calls[0][0]!;
    expect(params.status).toBe('active');
    expect(Number(params.limit)).toBeGreaterThan(20);
  });

  test('un proyecto que NO vino en la lista se trae aparte, queda elegido y se puede proponer', async () => {
    vi.mocked(api.projects.get).mockResolvedValue({ project: project(30, { title: 'Proyecto treinta' }) } as never);
    mount('/company/profile?proponer=proj-30');

    const select = (await screen.findByRole('combobox')) as HTMLSelectElement;
    await waitFor(() => expect(select.value).toBe('proj-30'));
    expect(screen.getByRole('option', { name: 'Proyecto treinta' })).toBeInTheDocument();
    expect(api.projects.get).toHaveBeenCalledWith('proj-30');

    fireEvent.click(screen.getByText('Enviar propuesta'));
    await waitFor(() => expect(api.empresas.patrocinios.propose).toHaveBeenCalledWith('proj-30', undefined));
    // Ya se mandó: recargar la página no vuelve a abrir el formulario ni lleva al acuerdo.
    await waitFor(() => expect(screen.getByTestId('query')).toBeEmptyDOMElement());
  });

  test('un proyecto que sí vino en la lista queda elegido sin pedirlo aparte', async () => {
    mount('/company/profile?proponer=proj-5');
    const select = (await screen.findByRole('combobox')) as HTMLSelectElement;
    await waitFor(() => expect(select.value).toBe('proj-5'));
    expect(api.projects.get).not.toHaveBeenCalled();
  });

  test.each(['propuesto', 'aceptado'] as const)('con uno %s en ese proyecto, abre ese acuerdo en vez del formulario', async (estado) => {
    sponsored(estado);
    mount('/company/profile?proponer=proj-5');
    expect(await screen.findByText('acuerdo /company/patrocinios/emp-1/proj-5 REPLACE')).toBeInTheDocument();
  });

  test('si se lo rechazaron, abre el formulario con ese proyecto: puede volver a proponer', async () => {
    sponsored('rechazado');
    mount('/company/profile?proponer=proj-5');
    await waitFor(() => expect((screen.getByRole('combobox') as HTMLSelectElement).value).toBe('proj-5'));
  });

  test('si el proyecto no está activo, lo dice y no lo ofrece', async () => {
    vi.mocked(api.projects.get).mockResolvedValue({ project: project(31, { status: 'completed' }) } as never);
    mount('/company/profile?proponer=proj-31');
    await waitFor(() => expect(screen.getByText(/no está activo/)).toBeInTheDocument());
    expect(screen.queryByRole('option', { name: 'Proyecto 31' })).not.toBeInTheDocument();
  });

  test('sin ?proponer= el formulario arranca cerrado (comportamiento de antes)', async () => {
    mount('/company/profile');
    await waitFor(() => expect(api.projects.list).toHaveBeenCalled());
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });
});

describe('ProjectDetails: el botón de la empresa', () => {
  const agreement = '/company/patrocinios/emp-1/proj-30';
  const propose = '/company/profile?proponer=proj-30';
  const open = (extra: Record<string, unknown>) => {
    vi.mocked(api.projects.get).mockReset().mockResolvedValue({ project: { ...project(30), comments: [], ratings: [], kpis: [], ...extra } } as never);
    vi.mocked(api.follows.projectStatus).mockResolvedValue({ following: false });
    vi.mocked(api.posts.list).mockResolvedValue({ posts: [] } as never);
    render(
      <MemoryRouter initialEntries={['/project/proj-30']}>
        <Routes><Route path="/project/:id" element={<ProjectDetails />} /></Routes>
      </MemoryRouter>
    );
  };
  test.each([
    [null, 'Patrocinar este proyecto', propose],
    ['propuesto', 'Ver tu propuesta', agreement],
    ['aceptado', 'Ver el acuerdo', agreement],
    ['rechazado', 'Patrocinar este proyecto', propose],
  ])('con su patrocinio %s dice "%s" y lleva ahí', async (status, label, to) => {
    open({ my_sponsorship: status && { company_id: 'emp-1', status } });
    // La barra del celular y la caja de escritorio.
    const links = await screen.findAllByRole('link', { name: /Patrocinar este proyecto|Ver tu propuesta|Ver el acuerdo/ });
    expect(links.map(a => [a.textContent, a.getAttribute('href')])).toEqual([[label, to], [label, to]]);
  });

  // La API solo deja proponer en uno activo: el botón llevaba al formulario, que contestaba "no está activo".
  test.each([['completed', null, 'Finalizado'], ['cancelled', null, 'Cancelado'], ['completed', 'rechazado', 'Finalizado']])(
    'en uno %s, con su patrocinio %s, no ofrece patrocinar: dice "%s"', async (status, mine, label) => {
      open({ status, my_sponsorship: mine && { company_id: 'emp-1', status: mine } });
      const buttons = await screen.findAllByRole('button', { name: label });
      expect(buttons).toHaveLength(2);
      for (const b of buttons) expect(b).toBeDisabled();
      expect(screen.queryByRole('link', { name: 'Patrocinar este proyecto' })).toBeNull();
    });

  test.each([['propuesto', 'Ver tu propuesta'], ['aceptado', 'Ver el acuerdo']])('en uno finalizado, su patrocinio %s se sigue viendo', async (mine, label) => {
    open({ status: 'completed', my_sponsorship: { company_id: 'emp-1', status: mine } });
    expect(await screen.findAllByRole('link', { name: label })).toHaveLength(2);
  });
});
