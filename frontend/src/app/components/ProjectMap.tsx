// Mapa de Explorar: el chico (dentro de la pantalla) y el ampliado (un diálogo con filtro por categoría).
// Con los tokens y los componentes comunes (T10, §343). Lo que se dibuja ARRIBA del mapa (pines, punto del usuario)
// vive en `lib/mapTiles.ts` y no cambia con el tema, porque el mapa es claro en los dos.
import { useCallback, useEffect, useId, useMemo, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router';
import { ChevronLeft, ChevronRight, MapPin, Maximize2, Minus, Navigation, Plus, X } from 'lucide-react';
import { Project } from '../../lib/api';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Modal } from './Modal';
import { Button } from '../ui/Button';
import { useToast } from '../ui/UiProvider';
import { addBaseTiles, createPinIcon, createUserIcon, DEFAULT_CENTER } from '../../lib/mapTiles';
import { isRemote } from '../volunteering/isRemote';
import { FILTER_CATEGORIES } from '../volunteering/filterCategories';

const DEFAULT_ZOOM = 13;

// Todos los pines van en `ink` (DESIGN.md: sin colores por categoría; el azul y el verde son solo dinero y personas).
// Es un color fijo y no el token: el mapa es claro también en el tema oscuro.
const MAP_INK = '#0F1419';

// Lo que flota sobre el mapa: superficie con borde fino y la sombra de lo que flota.
const FLOATING = 'bg-surface text-ink border border-hairline shadow-[var(--elev-popover)]';
const ICON_BUTTON = 'w-11 h-11 flex-shrink-0 rounded-full inline-flex items-center justify-center';
const CONTROL = `${ICON_BUTTON} ${FLOATING} hover:bg-surface-soft active:scale-95 transition-transform disabled:opacity-50`;

