// Las pantallas se bajan al abrirlas. Criterio de aceptación:
//  - mientras llega una, queda la anterior; al entrar directo, el esqueleto adentro del armazón;
//  - si no llega porque hubo un deploy, la pestaña se recarga sola, una vez por versión; nunca en bucle;
//  - si no llega por otra cosa (sin conexión), el error con "Reintentar", sin perder el armazón ni recargar sin que se lo pidan. Volver a
//    tocarla en el menú es pedirlo: el router guarda el archivo que falló y solo no lo busca de nuevo.
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import type { ReactElement } from 'react';
import { act, fireEvent, render, screen as ui, waitFor } from '@testing-library/react';
import { createMemoryRouter, Link, Outlet, RouterProvider } from 'react-router';
import { screen } from './lazyScreen';

/** Uno por vez, como en la app: cada recarga empieza sin saber de los errores de antes. */
const missing = () => new TypeError('Failed to fetch dynamically imported module');
const index = (entry: string) => `<!doctype html><html><head><script type="module" crossorigin src="${entry}"></script></head><body></body></html>`;
const OLD = '/assets/index-vieja.js';
const NEW = '/assets/index-nueva.js';

const reload = vi.fn();
const site = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
/** La versión que publica el sitio; null, sin conexión. */
const publish = (entry: string | null) =>
  site.mockImplementation(async () => { if (!entry) throw new TypeError('Failed to fetch'); return new Response(index(entry)); });

function open(load: () => Promise<ReactElement>, { at = '/', other = load } = {}) {
  const router = createMemoryRouter([{
    path: '/',
    element: <><nav aria-label="Principal"><Link to="/panel">Panel</Link><Link to="/otra">Otra</Link></nav><Outlet /></>,
    children: [
      { index: true, element: <textarea aria-label="Un mensaje" /> },
      { path: 'panel', ...screen(load) },
      { path: 'otra', ...screen(other) },
    ],
  }], { initialEntries: [at] });
  return { router, ...render(<RouterProvider router={router} />) };
}
const go = (name: string) => fireEvent.click(ui.getByRole('link', { name }));
const error = () => ui.findByRole('alert');
const framed = () => expect(ui.getByRole('navigation', { name: 'Principal' })).toBeInTheDocument();

beforeEach(() => {
  reload.mockReset(); site.mockReset(); sessionStorage.clear();
  publish(OLD);
  document.head.innerHTML = index(OLD).match(/<script.*<\/script>/)![0];
  vi.stubGlobal('fetch', site);
  vi.stubGlobal('location', { ...window.location, reload });
  vi.spyOn(console, 'error').mockImplementation(() => {});   // React Router escribe el error que ataja
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); document.head.innerHTML = ''; });

describe('mientras se baja', () => {
  test('queda la pantalla anterior, con lo escrito, y el cambio es de una vez', async () => {
    let arrive!: (el: ReactElement) => void;
    const { router } = open(() => new Promise(r => { arrive = r; }));
    fireEvent.change(ui.getByRole('textbox'), { target: { value: 'hola' } });
    go('Panel');
    expect(router.state.navigation.state).toBe('loading');
    expect(ui.getByRole('textbox')).toHaveValue('hola');

    await act(async () => arrive(<h1>El panel</h1>));
    expect(ui.getByRole('heading', { name: 'El panel' })).toBeInTheDocument();
    expect(ui.queryByRole('textbox')).not.toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/panel');
  });

  test('al entrar directo, el armazón y un esqueleto que se anuncia', async () => {
    let arrive!: (el: ReactElement) => void;
    open(() => new Promise(r => { arrive = r; }), { at: '/panel' });
    framed();
    expect(ui.getByRole('status', { name: 'Cargando la pantalla' })).toBeInTheDocument();
    await act(async () => arrive(<h1>El panel</h1>));
    expect(ui.getByRole('heading', { name: 'El panel' })).toBeInTheDocument();
    expect(ui.queryByRole('status')).not.toBeInTheDocument();
  });
});

