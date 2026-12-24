// src/app/components/ScreenError.tsx — cuando una pantalla no se pudo abrir.
//
// Casi siempre es su archivo, que no llegó: sin conexión o, en una pestaña que quedó abierta durante un deploy, porque ya no
// existe. En ese caso la página se recarga sola. Acá no se pierde nada: la pantalla anterior ya se cerró, con lo que tuviera
// escrito, cuando la persona tocó el enlace. Por eso no se usa el aviso general de Vite (`vite:preloadError`): también salta por
// una pieza de la pantalla que se está usando, como el mapa.
import { useEffect, useState } from 'react';
import { useRouteError } from 'react-router';
import { reloadForNewVersion, siteResponds } from '../../lib/siteVersion';
import { LoadError } from './LoadError';
import { ScreenSkeleton } from './ScreenSkeleton';

export function ScreenError() {
  const error = useRouteError();
  // El error que una recarga sola no arregla. Con otra pantalla que falla, `error` es otro y se vuelve a mirar.
  const [shown, setShown] = useState<unknown>(null);

  useEffect(() => {
    void reloadForNewVersion().then(reloading => { if (!reloading) setShown(error); });
  }, [error]);

  // Recargar sin conexión cambiaría la app por la página de error del navegador.
  const retry = async () => {
    setShown(null);
    if (await siteResponds()) window.location.reload();
    else setShown(error);
  };

  if (shown !== error) return <ScreenSkeleton />;
  return <LoadError message="No pudimos abrir esta pantalla. Revisá tu conexión y probá de nuevo." onRetry={() => { void retry(); }} home="/" />;
}
