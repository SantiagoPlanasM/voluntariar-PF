// Las categorías que se ofrecen para filtrar: la hoja de filtros de Explorar y el mapa ampliado.
// No es la misma lista que la del formulario de alta (`CATEGORIES` de `projectForm.ts`): acá está "Construcción"
// y faltan "Arte y Cultura" y "Deportes". Ya era así cuando la lista vivía en el mapa (`CATEGORY_COLORS`).
export const FILTER_CATEGORIES = [
  'Medio Ambiente', 'Alimentación', 'Educación', 'Animales', 'Salud', 'Construcción', 'Tecnología',
] as const;