describe('después de un deploy el archivo ya no está', () => {
  beforeEach(() => publish(NEW));

  test('la pestaña se recarga en la pantalla que se tocó, sin mostrar un error', async () => {
    const { router } = open(() => Promise.reject(missing()));
    go('Panel');
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(router.state.location.pathname).toBe('/panel');
    expect(site).toHaveBeenCalledWith('/', { cache: 'no-store' });   // lo publicado, no lo que guardó el navegador
    expect(ui.getByRole('status', { name: 'Cargando la pantalla' })).toBeInTheDocument();
    expect(ui.queryByRole('alert')).not.toBeInTheDocument();
    framed();
  });

  test('si después de recargar sigue sin estar, no se recarga de nuevo: el error con "Reintentar"', async () => {
    const first = open(() => Promise.reject(missing()), { at: '/panel' });
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    first.unmount();

    // La recarga volvió con la versión vieja (una caché en el medio). `sessionStorage` sobrevive a la recarga.
    open(() => Promise.reject(missing()), { at: '/panel' });
    expect(await error()).toHaveTextContent('No pudimos abrir esta pantalla');
    framed();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  test('una vez por versión, aunque se alternen; con otro deploy, otra vez', async () => {
    const visit = async (entry: string, reloads: number) => {
      publish(entry);
      const { unmount } = open(() => Promise.reject(missing()), { at: '/panel' });
      await waitFor(() => expect(site).toHaveBeenCalled());
      await act(async () => {});
      expect(reload).toHaveBeenCalledTimes(reloads);
      site.mockClear();
      unmount();
    };
    await visit(NEW, 1);
    await visit('/assets/index-otra.js', 2);
    await visit(NEW, 2);
    await visit('/assets/index-otra.js', 2);
  });

  test('si el navegador no deja anotar que ya se recargó, no se recarga sola', async () => {
    vi.stubGlobal('sessionStorage', { getItem: () => { throw new Error('bloqueado'); } });
    open(() => Promise.reject(missing()), { at: '/panel' });
    expect(await error()).toBeInTheDocument();
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('no llega por otro motivo', () => {
  test('sin conexión: el error, y "Reintentar" recarga recién cuando el sitio contesta', async () => {
    publish(null);
    open(() => Promise.reject(missing()));
    go('Panel');
    expect(await error()).toHaveTextContent('Revisá tu conexión');
    framed();

    fireEvent.click(ui.getByRole('button', { name: 'Reintentar' }));
    expect(ui.getByRole('status', { name: 'Cargando la pantalla' })).toBeInTheDocument();   // se ve que está probando
    expect(await error()).toBeInTheDocument();
    expect(reload).not.toHaveBeenCalled();   // recargar sin conexión cambiaría la app por la página de error del navegador

    publish(OLD);
    fireEvent.click(ui.getByRole('button', { name: 'Reintentar' }));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  });

  test('con la versión publicada: el error, sin recargar', async () => {
    open(() => Promise.reject(missing()), { at: '/panel' });
    expect(await error()).toBeInTheDocument();
    expect(reload).not.toHaveBeenCalled();
  });

  test('de una pantalla que no abre a otra que tampoco: cada una se mira por separado', async () => {
    open(() => Promise.reject(missing()), { at: '/panel', other: () => Promise.reject(new TypeError('otra')) });
    await error();
    publish(NEW);
    go('Otra');
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(ui.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('se vuelve a tocar en el menú: con conexión, se recarga ahí; sin conexión, el error de nuevo', async () => {
    publish(null);
    const { router } = open(() => Promise.reject(missing()), { other: async () => <h1>La otra</h1> });
    go('Panel');
    await error();
    const again = async () => {
      go('Otra');
      await ui.findByRole('heading', { name: 'La otra' });
      go('Panel');
    };
    await again();
    expect(await error()).toHaveTextContent('Revisá tu conexión');
    expect(reload).not.toHaveBeenCalled();

    publish(OLD);
    await again();
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(router.state.location.pathname).toBe('/panel');
    expect(ui.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('y de ahí a una que sí', async () => {
    open(() => Promise.reject(missing()), { at: '/panel', other: async () => <h1>La otra</h1> });
    await error();
    go('Otra');
    expect(await ui.findByRole('heading', { name: 'La otra' })).toBeInTheDocument();
    expect(ui.queryByRole('alert')).not.toBeInTheDocument();
  });
});
