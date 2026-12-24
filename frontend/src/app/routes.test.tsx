// src/app/routes.test.tsx
// Comprueba a qué pantalla resuelve cada ruta de Momentos, sin navegador: `matchRoutes` usa el mismo
// algoritmo de ranking que el router real. Lo que importa: /ngo/momentos NO tiene que caer en /ngo/:id
// (perfil público de una ONG) y /ngo/<id real> tiene que seguir funcionando.
import { describe, test, expect } from 'vitest';
import type { ReactElement } from 'react';
import { matchRoutes, MemoryRouter } from 'react-router';
import { render, screen } from '@testing-library/react';
import { router } from './routes';
import { MomentsPage } from './components/MomentsPage';
import { NGOMoments } from './components/NGOMoments';
import { NGOPublicProfile } from './components/NGOPublicProfile';
import { NGOLayout } from './components/NGOLayout';
import { Root } from './components/Root';
import { NotFoundPage } from './components/NotFoundPage';
import { NGOValidationScreen } from './components/NGOValidation';
import { AdminValidations } from './components/AdminValidations';
import { NGOApplications } from './components/NGOApplications';

// createBrowserRouter normaliza `Component: X` a `element: <X />`: se compara el tipo del elemento.
const componentOf = (route?: { element?: unknown }) => (route?.element as ReactElement | undefined)?.type;
type Route = (typeof router.routes)[number];
/** Lo que dibuja una ruta; si su pantalla se baja al abrirla, la pide igual que el router. */
const load = async (route?: Route) =>
  (typeof route?.lazy === 'function' ? await route.lazy() : route) as { element?: ReactElement<{ team?: boolean }> } | undefined;
const element = async (path: string) => (await load(matchRoutes(router.routes, path)?.at(-1)?.route as Route))?.element;
const leaf = async (path: string) => (await element(path))?.type;
const layout = (path: string) => componentOf(matchRoutes(router.routes, path)?.[0].route);

test('toda ruta tiene su pantalla', async () => {
  const leaves = router.routes.flatMap(r => r.children ?? []);
  expect(leaves.length).toBeGreaterThan(45);
  for (const route of leaves) expect(typeof componentOf(await load(route)), route.path ?? 'index').toBe('function');
}, 30_000);

describe('rutas de Momentos', () => {
  test('/momentos es la pantalla pública, dentro del layout de Root', async () => {
    expect(await leaf('/momentos')).toBe(MomentsPage);
    expect(layout('/momentos')).toBe(Root);
  });

  test('/ngo/momentos es la pantalla de la ONG, dentro del layout de la ONG', async () => {
    expect(await leaf('/ngo/momentos')).toBe(NGOMoments);
    expect(layout('/ngo/momentos')).toBe(NGOLayout);
  });

  test('/ngo/:id sigue siendo el perfil público de una ONG', async () => {
    expect(await leaf('/ngo/ngo-1')).toBe(NGOPublicProfile);
  });
});

// §317: /ngo/validacion no tiene que caer en /ngo/:id (como /ngo/momentos); el panel de admin va en Root (cualquier rol).
describe('rutas de la validación de ONG', () => {
  test('/ngo/validacion es la pantalla de la ONG, dentro del layout de la ONG', async () => {
    expect(await leaf('/ngo/validacion')).toBe(NGOValidationScreen);
    expect(layout('/ngo/validacion')).toBe(NGOLayout);
  });
  test('/admin/validaciones es el panel de admin, dentro del layout de Root', async () => {
    expect(await leaf('/admin/validaciones')).toBe(AdminValidations);
    expect(layout('/admin/validaciones')).toBe(Root);
  });
});

// §319: la pantalla de postulaciones, para la dueña y para la coordinación del equipo.
describe('rutas de la pantalla de postulaciones', () => {
  test('/ngo/postulaciones (layout de la ONG) y /equipo/:ngoId/postulaciones (Root, con team)', async () => {
    expect(await leaf('/ngo/postulaciones')).toBe(NGOApplications);
    expect(layout('/ngo/postulaciones')).toBe(NGOLayout);
    const el = await element('/equipo/ngo-1/postulaciones');
    expect(el?.type).toBe(NGOApplications);
    expect(el?.props.team).toBe(true);
    expect(layout('/equipo/ngo-1/postulaciones')).toBe(Root);
  });
});

// D28 (Issue #29, sesión exploratoria §245): una URL que no existe mostraba la pantalla de desarrollador de React
// Router ("Unexpected Application Error! 404 … Hey developer"). Criterio: cualquier ruta sin pantalla cae en una
// página propia, dentro del layout (con la navegación), que dice que no existe y lleva al inicio.
describe('rutas que no existen (D28)', () => {
  test('una URL desconocida resuelve a NotFoundPage, dentro del layout de Root', async () => {
    expect(await leaf('/una-ruta-que-no-existe')).toBe(NotFoundPage);
    expect(layout('/una-ruta-que-no-existe')).toBe(Root);
    expect(await leaf('/ngo/dashboard/x/y/z')).toBe(NotFoundPage);
  });

  test('las rutas que existen no caen en la 404', async () => {
    expect(await leaf('/explore')).not.toBe(NotFoundPage);
    expect(await leaf('/ngo/ngo-1')).toBe(NGOPublicProfile);
    expect(await leaf('/')).not.toBe(NotFoundPage);
  });

  test('la página dice que no existe y lleva al inicio', () => {
    render(<MemoryRouter><NotFoundPage /></MemoryRouter>);
    expect(screen.getByRole('alert')).toHaveTextContent('No encontramos esta página');
    expect(screen.getByRole('link', { name: 'Ir al inicio' })).toHaveAttribute('href', '/');
  });
});

// §296: el equipo de la ONG. El dueño gestiona en /ngo/equipo (antes que /ngo/:id, que es el perfil público); el
// voluntario miembro abre el panel y la gestión de un voluntariado en /equipo/..., dentro de Root.
describe('rutas del equipo de la ONG (§296)', () => {
  test('/ngo/equipo es la pantalla del dueño, no el perfil público de una ONG "equipo"', async () => {
    const { NGOTeam } = await import('./components/NGOTeam');
    expect(await leaf('/ngo/equipo')).toBe(NGOTeam);
    expect(layout('/ngo/equipo')).toBe(NGOLayout);
  });

  test('/equipo/:ngoId es el panel del miembro y /equipo/:ngoId/project/:id la gestión del voluntariado, en Root', async () => {
    const { TeamPanel } = await import('./components/TeamPanel');
    const { NGOProjectDetail } = await import('./components/NGOProjectDetail');
    expect(await leaf('/equipo/ngo-1')).toBe(TeamPanel);
    expect(layout('/equipo/ngo-1')).toBe(Root);
    const el = await element('/equipo/ngo-1/project/p1');
    expect(el?.type).toBe(NGOProjectDetail);
    expect(el?.props.team).toBe(true);
  });
});

describe('rutas del historial del acuerdo de patrocinio (§326)', () => {
  test('/ngo/… y /company/…/historial son el historial; sin /historial, el acuerdo', async () => {
    const { SponsorshipHistoryScreen } = await import('./components/SponsorshipHistoryScreen');
    const { SponsorshipAgreementScreen } = await import('./components/SponsorshipAgreementScreen');
    expect(await leaf('/ngo/patrocinios/e1/p1/historial')).toBe(SponsorshipHistoryScreen);
    expect(await leaf('/company/patrocinios/e1/p1/historial')).toBe(SponsorshipHistoryScreen);
    expect(await leaf('/ngo/patrocinios/e1/p1')).toBe(SponsorshipAgreementScreen);
  });
});
