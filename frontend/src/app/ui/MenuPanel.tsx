// src/app/ui/MenuPanel.tsx — lo que se abre debajo de los tres puntos. Cuándo se cierra lo resuelve `lib/useMenu.ts`.
import type { ReactNode } from 'react';

// En una fila de abajo de todo se abría tapado por la barra del celular: al aparecer, se trae a la vista.
const bringIntoView = (el: HTMLElement | null) => { el?.scrollIntoView?.({ block: 'nearest' }); };

/** `className`: el ancho y la distancia al borde derecho. Va adentro de un contenedor `relative`, con el botón. */
export function MenuPanel({ className, children }: { className: string; children: ReactNode }) {
  return (
    <div ref={bringIntoView}
      className={`absolute top-11 z-10 p-1.5 rounded-xl bg-surface border border-hairline shadow-[var(--elev-popover)] scroll-mb-[calc(64px+env(safe-area-inset-bottom,0px))] md:scroll-mb-4 ${className}`}>
      {children}
    </div>
  );
}
