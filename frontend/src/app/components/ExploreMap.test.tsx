// El mapa de Explorar se baja recién al tocar "Mapa": Leaflet pesa más que el resto de la pantalla. Si no llega, el error queda
// en su lugar y no se recarga nada solo: la persona perdería lo que buscó y los filtros que eligió.
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';

const { reloadForNewVersion } = vi.hoisted(() => ({ reloadForNewVersion: vi.fn<() => Promise<boolean>>() }));
vi.mock('../../lib/siteVersion', () => ({ reloadForNewVersion }));

import type { Project } from '../../lib/api';
import { ExploreMap } from './ExploreMap';

type Load = NonNullable<Parameters<typeof ExploreMap>[0]['load']>;
const PROJECTS = [{ id: 'p1' }, { id: 'p2' }] as Project[];
const Map = ({ projects, className }: { projects: Project[]; className?: string }) => <div data-testid="mapa" className={className}>{projects.length} pines</div>;
const classes = (el: Element) => el.className.split(/\s+/);

beforeEach(() => { reloadForNewVersion.mockReset().mockResolvedValue(false); });

describe('ExploreMap', () => {
  test('mientras llega ocupa el mismo lugar que el mapa, y lo anuncia', async () => {
    let arrive!: (c: typeof Map) => void;
    render(<ExploreMap projects={PROJECTS} load={(() => new Promise(r => { arrive = r; })) as Load} />);
    const wait = screen.getByRole('status', { name: 'Cargando el mapa' });
    const size = ['flex-1', 'min-h-[280px]'];
    expect(classes(wait)).toEqual(expect.arrayContaining(size));

    await act(async () => arrive(Map));
    expect(screen.getByTestId('mapa')).toHaveTextContent('2 pines');
    expect(classes(screen.getByTestId('mapa'))).toEqual(size);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  test('si no llega lo dice en su lugar, sin recargar la página; "Reintentar" lo vuelve a pedir', async () => {
    const load = vi.fn<() => Promise<typeof Map>>().mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue(Map);
    render(<ExploreMap projects={PROJECTS} load={load as unknown as Load} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('No pudimos cargar el mapa. Revisá tu conexión.');
    expect(reloadForNewVersion).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByTestId('mapa')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(2);
  });

  test('si hubo un deploy, pedirlo de nuevo no alcanza: "Reintentar" recarga la página', async () => {
    reloadForNewVersion.mockResolvedValue(true);
    const load = vi.fn<() => Promise<typeof Map>>().mockRejectedValue(new TypeError('Failed to fetch'));
    render(<ExploreMap projects={PROJECTS} load={load as unknown as Load} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Reintentar' }));
    await act(async () => {});
    expect(reloadForNewVersion).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledTimes(1);
  });
});
