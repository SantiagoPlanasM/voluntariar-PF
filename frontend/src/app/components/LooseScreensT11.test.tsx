// src/app/components/LooseScreensT11.test.tsx — T11 de la revisión contra DESIGN.md (inventario I1).
//
// Las pantallas sueltas que seguían con la forma vieja: las vueltas de la donación y de Mercado Pago, la sección de
// Mercado Pago del perfil, borrar cuenta, privacidad, la lista de seguidos, Momentos, el selector de lugar, la edición
// y los patrocinios del perfil de la empresa y la lista del panel de la empresa. Pasan a los tokens y a los
// componentes comunes (`Button`, `Avatar`, `Sheet`, esqueletos). Más lo visto en §341: en el perfil de la empresa el
// título del proyecto patrocinado se cortaba y el tacho de "retirar" no tenía nombre accesible.
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AuthProvider } from '../../lib/AuthContext';
import { UiProvider } from '../ui/UiProvider';
import { CompanyOwnProfile } from './CompanyOwnProfile';
import { FollowListModal } from './FollowListModal';
import { MercadoPagoAccountSection } from './MercadoPagoAccount';
import { NGOMoments } from './NGOMoments';
import { MomentsGrid } from './MomentsGrid';
import type { Empresa, MpAccountState, Patrocinio, Project, VolunteerPublic } from '../../lib/api';

vi.mock('./MomentsFeed', () => ({ MomentsFeed: () => null }));
vi.mock('../../lib/api', async () => {
  const actual = await vi.importActual<typeof import('../../lib/api')>('../../lib/api');
  return {
    ...actual,
    api: {
      ...actual.api,
      empresas: { me: vi.fn(), get: vi.fn(), update: vi.fn(), patrocinios: { list: vi.fn(), propose: vi.fn(), withdraw: vi.fn() } },
      projects: { ...actual.api.projects, list: vi.fn() },
      posts: { ...actual.api.posts, list: vi.fn() },
      ngos: { ...actual.api.ngos, me: vi.fn(), mercadopago: { ...actual.api.ngos.mercadopago, get: vi.fn() } },
    },
  };
});
import { api } from '../../lib/api';

const FILES = [
  'CompanyOwnProfile', 'CompanyDashboard', 'MercadoPagoAccount', 'MercadoPagoReturn', 'DonationReturn',
  'DeleteAccountPage', 'PrivacyPage', 'FollowListModal', 'NGOMoments', 'MomentsGrid', 'LocationPicker',
];
const source = (name: string) => readFileSync(resolve(__dirname, `${name}.tsx`), 'utf8');
const never = () => new Promise<never>(() => {});

