/** Una pantalla que todavía no llegó. No se sabe cuál es: tiene la forma de un panel cualquiera (título y dos bloques), y no
 *  un spinner a pantalla completa (DESIGN.md → Estados). */
export function ScreenSkeleton({ label = 'Cargando la pantalla' }: { label?: string }) {
  return (
    <div role="status" aria-label={label} className="min-h-screen bg-canvas-soft">
      <div aria-hidden="true" className="w-full max-w-[640px] mx-auto p-4 md:pt-8 flex flex-col gap-4">
        <div className="h-8 w-48 rounded skeleton" /><div className="h-24 rounded-xl skeleton" /><div className="h-64 rounded-xl skeleton" />
      </div>
    </div>
  );
}
