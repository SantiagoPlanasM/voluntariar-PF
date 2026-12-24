// src/app/components/ExploreMap.tsx — el mapa de Explorar, que se baja recién al abrirlo: Leaflet pesa más que el resto de la
// pantalla. Si no llega, el error queda en su lugar y lo buscado y los filtros siguen como estaban.
import { useEffect, useState } from 'react';
import type { Project } from '../../lib/api';
import { reloadForNewVersion } from '../../lib/siteVersion';
import { InlineError } from './LoadError';
import type { ProjectMap } from './ProjectMap';

type MapComponent = typeof ProjectMap;
const loadMap = (): Promise<MapComponent> => import('./ProjectMap').then(m => m.ProjectMap);

// Llena lo que deja la cabecera. 280 px de mínimo: lo que ocupan los controles de arriba más la tarjeta de abajo.
const SIZE = 'flex-1 min-h-[280px]';

/** `load` se reemplaza en los tests. */
export function ExploreMap({ projects, load = loadMap }: { projects: Project[]; load?: () => Promise<MapComponent> }) {
  const [Loaded, setLoaded] = useState<MapComponent | null>(null);
  const [failed, setFailed] = useState(false);

  const request = () => {
    setFailed(false);
    load().then(component => setLoaded(() => component), () => setFailed(true));
  };
  useEffect(request, []);

  // Después de un deploy ese archivo ya no existe, y volver a pedirlo no sirve.
  const retry = async () => { if (!(await reloadForNewVersion())) request(); };

  if (failed) return <InlineError message="No pudimos cargar el mapa. Revisá tu conexión." onRetry={() => { void retry(); }} />;
  if (!Loaded) return <div role="status" aria-label="Cargando el mapa" className={`${SIZE} rounded-xl skeleton`} />;
  return <Loaded projects={projects} className={SIZE} />;
}
