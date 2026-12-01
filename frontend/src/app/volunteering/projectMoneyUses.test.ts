// "A qué se destina el dinero" en el formulario del voluntariado (§359; DESIGN.md → Crear un voluntariado, paso 4).
// La lista es opcional: concepto de 2 a 80 caracteres, monto > 0 y hasta 10 destinos, los mismos límites que el backend
// (routes/projects.js, parseMoneyUses). Viaja en el body como money_uses, en el borrador del alta y en la edición.
import { describe, test, expect, beforeEach } from 'vitest';
import type { ProjectDetail } from '../../lib/api';
import { EMPTY_FORM, MAX_MONEY_USES, toBody, fromProject, changedFields, moneyUseError, type Form } from './projectForm';
import { loadDraft, saveDraft, draftKey } from './projectDraft';

const form = (over: Partial<Form> = {}): Form => ({
  ...EMPTY_FORM, title: 'Huerta', description: 'Armamos una huerta comunitaria', location: 'Córdoba',
  duration: '1 jornada', volunteers_needed: '10', ...over,
});
const USES = [{ concept: 'Plantines', amount: 12000 }, { concept: 'Herramientas', amount: 8500 }];

describe('moneyUseError', () => {
  test('un destino válido no tiene error; justo en los límites (2 y 80 caracteres, monto chico) tampoco', () => {
    expect(moneyUseError('Plantines', '12000', [])).toBe('');
    expect(moneyUseError('  Ab  ', '0.5', [])).toBe('');
    expect(moneyUseError('x'.repeat(80), '1', [])).toBe('');
  });

  test('concepto vacío, corto o largo', () => {
    expect(moneyUseError('   ', '100', [])).toBe('Escribí en qué se usa');
    expect(moneyUseError(' A ', '100', [])).toBe('El concepto tiene que tener al menos 2 caracteres');
    expect(moneyUseError('x'.repeat(81), '100', [])).toBe('El concepto puede tener hasta 80 caracteres');
  });

  test('monto vacío, cero, negativo o que no es número', () => {
    for (const amount of ['', '  ', '0', '-5', 'abc', 'Infinity'])
      expect(moneyUseError('Plantines', amount, [])).toBe('Poné un monto mayor a 0');
  });

  test('con 10 destinos ya no se puede agregar otro', () => {
    expect(MAX_MONEY_USES).toBe(10);
    const nine = Array.from({ length: 9 }, (_, i) => ({ concept: `D${i}`, amount: 1 }));
    expect(moneyUseError('Plantines', '1', nine)).toBe('');
    expect(moneyUseError('Plantines', '1', [...nine, { concept: 'D9', amount: 1 }])).toBe('Podés cargar hasta 10 destinos');
  });
});

describe('toBody, fromProject y changedFields con money_uses', () => {
  test('toBody manda la lista tal cual (al crear y al editar), y [] si no hay', () => {
    expect(toBody(form(), [], [], null, false, USES).money_uses).toEqual(USES);
    expect(toBody(form(), [], [], null, true, USES).money_uses).toEqual(USES);
    expect(toBody(form(), [], [], null, false).money_uses).toEqual([]);
  });

  test('fromProject precarga los destinos; sin el campo, lista vacía', () => {
    const p = { title: 'T', type: 'fugaz', money_uses: USES } as unknown as ProjectDetail;
    expect(fromProject(p).moneyUses).toEqual(USES);
    expect(fromProject({ ...p, money_uses: undefined } as unknown as ProjectDetail).moneyUses).toEqual([]);
  });

  test('changedFields: la lista va solo si cambió (por contenido)', () => {
    const before = toBody(form(), [], [], null, true, USES);
    expect(changedFields(toBody(form(), [], [], null, true, [...USES]), before)).toEqual({});
    expect(changedFields(toBody(form(), [], [], null, true, [USES[1]]), before)).toEqual({ money_uses: [USES[1]] });
  });
});

describe('borrador del alta con destinos', () => {
  beforeEach(() => localStorage.clear());
  const empty = { form: EMPTY_FORM, roles: [], requirements: [], coords: null, imagePosition: 'center' as const, step: 1 };

  test('se guardan y se recuperan; con solo un destino ya hay borrador', () => {
    saveDraft('u1', { ...empty, moneyUses: USES });
    expect(loadDraft('u1')?.moneyUses).toEqual(USES);
    saveDraft('u2', { ...empty, moneyUses: [] });
    expect(localStorage.getItem(draftKey('u2'))).toBeNull();
  });

  test('un borrador viejo sin destinos los carga vacíos; los que no se pueden leer se descartan', () => {
    localStorage.setItem(draftKey('u1'), JSON.stringify({ form: { title: 'Hola' } }));
    expect(loadDraft('u1')!.moneyUses).toEqual([]);
    localStorage.setItem(draftKey('u1'), JSON.stringify({ form: { title: 'Hola' }, moneyUses: 'x' }));
    expect(loadDraft('u1')!.moneyUses).toEqual([]);
    localStorage.setItem(draftKey('u1'), JSON.stringify({
      form: { title: 'Hola' },
      moneyUses: [USES[0], null, 'Plantines', { concept: 5, amount: 1 }, { concept: 'Agua', amount: '3' },
        { concept: 'Agua', amount: 0 }, { concept: 'A', amount: 10 }, USES[1]],
    }));
    expect(loadDraft('u1')!.moneyUses).toEqual(USES);
  });

  test('de más de 10, se quedan los primeros 10', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ concept: `Destino ${i}`, amount: i + 1 }));
    localStorage.setItem(draftKey('u1'), JSON.stringify({ form: { title: 'Hola' }, moneyUses: many }));
    expect(loadDraft('u1')!.moneyUses).toEqual(many.slice(0, 10));
  });
});
