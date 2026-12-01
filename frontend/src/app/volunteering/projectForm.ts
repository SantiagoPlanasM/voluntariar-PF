// La lógica del formulario de alta y edición de voluntariados (CreateVoluntariado.tsx), sin la pantalla. Sacada en
// §298 para bajar la complejidad del componente (PLAN_CIERRE §2) y poder probarla aislada; el comportamiento es el mismo.
import type { MoneyUse, ProjectDetail, ProjectInput } from '../../lib/api';

export const CATEGORIES = ['Medio Ambiente', 'Educación', 'Salud', 'Animales', 'Alimentación', 'Tecnología', 'Arte y Cultura', 'Deportes'];
const ROLE_RE = /^[a-zA-ZáéíóúÁÉÍÓÚñÑüÜ\s\-/]{2,40}$/;
const REQ_RE  = /^.{3,100}$/;

export type Form = {
  title: string; description: string; full_description: string; category: string; location: string;
  modality: 'presencial' | 'remoto' | 'hibrido'; type: 'fugaz' | 'sostenido';
  duration: string; hours_per_week: string; volunteers_needed: string; funding_goal: string; cost_per_person: string;
  /** §315: "AAAA-MM-DD" y "HH:MM" de los <input type="date|time">; "" = sin dato. */
  start_date: string; end_date: string; start_time: string; end_time: string;
  /** §360: "Recibir postulaciones aunque esté completo". */
  accepts_when_full: boolean;
};
/** Un rol del formulario (§360): los lugares como texto, tal cual el campo. */
export type RoleDraft = { name: string; slots: string };
/** El tope de cupos del backend (MAX_CUPOS de routes/projects.js). */
export const MAX_SLOTS = 100000;
export type Coords = { lat: number; lng: number } | null;

export const EMPTY_FORM: Form = {
  title: '', description: '', full_description: '',
  category: 'Medio Ambiente', location: '',
  modality: 'presencial', type: 'fugaz',
  duration: '', hours_per_week: '',
  volunteers_needed: '', funding_goal: '', cost_per_person: '',
  start_date: '', end_date: '', start_time: '', end_time: '',
  accepts_when_full: false,
};

/** La suma de los lugares de los roles (lo que no es número cuenta 0). Con roles, es el total (§360). */
export const totalSlots = (roles: RoleDraft[]) => roles.reduce((s, r) => s + (Number.parseInt(r.slots) || 0), 0);

// Lo que se manda al backend, igual para crear y para editar. Al editar, "sin valor" es null (el PUT es parcial:
// un campo que no viene se conserva, así que para borrar la descripción completa o el lugar hay que mandar null).
// `moneyUses` (§359) va siempre entero: el backend reemplaza la lista con la que llega.
export function toBody(form: Form, roles: RoleDraft[], requirements: string[], coords: Coords, editing: boolean,
  moneyUses: MoneyUse[] = []): ProjectInput {
  const none = editing ? null : undefined;
  return {
    title: form.title.trim(),
    description: form.description.trim(),
    full_description: form.full_description.trim() || (none as undefined),
    category: form.category,
    location: form.modality === 'remoto' && !form.location.trim() ? 'Remoto' : form.location.trim(),
    modality: form.modality,
    // Remoto no tiene lugar: si había un punto marcado antes de cambiar la modalidad, no se manda.
    latitude: form.modality !== 'remoto' && coords ? coords.lat : none,
    longitude: form.modality !== 'remoto' && coords ? coords.lng : none,
    type: form.type,
    duration: form.type === 'fugaz' ? form.duration.trim() : undefined,
    hours_per_week: form.type === 'sostenido' ? Number.parseInt(form.hours_per_week) : undefined,
    // §360: con roles, el total es la suma de sus lugares (el backend la calcula igual).
    volunteers_needed: roles.length ? totalSlots(roles) : Number.parseInt(form.volunteers_needed),
    funding_goal: Number.parseFloat(form.funding_goal) || 0,
    cost_per_person: Number.parseFloat(form.cost_per_person) || 0,
    roles_needed: roles.map((r) => ({ name: r.name, slots: Number.parseInt(r.slots) })),
    accepts_when_full: form.accepts_when_full,
    requirements,
    money_uses: moneyUses,
    // §315: cuándo. Lo vacío no se manda al crear y va null al editar (para poder borrarlo).
    start_date: form.start_date || (none as undefined),
    end_date: form.end_date || (none as undefined),
    start_time: form.start_time || (none as undefined),
    end_time: form.end_time || (none as undefined),
  };
}

