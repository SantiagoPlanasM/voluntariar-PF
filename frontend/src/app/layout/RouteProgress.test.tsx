// El aviso de que la pantalla que se tocó está en camino. Sin él, con una conexión lenta el toque parece no haber hecho nada;
// con una buena, no tiene que aparecer: una barra que se prende y se apaga distrae más de lo que informa.
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import type { ReactElement } from 'react';
import { act, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { RouteProgress } from './RouteProgress';

let arrive: (route: { element: ReactElement }) => void;
const lazy = () => new Promise<{ element: ReactElement }>(r => { arrive = r; });
function mount() {
  const router = createMemoryRouter([{ path: '/', element: <h1>Inicio</h1> }, { path: '/panel', lazy }]);
  render(<><RouteProgress router={router} /><RouterProvider router={router} /></>);
  return router;
}
const region = () => screen.getByRole('status');
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('RouteProgress', () => {
  test('avisa si la pantalla tarda, y se va cuando llega', async () => {
    const router = mount();
    expect(region()).toBeEmptyDOMElement();   // la zona está desde antes: si no, el lector de pantalla no lee lo que aparece

    void act(() => { void router.navigate('/panel'); });
    await wait(150);
    expect(region()).toBeEmptyDOMElement();
    await wait(100);
    expect(region()).toHaveTextContent('Cargando la pantalla');
    expect(screen.getByRole('heading', { name: 'Inicio' })).toBeInTheDocument();

    await act(async () => arrive({ element: <h1>Panel</h1> }));
    await wait(0);
    expect(screen.getByRole('heading', { name: 'Panel' })).toBeInTheDocument();
    expect(region()).toBeEmptyDOMElement();
  });

  test('si llega enseguida no aparece, tampoco después', async () => {
    const router = mount();
    void act(() => { void router.navigate('/panel'); });
    await wait(100);
    await act(async () => arrive({ element: <h1>Panel</h1> }));
    await wait(1000);
    expect(screen.getByRole('heading', { name: 'Panel' })).toBeInTheDocument();
    expect(region()).toBeEmptyDOMElement();
  });

  test('la segunda vez que tarda vuelve a esperar antes de avisar', async () => {
    const router = createMemoryRouter([{ path: '/', element: <h1>Inicio</h1> }, { path: '/panel', lazy }, { path: '/otra', lazy }]);
    render(<><RouteProgress router={router} /><RouterProvider router={router} /></>);
    for (const path of ['/panel', '/otra']) {
      void act(() => { void router.navigate(path); });
      await wait(150);
      expect(region()).toBeEmptyDOMElement();
      await wait(100);
      expect(region()).toHaveTextContent('Cargando la pantalla');
      await act(async () => arrive({ element: <h1>{path}</h1> }));
      await wait(0);
      expect(region()).toBeEmptyDOMElement();
    }
  });
});
