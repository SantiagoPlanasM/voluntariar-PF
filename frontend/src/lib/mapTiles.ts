// src/lib/mapTiles.ts — lo común a todos los mapas (Explorar, mapa ampliado y el selector de ubicación del alta):
// el fondo, el centro por defecto y el pin.
//
// Antes los mosaicos salían de los servidores internos de Google (mt0..3.google.com/vt), sin clave y con la
// atribución apagada: sus condiciones no lo permiten. Ahora son los de OpenStreetMap: gratis y sin clave, piden la
// atribución visible y un uso moderado (sirve para un proyecto así; con mucho tráfico habría que usar un proveedor).
// CARTO se probó primero y no sirve: sin clave sus mosaicos salen con la marca "API KEY REQUIRED".
import L from 'leaflet';

export const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
export const TILE_ATTRIBUTION = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';

// Coordenadas base de Córdoba Capital
export const DEFAULT_CENTER = { lat: -31.4201, lng: -64.1888 };

// Lo que se ve mientras cargan los mosaicos: un gris claro como el del mapa. No sale de los tokens porque los
// mosaicos son claros también en el tema oscuro (lo mismo vale para los pines, más abajo).
export const MAP_BACKGROUND = '#f1f3f4';

export function addBaseTiles(map: L.Map) {
  // Fondo y tipografía del contenedor: la hoja de Leaflet pone gris `#ddd` y Helvetica. Antes lo pisaba un
  // `<style>` con `!important` repetido en cada mapa.
  const el = map.getContainer();
  el.style.backgroundColor = MAP_BACKGROUND;
  el.style.fontFamily = 'inherit';
  return L.tileLayer(TILE_URL, { maxZoom: 19, attribution: TILE_ATTRIBUTION }).addTo(map);
}

/** El punto de "mi ubicación": tinta con borde blanco y un pulso alrededor. */
export function createUserIcon() {
  const html = `
    <div class="relative flex items-center justify-center">
      <div class="w-4 h-4 bg-[#0F1419] rounded-full border-2 border-white shadow-md z-10"></div>
      <div class="absolute w-8 h-8 bg-[#0F1419] rounded-full opacity-25 animate-ping"></div>
    </div>
  `;
  return L.divIcon({ html, className: 'user-loc-pin', iconSize: [16, 16], iconAnchor: [8, 8] });
}

export function createPinIcon(bg: string, isSelected: boolean) {
  const html = `
    <div class="group relative cursor-pointer transform transition-transform duration-200 ${isSelected ? 'scale-125 z-50' : 'hover:scale-110'}">
      <div style="background-color: ${bg}; border-color: #ffffff;"
           class="w-8 h-8 rounded-full flex items-center justify-center shadow-lg border-2 text-white">
        <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"></path>
          <circle cx="12" cy="10" r="3"></circle>
        </svg>
      </div>
      <div style="border-top-color: ${bg};"
           class="w-0 h-0 border-l-[5px] border-l-transparent border-r-[5px] border-r-transparent border-t-[6px] mx-auto -mt-[1px]"></div>
    </div>
  `;
  return L.divIcon({
    html,
    className: 'custom-map-pin',
    iconSize: [32, 38],
    iconAnchor: [16, 38],
  });
}