describe('T11: las pantallas sueltas, en el código', () => {
  test.each(FILES)('%s: ninguna clase de la paleta vieja ni blanco o negro fijos', (name) => {
    // `text-white` solo sobre una foto, con el fondo oscuro fijo de los chips de foto (como PhotoCarousel).
    const src = source(name).replace(/bg-\[var\(--photo-chip-dark\)\] text-white/g, '');
    expect(src.match(/(?<![\w-])(?:bg|text|border|ring|divide|shadow|from|to)-(?:gray|slate|zinc|blue|sky|violet|red|amber|yellow|orange|emerald|green|white|black)(?:-\d+)?(?:\/\d+)?\b/g) ?? []).toEqual([]);
  });

  test.each(FILES)('%s: sin sombras con nombre, sin `rounded-3xl` y sin la rueda de carga', (name) => {
    expect(source(name).match(/shadow-(?:xs|sm|md|lg|xl|2xl)\b|rounded-3xl|animate-spin|animate-pulse|Loader2/g) ?? []).toEqual([]);
  });

  test.each(['MercadoPagoReturn', 'DonationReturn', 'DeleteAccountPage'])(
    '%s: el fondo ocupa toda la pantalla, no solo la columna del medio', (name) => {
      const src = source(name);
      expect(src).toMatch(/min-h-screen bg-canvas-soft/);
      expect(src.match(/"[^"\n]*min-h-screen[^"\n]*max-w-[^"\n]*"/g) ?? []).toEqual([]);
    });

  test('los títulos de página miden 22 px (Privacidad y Momentos de la ONG)', () => {
    expect(source('PrivacyPage')).toMatch(/<h1 className="text-\[22px\] font-bold/);
    expect(source('NGOMoments')).toMatch(/<h1 className="text-\[22px\] font-bold/);
  });
});

const empresa: Empresa = {
  id: 'emp-1', user_id: 'user-comp-1', name: 'TechCorp', industry: 'Tecnología', description: 'Somos TechCorp',
  mission: '', location: '', followers: 3,
};
const proyecto = {
  id: 'proj-1', ngo_id: 'ngo-1', title: 'Reforestación Urbana', description: '', category: 'Medio Ambiente',
  location: 'Córdoba', type: 'sostenido', status: 'active', volunteers_needed: 10, current_volunteers: 2,
  funding_goal: 0, current_funding: 0, cost_per_person: 0,
} as Project;
const pendiente: Patrocinio = {
  empresa_id: 'emp-1', project_id: 'proj-7', estado: 'propuesto', version: 1, my_accepted: true, aporte: 0, created_at: '', updated_at: '',
  project_title: 'Banco de Alimentos', ngo_name: 'Sustentando',
};

describe('T11: perfil de la empresa', () => {
  const mount = () => render(<MemoryRouter><AuthProvider><UiProvider><CompanyOwnProfile /></UiProvider></AuthProvider></MemoryRouter>);

  beforeEach(() => {
    vi.mocked(api.empresas.me).mockReset().mockResolvedValue({ empresa });
    vi.mocked(api.empresas.update).mockReset();
    vi.mocked(api.empresas.patrocinios.list).mockReset().mockResolvedValue({ patrocinios: [pendiente] });
    vi.mocked(api.empresas.patrocinios.propose).mockReset();
    vi.mocked(api.projects.list).mockReset().mockResolvedValue({ projects: [proyecto] });
  });

  test('el botón de retirar tiene nombre accesible con el proyecto y es `type="button"`', async () => {
    mount();
    const retirar = await screen.findByRole('button', { name: 'Retirar la propuesta para Banco de Alimentos' });
    expect(retirar).toHaveAttribute('type', 'button');
    expect(retirar.className).toContain('w-11 h-11 flex-shrink-0');
  });

  test('el título del proyecto patrocinado usa hasta dos renglones y el estado va debajo, no al costado', async () => {
    mount();
    const titulo = await screen.findByText('Banco de Alimentos');
    expect(titulo.className).toContain('line-clamp-2');
    expect(titulo.className).not.toContain('truncate');
    // El chip del estado está en la columna del texto: no le saca ancho al título.
    expect(titulo.parentElement).toContainElement(screen.getByText('Pendiente'));
  });

  test('mientras guarda, "Guardar cambios" dice "Guardando…" y no se puede tocar', async () => {
    vi.mocked(api.empresas.update).mockReturnValue(never());
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Editar perfil' }));
    expect(screen.getByRole('heading', { level: 2, name: 'Editar información' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    const guardando = await screen.findByRole('button', { name: 'Guardando…' });
    expect(guardando).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(guardando);
    expect(api.empresas.update).toHaveBeenCalledTimes(1);
  });

  test('mientras envía, "Enviar propuesta" dice "Enviando…" y no se puede tocar', async () => {
    vi.mocked(api.empresas.patrocinios.propose).mockReturnValue(never());
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Proponer' }));
    fireEvent.change(screen.getByLabelText('Proyecto a patrocinar'), { target: { value: 'proj-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar propuesta' }));
    const enviando = await screen.findByRole('button', { name: 'Enviando…' });
    expect(enviando).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(enviando);
    expect(api.empresas.patrocinios.propose).toHaveBeenCalledTimes(1);
  });

  test('"Proponer" dice si el formulario está abierto (`aria-expanded`)', async () => {
    mount();
    const proponer = await screen.findByRole('button', { name: 'Proponer' });
    expect(proponer).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(proponer);
    expect(proponer).toHaveAttribute('aria-expanded', 'true');
  });
});

describe('T11: lista de seguidores como hoja', () => {
  const people: VolunteerPublic[] = [
    { user_id: 'u-2', name: 'Juan Pérez', avatar: 'https://img/juan.jpg', ubicacion: 'Córdoba', followers: 3 },
    { user_id: 'u-3', name: 'Lucía', followers: 1 },
  ];
  const mount = (load: () => Promise<{ volunteers: VolunteerPublic[] }>) => render(
    <MemoryRouter>
      <FollowListModal mode="followers" load={load} emptyText={{ followers: 'Nadie todavía', following: 'A nadie' }} onClose={() => {}} />
    </MemoryRouter>);

  test('es una hoja: título de nivel 2 y un solo "Cerrar"', async () => {
    mount(() => Promise.resolve({ volunteers: people }));
    const d = await screen.findByRole('dialog', { name: 'Seguidores' });
    expect(within(d).getByRole('heading', { level: 2, name: 'Seguidores' })).toBeInTheDocument();
    expect(within(d).getAllByRole('button', { name: 'Cerrar' })).toHaveLength(1);
  });

  test('mientras carga hay un esqueleto con nombre, no una rueda', () => {
    mount(never);
    const cargando = screen.getByRole('status', { name: 'Cargando la lista' });
    expect(cargando.querySelector('.skeleton')).not.toBeNull();
  });

  test('cada persona con `Avatar`: la foto sin texto alternativo (el nombre está al lado) o las dos iniciales', async () => {
    mount(() => Promise.resolve({ volunteers: people }));
    const juan = await screen.findByRole('link', { name: 'Juan Pérez Córdoba · 3 seguidores' });
    expect(juan.querySelector('img')).toHaveAttribute('src', 'https://img/juan.jpg');
    expect(juan.querySelector('img')).toHaveAttribute('alt', '');
    const lucia = screen.getByRole('link', { name: /Lucía/ });
    expect(lucia.querySelector('img')).toBeNull();
    expect(lucia).toHaveTextContent(/^LULucía/);
  });

  test('"1 seguidor", en singular', async () => {
    mount(() => Promise.resolve({ volunteers: people }));
    expect(await screen.findByRole('link', { name: /Lucía/ })).toHaveTextContent('1 seguidor');
    expect(screen.getByRole('link', { name: /Lucía/ })).not.toHaveTextContent('1 seguidores');
  });
});

describe('T11: cargas con esqueleto', () => {
  test('la sección de Mercado Pago del perfil', () => {
    vi.mocked(api.ngos.mercadopago.get).mockReset().mockReturnValue(never() as Promise<MpAccountState>);
    render(<MemoryRouter><MercadoPagoAccountSection /></MemoryRouter>);
    expect(screen.getByRole('status', { name: 'Cargando la cuenta de Mercado Pago' }).querySelector('.skeleton')).not.toBeNull();
  });

  test('Momentos de la ONG', () => {
    vi.mocked(api.ngos.me).mockReset().mockReturnValue(never());
    render(<MemoryRouter><NGOMoments /></MemoryRouter>);
    expect(screen.getByRole('status', { name: 'Cargando momentos' }).querySelector('.skeleton')).not.toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: 'Momentos' })).toBeInTheDocument();
  });

  test('la grilla de Momentos', () => {
    vi.mocked(api.posts.list).mockReset().mockReturnValue(never());
    render(<MemoryRouter><AuthProvider><MomentsGrid filters={{ project_id: 'p1' }} /></AuthProvider></MemoryRouter>);
    expect(screen.getByRole('status', { name: 'Cargando momentos' }).querySelectorAll('.skeleton')).toHaveLength(3);
  });
});

describe('T11: la sección de Mercado Pago', () => {
  test('con la cuenta caída, el aviso es un `alert` y ofrece "Volver a vincular"', async () => {
    vi.mocked(api.ngos.mercadopago.get).mockReset().mockResolvedValue({
      account: { mp_user_id: '1', status: 'needs_reconnect', origin: 'oauth', expires_at: '2027-04-16T00:00:00.000Z' },
      oauth_available: true,
    } as MpAccountState);
    render(<MemoryRouter><MercadoPagoAccountSection /></MemoryRouter>);
    expect(await screen.findByRole('alert')).toHaveTextContent('Tu cuenta de Mercado Pago dejó de funcionar');
    expect(screen.getByRole('button', { name: 'Volver a vincular' })).toBeEnabled();
    await waitFor(() => expect(screen.getByRole('heading', { level: 2, name: 'Donaciones con Mercado Pago' })).toBeInTheDocument());
  });
});
