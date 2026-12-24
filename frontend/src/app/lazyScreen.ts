import type { ReactElement } from 'react';
import { ScreenError } from './components/ScreenError';
import { ScreenSkeleton } from './components/ScreenSkeleton';

/**
 * Una pantalla que se baja recién al abrirla, para una ruta. Mientras llega queda la anterior (lo avisa `RouteProgress`) o, al
 * entrar directo, el esqueleto. Si no llega, el error ocupa su lugar y no el de toda la página.
 *
 * Es el `lazy` de la ruta y no `React.lazy`: el archivo se pide apenas arranca la app, sin esperar a que se dibuje el armazón
 * ni a que se verifique la sesión.
 */
export const screen = (load: () => Promise<ReactElement>) => ({
  lazy: async () => ({ element: await load() }),
  HydrateFallback: ScreenSkeleton,
  ErrorBoundary: ScreenError,
});
