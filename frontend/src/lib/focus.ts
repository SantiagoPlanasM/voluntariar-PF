// src/lib/focus.ts — a dónde va el foco cuando la acción se lleva el botón que se tocó.

/** El foco se pierde con un botón que se deshabilita o se va: lo pone en `el`. A quien ya está en otro lado no lo mueve. */
export function recoverFocus(el: HTMLElement | null) {
  if (!document.activeElement || document.activeElement === document.body) el?.focus({ preventScroll: true });
}
