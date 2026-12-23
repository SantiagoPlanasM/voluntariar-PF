// src/lib/useLiveRefresh.ts — que la pantalla no contradiga al menú: con el mismo aviso en vivo que mueve los números del menú,
// vuelve a pedir lo que está a la vista.
import { useEffect, useRef } from 'react';
import { useChatOptional } from './ChatContext';

/** Llama a `refresh` con cada aviso nuevo. `ready`: la primera carga ya terminó. Al abrir la app, la conexión en vivo cuenta como
 *  un aviso: pedir otra vez en ese momento descartaría la respuesta que está por llegar. Se pide apenas termina. */
export function useLiveRefresh(ready: boolean, refresh: () => void) {
  const tick = useChatOptional()?.notificationTick ?? 0;
  const seen = useRef(tick);
  const latest = useRef(refresh);
  useEffect(() => { latest.current = refresh; });
  useEffect(() => {
    if (!ready || tick === seen.current) return;
    seen.current = tick;
    latest.current();
  }, [ready, tick]);
}