// El formulario precargado con un voluntariado ya publicado (editar, §255).
export function fromProject(p: ProjectDetail): { form: Form; roles: RoleDraft[]; requirements: string[]; coords: Coords; moneyUses: MoneyUse[] } {
  const num = (n: number | null | undefined) => (n ? String(n) : '');
  return {
    form: {
      title: p.title ?? '', description: p.description ?? '', full_description: p.full_description ?? '',
      category: p.category ?? '', location: p.location ?? '',
      modality: p.modality ?? 'presencial', type: p.type,
      duration: p.duration ?? '', hours_per_week: num(p.hours_per_week),
      volunteers_needed: num(p.volunteers_needed), funding_goal: num(p.funding_goal), cost_per_person: num(p.cost_per_person),
      start_date: p.start_date ?? '', end_date: p.end_date ?? '', start_time: p.start_time ?? '', end_time: p.end_time ?? '',
      accepts_when_full: p.accepts_when_full ?? false,
    },
    // §360: los lugares de cada rol; si no vinieran (solo los nombres), 1 lugar cada uno.
    roles: p.roles?.map((r) => ({ name: r.name, slots: String(r.slots) }))
      ?? (p.roles_needed ?? []).map((name) => ({ name, slots: '1' })),
    requirements: p.requirements ?? [],
    coords: p.latitude != null && p.longitude != null ? { lat: Number(p.latitude), lng: Number(p.longitude) } : null,
    moneyUses: p.money_uses ?? [],
  };
}

// Solo los campos que cambiaron respecto de lo que se cargó (para no reescribir lo que la ONG no tocó).
export function changedFields(body: ProjectInput, initial: ProjectInput): ProjectInput {
  return Object.fromEntries(
    Object.entries(body).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(initial[k as keyof ProjectInput])),
  ) as ProjectInput;
}

function validateBasics(form: Form, e: Record<string, string>) {
  // Topes iguales a los del backend (§143); maxLength los impone al escribir, esto cubre lo pegado (§145).
  const title = form.title.trim();
  if (title.length < 3) e.title = 'Mínimo 3 caracteres';
  else if (title.length > 80) e.title = 'Máximo 80 caracteres';
  const description = form.description.trim();
  if (description.length < 10) e.description = 'Mínimo 10 caracteres';
  else if (description.length > 1000) e.description = 'Máximo 1000 caracteres';
}

const isPositiveInt = (s: string) => { const n = Number.parseInt(s); return Boolean(s) && !Number.isNaN(n) && n >= 1; };

function validateDetails(form: Form, coords: Coords, e: Record<string, string>) {
  if (form.modality !== 'remoto' && !form.location.trim())
    e.location = 'Obligatorio. Indicá la dirección o sede del voluntariado';
  // Presencial sin pin no aparece en el mapa de Explorar (§260); el híbrido puede no tener un único lugar.
  if (form.modality === 'presencial' && !coords)
    e.coords = 'Marcá el lugar en el mapa: buscá la dirección o tocá el mapa';
  if (form.type === 'fugaz' && !form.duration.trim())
    e.duration = 'Indicá la duración del evento';
  if (form.type === 'sostenido' && !isPositiveInt(form.hours_per_week))
    e.hours_per_week = 'Ingresá horas por semana (mín. 1)';
  validateSchedule(form, e);
}

