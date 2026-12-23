// Avisos de la app instalable (§365): "Sin conexión" y "Hay una versión nueva". Van abajo, como los avisos de
// UiProvider; quedan hasta que cambia la situación. El de conexión no tapa los toques a lo que hay detrás.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { WifiOff, X } from 'lucide-react';
import { applyUpdate, hasUpdate, onUpdate } from '../../pwa/registerSw';

function useOnline() {
  const [online, setOnline] = useState(() => navigator.onLine !== false);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);
  return online;
}

const PILL = 'max-w-md w-fit rounded-xl bg-ink text-on-ink text-[13px] leading-snug shadow-lg flex items-center animate-riseIn';

export function PwaNotices() {
  const online = useOnline();
  const update = useSyncExternalStore(onUpdate, hasUpdate);
  const [later, setLater] = useState(false);

  return (
    <div aria-live="polite" className="print:hidden fixed z-[65] inset-x-0 bottom-[calc(72px+env(safe-area-inset-bottom,0px))] md:bottom-6 flex flex-col items-center gap-2 px-4 pointer-events-none">
      {!online && (
        <p className={`${PILL} px-4 py-3 gap-2`}>
          <WifiOff size={16} strokeWidth={1.75} aria-hidden="true" className="flex-shrink-0" />
          Sin conexión. Algunas cosas no se van a cargar hasta que vuelva.
        </p>
      )}
      {online && update && !later && (
        <div className={`${PILL} pl-4 gap-3 pointer-events-auto`}>
          <span>Hay una versión nueva.</span>
          <button type="button" onClick={applyUpdate} className="min-h-[44px] font-bold underline underline-offset-2">Actualizar</button>
          <button type="button" aria-label="Más tarde" onClick={() => setLater(true)} className="w-11 h-11 flex-shrink-0 flex items-center justify-center">
            <X size={18} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}
