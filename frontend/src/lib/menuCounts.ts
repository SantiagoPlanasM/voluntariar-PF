// src/lib/menuCounts.ts — los números del menú (AppShell) se piden al cambiar de pantalla y con cada aviso en vivo. Lo que la
// persona hace sin moverse de la pantalla no dispara ninguno de los dos: para eso está `recount`, que lo usa lib/api.ts.
import { useSyncExternalStore } from 'react';

let changes = 0;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

/** Sube cada vez que cambió algo que el menú cuenta. */
export const useMenuChanges = () => useSyncExternalStore(subscribe, () => changes);

/** Envuelve un pedido que cambia algo que el menú cuenta: si sale bien, el menú vuelve a pedir sus números. */
export async function recount<T>(request: Promise<T>): Promise<T> {
  const result = await request;
  changes += 1;
  listeners.forEach(fn => fn());
  return result;
}
