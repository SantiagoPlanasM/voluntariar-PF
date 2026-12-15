// "En este dispositivo" (Configuración, §365): instalar la app y activar las notificaciones push. Son de este celular o
// navegador, no de la cuenta. Lo que no se puede hacer acá no se muestra; si no queda nada, no hay sección.
import { useEffect, useState } from 'react';
import { userMessage } from '../../lib/format';
import { APP_NAME } from '../../pwa/brand';
import { promptInstall, useInstall } from '../../pwa/install';
import { disablePush, enablePush, getPushState, type PushState } from '../../pwa/push';

const ROW = 'min-h-[52px] px-4 py-2 flex items-center justify-between gap-3 text-[15px]';

const HELP: Record<Exclude<PushState, 'unavailable'>, string> = {
  'needs-install': 'Para recibirlas en el iPhone, primero instalá la app.',
  denied: 'Están bloqueadas. Habilitalas en los permisos del sitio o de la app.',
  off: 'Te avisamos aunque la app esté cerrada.',
  on: 'Te avisamos aunque la app esté cerrada.',
};

export function DeviceSection() {
  const install = useInstall();
  const [push, setPush] = useState<PushState>('unavailable');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    // Sin conexión o con el servidor caído no se sabe si hay push: no se ofrece.
    getPushState().then(s => { if (alive) setPush(s); }).catch(() => {});
    return () => { alive = false; };
  }, []);

  const toggle = async () => {
    setBusy(true);
    setError('');
    try {
      if (push === 'on') {
        await disablePush();
        setPush('off');
      } else {
        setPush(await enablePush());
      }
    } catch (e) {
      setError(userMessage(e, 'No pudimos cambiar las notificaciones. Revisá tu conexión y probá de nuevo.'));
      setPush('off');   // en los dos casos, si algo falla el dispositivo queda sin suscripción (pwa/push.ts)
    } finally {
      setBusy(false);
    }
  };

  const activating = busy && push === 'off';
  const canInstall = install === 'ready' || install === 'ios';
  if (!canInstall && push === 'unavailable') return null;

  return (
    <section aria-label="En este dispositivo" className="flex flex-col gap-2">
      <h2 className="px-1 text-xs font-semibold text-ink-soft">En este dispositivo</h2>
      <div className="rounded-xl bg-surface border border-hairline overflow-hidden divide-y divide-hairline">
        {install === 'ready' && (
          <button type="button" onClick={() => void promptInstall()} className={`${ROW} w-full text-left hover:bg-surface-soft`}>Instalar {APP_NAME}</button>
        )}
        {install === 'ios' && (
          <div className={ROW}>
            <div>
              <p>Instalar {APP_NAME}</p>
              <p className="text-[13px] text-ink-muted">En Safari, tocá Compartir y después "Agregar a inicio".</p>
            </div>
          </div>
        )}
        {push !== 'unavailable' && (
          <div className={ROW}>
            <div>
              <p id="push-label">Notificaciones</p>
              {!activating && <p id="push-help" className="text-[13px] text-ink-muted">{HELP[push]}</p>}
              <p role="status" className="text-[13px] text-ink-muted">{activating ? 'Activando… La primera vez puede tardar.' : ''}</p>
            </div>
            {(push === 'on' || push === 'off') && (
              <button type="button" role="switch" aria-checked={push === 'on'} aria-labelledby="push-label" aria-describedby="push-help"
                disabled={busy} onClick={() => void toggle()} className="w-14 h-11 flex-shrink-0 flex items-center justify-center disabled:opacity-40">
                <span className={`w-12 h-7 p-0.5 rounded-full flex items-center transition-colors ${push === 'on' ? 'bg-ink justify-end' : 'bg-ink-muted justify-start'}`}>
                  <span className="w-6 h-6 rounded-full bg-surface" />
                </span>
              </button>
            )}
          </div>
        )}
      </div>
      {error && <p role="alert" className="px-1 text-[13px] font-medium text-critical">{error}</p>}
    </section>
  );
}
