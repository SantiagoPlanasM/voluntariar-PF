// Avisa que la pantalla que se tocó se está bajando (app/lazyScreen.ts). Mientras llega queda la anterior, entera: sin esto, con
// una conexión lenta el toque parece no haber hecho nada.
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { RouterProviderProps } from 'react-router';

/** Con una conexión buena la pantalla llega antes, y una barra que se prende y se apaga distrae más de lo que informa. */
const WAIT_MS = 200;

export function RouteProgress({ router }: Pick<RouterProviderProps, 'router'>) {
  const loading = useSyncExternalStore(router.subscribe, () => router.state.navigation.state !== 'idle');
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!loading) return;
    const timer = setTimeout(() => setLate(true), WAIT_MS);
    return () => { clearTimeout(timer); setLate(false); };
  }, [loading]);

  return (
    <div role="status" className="fixed z-[65] inset-x-0 top-0 pointer-events-none">
      {loading && late && (
        <>
          <span className="sr-only">Cargando la pantalla</span>
          <div aria-hidden="true" className="h-[3px] bg-ink animate-advance" />
        </>
      )}
    </div>
  );
}
