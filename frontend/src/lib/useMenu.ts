// src/lib/useMenu.ts — lo que se abre al tocar un botón y queda flotando: el menú de los tres puntos y, con la barra lateral de solo
// íconos, el panel de cada grupo. Se cierra con un toque afuera, con Escape o al seguir de largo con Tab.
import { useEffect, useRef } from 'react';

const focusButton = (box: HTMLElement | null) => box?.querySelector<HTMLElement>('[aria-expanded]')?.focus();

/** `box` envuelve al botón (el que lleva `aria-expanded`) y a lo que abre. `close` cierra y le devuelve el foco al botón: es para la
 *  opción que abre un diálogo, porque al cerrarlo el foco vuelve a donde estaba y la opción ya no existe. */
export function useMenu(open: boolean, onClose: () => void) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const inside = (target: EventTarget | null) => !!box.current?.contains(target as Node);
    // `pointerup` y no `mousedown`: el iPhone no manda eventos de mouse al tocar donde no hay ningún control, y correr la página con el
    // dedo, que termina en `pointercancel`, no es tocar afuera.
    const onUp = (e: PointerEvent) => { if (!inside(e.target)) onClose(); };
    // En la captura y sin dejarlo seguir: adentro de un diálogo, el mismo Escape cerraría las dos cosas.
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); focusButton(box.current); } };
    // Solo si el foco va a otro lado conocido: sin `relatedTarget` (Safari al tocar un link) cerrar perdería el clic.
    const onOut = (e: FocusEvent) => { if (e.relatedTarget && inside(e.target) && !inside(e.relatedTarget)) onClose(); };
    document.addEventListener('pointerup', onUp);
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('focusout', onOut);
    return () => {
      document.removeEventListener('pointerup', onUp);
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('focusout', onOut);
    };
  }, [open, onClose]);
  return { box, close: () => { onClose(); focusButton(box.current); } };
}
