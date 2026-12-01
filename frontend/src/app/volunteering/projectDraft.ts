// El borrador del alta de un voluntariado (T8; DESIGN.md → Crear un voluntariado: "Se guarda como borrador al
// salir"). Vive en este navegador (localStorage), una por cuenta, y solo para el alta: la edición guarda en el
// servidor. La foto no entra (un archivo no se puede guardar ahí). Lo que se lee se revisa campo por campo, porque
// localStorage lo puede cambiar cualquiera; si el navegador no deja usarlo, no hay borrador y nada se rompe.
import type { ImagePosition, MoneyUse } from '../../lib/api';
import { EMPTY_FORM, MAX_MONEY_USES, STEP_TITLES, moneyUseError, type Coords, type Form, type RoleDraft } from './projectForm';

export type Draft = {
  form: Form; roles: RoleDraft[]; requirements: string[]; coords: Coords; imagePosition: ImagePosition; step: number;
  /** §359: a qué se destina el dinero. */
  moneyUses: MoneyUse[];
};

export const draftKey = (userId: string) => `v_draft_project_${userId}`;

const POSITIONS: readonly ImagePosition[] = ['top', 'center', 'bottom'];
const MODALITIES: readonly Form['modality'][] = ['presencial', 'remoto', 'hibrido'];
const TYPES: readonly Form['type'][] = ['fugaz', 'sostenido'];

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const pick = <T,>(v: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(v as T) ? (v as T) : fallback);

function readForm(raw: Record<string, unknown>): Form {
  const form = { ...EMPTY_FORM };
  for (const k of Object.keys(EMPTY_FORM) as (keyof Form)[]) {
    if (k === 'modality' || k === 'type' || k === 'accepts_when_full') continue;
    if (typeof raw[k] === 'string') (form as unknown as Record<string, string>)[k] = raw[k] as string;
  }
  form.modality = pick(raw.modality, MODALITIES, EMPTY_FORM.modality);
  form.type = pick(raw.type, TYPES, EMPTY_FORM.type);
  form.accepts_when_full = raw.accepts_when_full === true;   // §360
  return form;
}

// §360: cada rol con sus lugares ({ name, slots } de texto). Un borrador de antes tenía solo los nombres: 1 lugar.
function readRoles(v: unknown): RoleDraft[] {
  if (!Array.isArray(v)) return [];
  const out: RoleDraft[] = [];
  for (const r of v) {
    if (typeof r === 'string') out.push({ name: r, slots: '1' });
    else if (isRecord(r) && typeof r.name === 'string' && typeof r.slots === 'string') out.push({ name: r.name, slots: r.slots });
  }
  return out;
}

function readCoords(v: unknown): Coords {
  if (!isRecord(v) || !Number.isFinite(v.lat) || !Number.isFinite(v.lng)) return null;
  return { lat: v.lat as number, lng: v.lng as number };
}

// Solo los destinos que se podrían haber agregado (moneyUseError) y a lo sumo 10.
function readMoneyUses(v: unknown): MoneyUse[] {
  if (!Array.isArray(v)) return [];
  const out: MoneyUse[] = [];
  for (const u of v) {
    if (out.length === MAX_MONEY_USES) break;
    if (!isRecord(u) || typeof u.concept !== 'string' || typeof u.amount !== 'number') continue;
    if (moneyUseError(u.concept, String(u.amount), []) === '') out.push({ concept: u.concept, amount: u.amount });
  }
  return out;
}

export function loadDraft(userId: string): Draft | null {
  let raw: unknown;
  try { raw = JSON.parse(localStorage.getItem(draftKey(userId)) ?? 'null'); } catch { return null; }
  if (!isRecord(raw) || !isRecord(raw.form)) return null;
  const step = Number.isInteger(raw.step) && (raw.step as number) >= 1 && (raw.step as number) <= STEP_TITLES.length ? raw.step as number : 1;
  return {
    form: readForm(raw.form),
    roles: readRoles(raw.roles),
    requirements: strings(raw.requirements),
    coords: readCoords(raw.coords),
    imagePosition: pick(raw.imagePosition, POSITIONS, 'center'),
    step,
    moneyUses: readMoneyUses(raw.moneyUses),
  };
}

const isEmpty = (d: Draft) =>
  JSON.stringify(d.form) === JSON.stringify(EMPTY_FORM) && !d.roles.length && !d.requirements.length && !d.coords
  && !d.moneyUses.length;

/** Guarda el borrador; si el formulario está como recién abierto, borra el que hubiera. */
export function saveDraft(userId: string, d: Draft): void {
  try {
    if (isEmpty(d)) localStorage.removeItem(draftKey(userId));
    else localStorage.setItem(draftKey(userId), JSON.stringify(d));
  } catch { /* sin localStorage no hay borrador */ }
}

export function clearDraft(userId: string): void {
  try { localStorage.removeItem(draftKey(userId)); } catch { /* idem */ }
}