// Hash FNV-1a de 32 bits: el mismo texto da siempre el mismo número.
function hashId(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

// Coordenadas del proyecto; si no tiene, un punto de respaldo alrededor del centro de Córdoba que sale de su id.
// Antes el respaldo buscaba palabras clave de la semilla en la ubicación ("centro" llevaba al microcentro
// cualquier "Centro vecinal…") y si no, usaba la posición en la lista: el pin saltaba de lugar al filtrar.
export function getProjectCoords(p: Project): { lat: number; lng: number } {
  if (p.latitude != null && p.longitude != null) {
    // Convertir antes de mirar NaN: Number.isNaN('abc') da false (el isNaN global convertía solo).
    const lat = Number(p.latitude), lng = Number(p.longitude);
    if (!Number.isNaN(lat) && !Number.isNaN(lng)) return { lat, lng };
  }

  const h = hashId(p.id || '');
  const angle = h % 360;
  const radius = 0.015 + (Math.floor(h / 360) % 25) / 1000;
  const rad = (angle * Math.PI) / 180;
  return {
    lat: DEFAULT_CENTER.lat + radius * Math.sin(rad),
    lng: DEFAULT_CENTER.lng + radius * Math.cos(rad),
  };
}

type Coords = { lat: number; lng: number };
type MappedProject = { project: Project; coords: Coords };

const mapProjects = (projects: Project[]): MappedProject[] =>
  projects.map(project => ({ project, coords: getProjectCoords(project) }));

// Encuadra todos los pines (D32): antes el mapa abría siempre en el centro de Córdoba con zoom 13 y un voluntariado
// lejos (Mar Chiquita, a ~170 km) contaba en la pastilla pero quedaba fuera de la vista. Nunca acerca más que antes.
function fitToProjects(map: L.Map, mappedProjects: MappedProject[]) {
  if (mappedProjects.length === 0) return;
  const bounds = L.latLngBounds(mappedProjects.map(({ coords }) => [coords.lat, coords.lng] as L.LatLngTuple));
  map.fitBounds(bounds, { padding: [40, 40], maxZoom: DEFAULT_ZOOM });
}

// Redibuja los pines y el punto del usuario. Común al mapa chico y al ampliado (antes copiado en los
// dos, REVISION S7): quita los marcadores anteriores y devuelve los nuevos para guardarlos en el ref.
// Lo único que difería es la duración del paneo al tocar un pin (`panDuration`).
function drawMarkers(
  map: L.Map,
  previous: L.Marker[],
  mappedProjects: MappedProject[],
  selectedId: string | undefined,
  userLocation: Coords | null,
  panDuration: number,
  onPick: (p: Project) => void,
): L.Marker[] {
  previous.forEach(m => m.remove());
  const markers: L.Marker[] = [];

  mappedProjects.forEach(({ project, coords }) => {
    // `title`: el pin es un botón para el teclado y el lector de pantalla; sin esto no tiene nombre.
    const marker = L.marker([coords.lat, coords.lng], {
      icon: createPinIcon(MAP_INK, selectedId === project.id), title: project.title,
    }).addTo(map);

    marker.on('click', () => {
      map.panTo([coords.lat, coords.lng], { animate: true, duration: panDuration });
      onPick(project);
    });

    markers.push(marker);
  });

  if (userLocation) {
    markers.push(L.marker([userLocation.lat, userLocation.lng], { icon: createUserIcon() }).addTo(map));
  }

  return markers;
}

// "Centrar en mi ubicación": el punto del usuario y el vuelo del mapa. Cada mapa tiene el suyo.
function useLocate(mapRef: RefObject<L.Map | null>) {
  const toast = useToast();
  const [userLocation, setUserLocation] = useState<Coords | null>(null);
  const [isLocating, setIsLocating] = useState(false);

  const locate = () => {
    if (!navigator.geolocation) {
      toast('Tu navegador no permite ubicarte en el mapa', { kind: 'error' });
      return;
    }
    setIsLocating(true);
    navigator.geolocation.getCurrentPosition(
      pos => {
        const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setUserLocation(coords);
        setIsLocating(false);
        mapRef.current?.flyTo([coords.lat, coords.lng], 14);
      },
      err => {
        setIsLocating(false);
        console.warn('No se pudo obtener ubicación:', err.message);
        mapRef.current?.flyTo([DEFAULT_CENTER.lat, DEFAULT_CENTER.lng], DEFAULT_ZOOM);
      },
      { timeout: 7000 },
    );
  };

  return { userLocation, isLocating, locate };
}

// Los botones que flotan arriba a la derecha. `onExpand` solo en el mapa chico, donde van de a dos por renglón:
// en una columna de cuatro, en un celular bajo la tarjeta del voluntariado elegido tapaba "Alejar".
function MapControls({ mapRef, isLocating, onLocate, onExpand }: {
  mapRef: RefObject<L.Map | null>; isLocating: boolean; onLocate: () => void; onExpand?: () => void;
}) {
  return (
    <div className={`absolute top-3 right-3 z-10 gap-2 ${onExpand ? 'grid grid-cols-2' : 'flex flex-col'}`}>
      {onExpand && (
        <button type="button" onClick={onExpand} aria-label="Abrir mapa ampliado" className={CONTROL}>
          <Maximize2 size={18} strokeWidth={1.75} aria-hidden="true" />
        </button>
      )}
      <button type="button" onClick={onLocate} disabled={isLocating} aria-label="Centrar en mi ubicación" className={CONTROL}>
        <Navigation size={18} strokeWidth={1.75} aria-hidden="true" className={isLocating ? 'animate-spin' : ''} />
      </button>
      <button type="button" onClick={() => mapRef.current?.zoomIn()} aria-label="Acercar" className={CONTROL}>
        <Plus size={18} strokeWidth={2} aria-hidden="true" />
      </button>
      <button type="button" onClick={() => mapRef.current?.zoomOut()} aria-label="Alejar" className={CONTROL}>
        <Minus size={18} strokeWidth={2} aria-hidden="true" />
      </button>
    </div>
  );
}

// La tarjeta del voluntariado elegido, abajo. Sin textos de relleno: si falta la ONG o el lugar, no va el renglón.
function SelectedCard({ project, onClose, onOpen }: { project: Project; onClose: () => void; onOpen: () => void }) {
  return (
    <div className={`absolute bottom-3 left-3 right-3 sm:left-auto sm:w-80 z-20 rounded-xl p-3 flex flex-col gap-2 ${FLOATING}`}>
      <div className="flex items-start gap-3">
        {project.image ? (
          <img src={project.image} alt="" className="w-12 h-12 rounded-lg object-cover flex-shrink-0" />
        ) : (
          <div aria-hidden="true" className="w-12 h-12 rounded-lg bg-surface-soft text-ink-muted flex items-center justify-center flex-shrink-0">
            <MapPin size={20} strokeWidth={1.75} />
          </div>
        )}
        <div className="min-w-0 flex-1 pt-0.5">
          <h3 className="text-[15px] font-semibold leading-snug line-clamp-2">{project.title}</h3>
          {project.ngo_name && <p className="text-[13px] text-ink-muted truncate">{project.ngo_name}</p>}
          {project.location && (
            <p className="flex items-center gap-1 text-[13px] text-ink-muted">
              <MapPin size={14} strokeWidth={1.75} aria-hidden="true" className="flex-shrink-0" />
              <span className="truncate">{project.location}</span>
            </p>
          )}
        </div>
        <button type="button" onClick={onClose} aria-label="Cerrar detalle"
          className={`${ICON_BUTTON} -mt-2 -mr-2 text-ink-soft hover:bg-surface-pressed`}>
          <X size={20} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>
      <Button block onClick={onOpen}>Ver voluntariado</Button>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// MAPA AMPLIADO (diálogo)
// ─────────────────────────────────────────────────────────────────────────────
interface ProjectMapModalProps {
  projects: Project[];
  initialSelectedProject?: Project | null;
  onClose: () => void;
  onSelectProject?: (p: Project) => void;
}

const chipClass = (pressed: boolean) =>
  `h-8 px-3 flex-shrink-0 rounded-full text-[13px] font-semibold whitespace-nowrap transition-colors active:scale-95 ${
    pressed ? 'bg-ink text-on-ink' : 'bg-surface-soft text-ink hover:bg-surface-pressed'
  }`;

function ProjectMapModal({
  projects,
  initialSelectedProject = null,
  onClose,
  onSelectProject,
}: ProjectMapModalProps) {
  const navigate = useNavigate();
  const modalMapContainerRef = useRef<HTMLDivElement | null>(null);
  const leafletMapRef = useRef<L.Map | null>(null);
  const leafletMarkersRef = useRef<L.Marker[]>([]);

  const [selectedProject, setSelectedProject] = useState<Project | null>(initialSelectedProject);
  const titleId = useId();
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const { userLocation, isLocating, locate } = useLocate(leafletMapRef);

  // Referencia y estado de scroll para la barra horizontal de categorías
  const filterScrollRef = useRef<HTMLDivElement | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const checkScroll = useCallback(() => {
    const el = filterScrollRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  const scrollFilters = (direction: 'left' | 'right') => {
    if (!filterScrollRef.current) return;
    const amount = direction === 'left' ? -220 : 220;
    filterScrollRef.current.scrollBy({ left: amount, behavior: 'smooth' });
    setTimeout(checkScroll, 250);
  };

  // Convertir el scroll vertical del mouse en scroll horizontal sobre las categorías
  useEffect(() => {
    const el = filterScrollRef.current;
    if (!el) return;

    checkScroll();

    const onWheel = (e: WheelEvent) => {
      if (e.deltaY !== 0) {
        e.preventDefault();
        el.scrollLeft += e.deltaY * 1.2;
        checkScroll();
      }
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('resize', checkScroll);
    const timer = setTimeout(checkScroll, 150);

    return () => {
      clearTimeout(timer);
      el.removeEventListener('wheel', onWheel);
      window.removeEventListener('resize', checkScroll);
    };
  }, [checkScroll]);

  const toggleCategory = (catName: string) => {
    setSelectedCategories(prev =>
      prev.includes(catName) ? prev.filter(c => c !== catName) : [...prev, catName]
    );
  };

  const clearCategories = () => {
    setSelectedCategories([]);
  };

  // Filtrado de proyectos por categorías seleccionadas (permite seleccionar múltiples)
  const filteredProjects = useMemo(() => {
    if (selectedCategories.length === 0) return projects;
    return projects.filter(p => p.category && selectedCategories.includes(p.category));
  }, [projects, selectedCategories]);

  // Conteo de proyectos por categoría
  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    projects.forEach(p => {
      if (p.category) {
        counts[p.category] = (counts[p.category] || 0) + 1;
      }
    });
    return counts;
  }, [projects]);

  // Proyectos mapeados para Leaflet
  const mappedProjects = useMemo(() => mapProjects(filteredProjects), [filteredProjects]);

  // Limpiar proyecto seleccionado si deja de coincidir con el filtro
  useEffect(() => {
    if (selectedProject && !filteredProjects.some(p => p.id === selectedProject.id)) {
      setSelectedProject(null);
    }
  }, [filteredProjects, selectedProject]);

  // Escape, foco y bloqueo del scroll: <Modal> (antes un listener propio en window).

  // Actualizar marcadores
  const updateMarkers = useCallback(() => {
    const map = leafletMapRef.current;
    if (!map) return;

    leafletMarkersRef.current = drawMarkers(
      map, leafletMarkersRef.current, mappedProjects, selectedProject?.id, userLocation, 0.4,
      project => {
        setSelectedProject(project);
        if (onSelectProject) onSelectProject(project);
      },
    );
  }, [mappedProjects, selectedProject, userLocation, onSelectProject]);

  // Inicializar Leaflet en el modal
  useEffect(() => {
    if (!modalMapContainerRef.current) return;

    const initialCenter = selectedProject
      ? getProjectCoords(selectedProject)
      : [DEFAULT_CENTER.lat, DEFAULT_CENTER.lng];

    const map = L.map(modalMapContainerRef.current, {
      center: initialCenter as L.LatLngExpression,
      zoom: selectedProject ? 14 : DEFAULT_ZOOM,
      zoomControl: false,
    });

    addBaseTiles(map);

    leafletMapRef.current = map;
    updateMarkers();

    // Invalidad tamaño múltiples veces para garantizar carga perfecta sin mosaicos grises
    const t1 = setTimeout(() => map.invalidateSize(), 50);
    const t2 = setTimeout(() => map.invalidateSize(), 200);

    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize();
    });
    if (modalMapContainerRef.current) {
      resizeObserver.observe(modalMapContainerRef.current);
    }

    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      resizeObserver.disconnect();
      map.remove();
      leafletMapRef.current = null;
    };
  }, []);

  // Sincronizar marcadores cuando cambian
  useEffect(() => {
    updateMarkers();
  }, [mappedProjects, updateMarkers]);

  // Encuadre (D32): al abrir sin un pin elegido, y cada vez que el filtro de categoría cambia la lista. Si se abrió
  // desde un pin elegido, la primera vez se respeta ese centro.
  const firstFit = useRef(true);
  useEffect(() => {
    const map = leafletMapRef.current;
    if (!map) return;
    const skip = firstFit.current && initialSelectedProject;
    firstFit.current = false;
    if (!skip) fitToProjects(map, mappedProjects);
  }, [mappedProjects]);

  const filtering = selectedCategories.length > 0;

  // Por encima de Leaflet con un portal a <body>; `z-50`, como las hojas: los avisos (`z-[60]`) quedan arriba.
  return createPortal(
    <Modal onClose={onClose} labelledBy={titleId}
      overlayClassName="fixed inset-0 z-50 bg-[var(--scrim)] flex items-center justify-center p-3 sm:p-6"
      className="relative w-full max-w-5xl h-[88dvh] bg-surface text-ink rounded-2xl border border-hairline shadow-[var(--elev-popover)] flex flex-col overflow-hidden"
    >
      <header className="flex-shrink-0 border-b border-hairline">
        <div className="flex items-center justify-between gap-2 pl-4 pr-1 pt-1">
          <div className="min-w-0">
            <h2 id={titleId} className="text-lg font-bold tracking-[-0.2px] truncate">Mapa de voluntariados</h2>
            <p className="text-[13px] text-ink-muted">
              {filtering ? `${filteredProjects.length} de ${projects.length} en el mapa` : `${projects.length} en el mapa`}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Cerrar" className={`${ICON_BUTTON} hover:bg-surface-pressed`}>
            <X size={22} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>

        {/* Filtro por categoría (se pueden elegir varias), en un renglón que se desliza */}
        <div className="flex items-center gap-1 px-1 pt-1 pb-2">
          {canScrollLeft && (
            <button type="button" onClick={() => scrollFilters('left')} aria-label="Categorías anteriores"
              className={`${ICON_BUTTON} hover:bg-surface-pressed`}>
              <ChevronLeft size={20} strokeWidth={1.75} aria-hidden="true" />
            </button>
          )}

          <div ref={filterScrollRef} onScroll={checkScroll}
            className="flex items-center gap-2 overflow-x-auto scroll-smooth px-3 py-1 min-w-0 flex-1"
            style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
          >
            <button type="button" aria-pressed={!filtering} onClick={clearCategories} className={chipClass(!filtering)}>
              Todos
            </button>
            {FILTER_CATEGORIES.map(name => {
              const pressed = selectedCategories.includes(name);
              const count = categoryCounts[name] || 0;
              return (
                <button type="button" key={name} aria-pressed={pressed} onClick={() => toggleCategory(name)} className={chipClass(pressed)}>
                  {name}{count > 0 && <span className={pressed ? 'font-normal' : 'font-normal text-ink-muted'}> ({count})</span>}
                </button>
              );
            })}
          </div>

          {canScrollRight && (
            <button type="button" onClick={() => scrollFilters('right')} aria-label="Más categorías"
              className={`${ICON_BUTTON} hover:bg-surface-pressed`}>
              <ChevronRight size={20} strokeWidth={1.75} aria-hidden="true" />
            </button>
          )}
        </div>
      </header>

      <div className="relative flex-1 w-full min-h-0 bg-surface-soft">
        <div ref={modalMapContainerRef} className="w-full h-full z-0" />

        <MapControls mapRef={leafletMapRef} isLocating={isLocating} onLocate={locate} />

        {filtering && filteredProjects.length === 0 && (
          <div className={`absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-20 w-[min(20rem,calc(100%-2rem))] rounded-xl p-4 text-center flex flex-col items-center gap-3 ${FLOATING}`}>
            <p className="text-[15px] font-semibold">No hay voluntariados en esas categorías</p>
            <Button variant="secondary" onClick={clearCategories}>Ver todos</Button>
          </div>
        )}

        {selectedProject && (
          <SelectedCard project={selectedProject} onClose={() => setSelectedProject(null)}
            onOpen={() => { onClose(); navigate(`/project/${selectedProject.id}`); }} />
        )}
      </div>
    </Modal>,
    document.body
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// MAPA CHICO (dentro de la pantalla)
// ─────────────────────────────────────────────────────────────────────────────
interface ProjectMapProps {
  projects: Project[];
  /** El alto lo pone quien lo usa; solo, mide 280 px. */
  className?: string;
  onSelectProject?: (p: Project) => void;
}

export function ProjectMap({ projects: allProjects, className = 'h-[280px]', onSelectProject }: ProjectMapProps) {
  const navigate = useNavigate();
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  // Solo los que tienen un lugar físico: un remoto no tiene dónde ir (D31). También vale para el mapa ampliado.
  const projects = useMemo(() => allProjects.filter(p => !isRemote(p)), [allProjects]);
  const remotes = allProjects.length - projects.length;

  const [selectedProject, setSelectedProject] = useState<Project | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);

  const leafletMapRef = useRef<L.Map | null>(null);
  const leafletMarkersRef = useRef<L.Marker[]>([]);
  const { userLocation, isLocating, locate } = useLocate(leafletMapRef);

  const mappedProjects = useMemo(() => mapProjects(projects), [projects]);

  const updateMarkers = useCallback(() => {
    const map = leafletMapRef.current;
    if (!map) return;

    leafletMarkersRef.current = drawMarkers(
      map, leafletMarkersRef.current, mappedProjects, selectedProject?.id, userLocation, 0.5,
      project => {
        setSelectedProject(project);
        if (onSelectProject) onSelectProject(project);
      },
    );
  }, [mappedProjects, selectedProject, userLocation, onSelectProject]);

  useEffect(() => {
    if (!mapContainerRef.current) return;

    if (leafletMapRef.current) {
      leafletMapRef.current.remove();
      leafletMapRef.current = null;
    }

    const map = L.map(mapContainerRef.current, {
      center: [DEFAULT_CENTER.lat, DEFAULT_CENTER.lng],
      zoom: DEFAULT_ZOOM,
      zoomControl: false,
    });

    addBaseTiles(map);

    leafletMapRef.current = map;
    updateMarkers();

    const timer = setTimeout(() => {
      if (leafletMapRef.current) {
        leafletMapRef.current.invalidateSize();
      }
    }, 150);

    // El alto puede cambiar sin que cambie la ventana (en Explorar el mapa llena lo que deja la cabecera, que crece
    // con los filtros elegidos): Leaflet solo mira la ventana.
    const resizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => map.invalidateSize());
    resizeObserver?.observe(mapContainerRef.current);

    return () => {
      clearTimeout(timer);
      resizeObserver?.disconnect();
      if (leafletMapRef.current) {
        leafletMapRef.current.remove();
        leafletMapRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    updateMarkers();
  }, [mappedProjects, updateMarkers]);

  // Encuadre (D32): al abrir y cada vez que cambia la lista (filtros de Explorar); tocar un pin no reencuadra.
  useEffect(() => {
    if (leafletMapRef.current) fitToProjects(leafletMapRef.current, mappedProjects);
  }, [mappedProjects]);

  return (
    <>
      <div className={`relative w-full overflow-hidden rounded-xl border border-hairline bg-surface-soft ${className}`}>
        {/* `absolute inset-0` y no `h-full`: el alto puede venir de `flex-1`, que no es un alto para los porcentajes. */}
        <div ref={mapContainerRef} className="absolute inset-0 z-0" />

        {/* Cuántos hay. Los remotos no tienen lugar: se cuentan aparte, para que el número cierre con el de los filtros. */}
        <p className={`absolute top-3 left-3 z-10 h-8 px-3 rounded-full inline-flex items-center text-[13px] font-semibold ${FLOATING}`}>
          {`${projects.length} en el mapa`}{remotes > 0 && ` · ${remotes} ${remotes === 1 ? 'remoto' : 'remotos'}`}
        </p>

        <MapControls mapRef={leafletMapRef} isLocating={isLocating} onLocate={locate} onExpand={() => setIsModalOpen(true)} />

        {selectedProject && (
          <SelectedCard project={selectedProject} onClose={() => setSelectedProject(null)}
            onOpen={() => navigate(`/project/${selectedProject.id}`)} />
        )}
      </div>

      {isModalOpen && (
        <ProjectMapModal
          projects={projects}
          initialSelectedProject={selectedProject}
          onClose={() => setIsModalOpen(false)}
          onSelectProject={onSelectProject}
        />
      )}
    </>
  );
}