function validatePeople(form: Form, roles: RoleDraft[], e: Record<string, string>) {
  // §360: con roles, el total es la suma de sus lugares: se valida cada rol y no el total.
  if (roles.length) {
    if (roles.some((r) => !isPositiveInt(r.slots) || Number.parseInt(r.slots) > MAX_SLOTS))
      e.role_slots = `Cada rol necesita de 1 a ${MAX_SLOTS} lugares`;
  } else if (!isPositiveInt(form.volunteers_needed)) {
    e.volunteers_needed = '¿Cuántos voluntarios necesitás?';
  }
}

// §315: las mismas reglas que el backend (routes/projects.js, scheduleError). Las fechas "AAAA-MM-DD" y las horas
// "HH:MM" se comparan como texto: el orden es el mismo.
function validateSchedule({ start_date: sd, end_date: ed, start_time: st, end_time: et }: Form, e: Record<string, string>) {
  if (ed && !sd) e.end_date = 'Primero elegí la fecha de inicio';
  else if (ed && ed < sd) e.end_date = 'No puede ser anterior a la fecha de inicio';
  if ((st || et) && !sd) e.start_time = 'Elegí también la fecha de inicio';
  else if (et && !st) e.end_time = 'Primero elegí la hora de inicio';
  else if (et && (!ed || ed === sd) && et <= st) e.end_time = 'Tiene que ser después de la hora de inicio';
}

/** Los pasos del alta (DESIGN.md → Crear un voluntariado, T8). */
export const STEP_TITLES = ['Lo básico', 'Cuándo y dónde', 'Personas', 'Dinero', 'Revisar'] as const;

/** Los errores del paso (1: lo básico; 2: cuándo y dónde; 3: personas, con los roles; 4 y 5: nada), por campo. */
export function validateStep(step: number, form: Form, coords: Coords, roles: RoleDraft[] = []): Record<string, string> {
  const e: Record<string, string> = {};
  if (step === 1) validateBasics(form, e);
  if (step === 2) validateDetails(form, coords, e);
  if (step === 3) validatePeople(form, roles, e);
  return e;
}

/** El error de un rol nuevo ('' si se puede agregar). */
export function roleError(value: string, roles: string[]): string {
  const val = value.trim();
  if (!val) return 'Escribí un rol';
  if (!ROLE_RE.test(val)) return 'Solo letras, mínimo 2 caracteres';
  if (roles.includes(val)) return 'Ya está en la lista';
  return '';
}

/** §359: hasta 10 destinos del dinero, con concepto de 2 a 80 caracteres (los límites de routes/projects.js). */
export const MAX_MONEY_USES = 10;
const CONCEPT_MIN = 2;
const CONCEPT_MAX = 80;

/** El error de un destino del dinero nuevo ('' si se puede agregar). `amount` es el texto del campo. */
export function moneyUseError(concept: string, amount: string, uses: MoneyUse[]): string {
  if (uses.length >= MAX_MONEY_USES) return `Podés cargar hasta ${MAX_MONEY_USES} destinos`;
  const c = concept.trim();
  if (!c) return 'Escribí en qué se usa';
  if (c.length < CONCEPT_MIN) return `El concepto tiene que tener al menos ${CONCEPT_MIN} caracteres`;
  if (c.length > CONCEPT_MAX) return `El concepto puede tener hasta ${CONCEPT_MAX} caracteres`;
  const n = Number(amount);   // vacío o espacios: 0, que no pasa el > 0
  if (!Number.isFinite(n) || n <= 0) return 'Poné un monto mayor a 0';
  return '';
}

/** El error de un requisito nuevo ('' si se puede agregar). Repetido: 'duplicate', que no se muestra (no se agrega). */
export function reqError(value: string, requirements: string[]): string {
  const val = value.trim();
  if (!val) return 'Escribí un requisito';
  if (!REQ_RE.test(val)) return 'Mínimo 3 caracteres';
  if (requirements.includes(val)) return 'duplicate';
  return '';
}
