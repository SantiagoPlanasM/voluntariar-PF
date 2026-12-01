// T8 (DESIGN.md → Crear un voluntariado): "Se guarda como borrador al salir". El borrador vive en este navegador
// (localStorage), por cuenta, y solo para el alta. La foto no entra: un archivo no se puede guardar ahí.
import { describe, test, expect, beforeEach } from 'vitest';
import { EMPTY_FORM } from './projectForm';
import { loadDraft, saveDraft, clearDraft, draftKey, type Draft } from './projectDraft';

const draft = (over: Partial<Draft> = {}): Draft => ({
  form: { ...EMPTY_FORM, title: 'Limpieza del río' }, roles: [{ name: 'Guía', slots: '3' }], requirements: ['Ropa cómoda'],
  coords: { lat: -31.4, lng: -64.2 }, imagePosition: 'top', step: 3, moneyUses: [], ...over,
});

beforeEach(() => localStorage.clear());

describe('borrador del alta', () => {
  test('se guarda y se recupera tal cual, por cuenta', () => {
    saveDraft('u1', draft());
    expect(loadDraft('u1')).toEqual(draft());
    expect(loadDraft('u2')).toBeNull();
    expect(localStorage.getItem(draftKey('u1'))).not.toBeNull();
  });

  test('un formulario vacío no deja borrador (y borra el que había)', () => {
    saveDraft('u1', draft());
    saveDraft('u1', { form: EMPTY_FORM, roles: [], requirements: [], coords: null, imagePosition: 'center', step: 1, moneyUses: [] });
    expect(localStorage.getItem(draftKey('u1'))).toBeNull();
  });

  test('basta un rol, un requisito o el lugar para que haya borrador', () => {
    const empty = { form: EMPTY_FORM, roles: [], requirements: [], coords: null, imagePosition: 'center' as const, step: 1, moneyUses: [] };
    saveDraft('u1', { ...empty, roles: [{ name: 'Guía', slots: '1' }] });
    expect(loadDraft('u1')?.roles).toEqual([{ name: 'Guía', slots: '1' }]);
    saveDraft('u2', { ...empty, requirements: ['Ropa'] });
    expect(loadDraft('u2')?.requirements).toEqual(['Ropa']);
    saveDraft('u3', { ...empty, coords: { lat: 1, lng: 2 } });
    expect(loadDraft('u3')?.coords).toEqual({ lat: 1, lng: 2 });
  });

  test('clearDraft lo borra', () => {
    saveDraft('u1', draft());
    clearDraft('u1');
    expect(loadDraft('u1')).toBeNull();
  });

  test('lo que no se puede leer se ignora: JSON roto, otra forma, campos de más o de menos', () => {
    localStorage.setItem(draftKey('u1'), '{roto');
    expect(loadDraft('u1')).toBeNull();
    localStorage.setItem(draftKey('u1'), JSON.stringify({ form: 'x' }));
    expect(loadDraft('u1')).toBeNull();
    localStorage.setItem(draftKey('u1'), JSON.stringify(null));
    expect(loadDraft('u1')).toBeNull();
    // Un campo que falta toma el valor vacío; uno que no es texto también; uno de más no entra.
    localStorage.setItem(draftKey('u1'), JSON.stringify({
      form: { title: 'Hola', description: 5, extra: 'no' }, roles: ['Guía', 3], requirements: 'x',
      coords: { lat: 'a', lng: 2 }, imagePosition: 'diagonal', step: 9,
    }));
    const d = loadDraft('u1')!;
    expect(d.form).toEqual({ ...EMPTY_FORM, title: 'Hola' });
    expect(d.roles).toEqual([{ name: 'Guía', slots: '1' }]);   // un borrador de antes de §360: 1 lugar
    expect(d.requirements).toEqual([]);
    expect(d.coords).toBeNull();
    expect(d.imagePosition).toBe('center');
    expect(d.step).toBe(1);
  });

  // §360: los roles con sus lugares y el interruptor "Recibir postulaciones aunque esté completo".
  test('roles con lugares: se leen los que tienen nombre y lugares de texto; el interruptor solo si es booleano', () => {
    localStorage.setItem(draftKey('u1'), JSON.stringify({
      form: { title: 'Hola', accepts_when_full: true },
      roles: [{ name: 'Chofer', slots: '2' }, { name: 'Cocinero', slots: 3 }, { slots: '1' }, null, 'Guía'],
    }));
    const d = loadDraft('u1')!;
    expect(d.roles).toEqual([{ name: 'Chofer', slots: '2' }, { name: 'Guía', slots: '1' }]);
    expect(d.form.accepts_when_full).toBe(true);
    localStorage.setItem(draftKey('u1'), JSON.stringify({ form: { title: 'Hola', accepts_when_full: 'true' } }));
    expect(loadDraft('u1')!.form.accepts_when_full).toBe(false);
  });

  test('un lugar con la longitud rota no vale, y un paso 0 vuelve al 1', () => {
    localStorage.setItem(draftKey('u1'), JSON.stringify({ form: { title: 'Hola' }, coords: { lat: 1, lng: 'b' }, step: 0 }));
    expect(loadDraft('u1')).toMatchObject({ coords: null, step: 1 });
  });

  test('una modalidad o un tipo desconocidos vuelven a los de siempre', () => {
    localStorage.setItem(draftKey('u1'), JSON.stringify({ form: { title: 'Hola', modality: 'lunar', type: 'eterno' } }));
    expect(loadDraft('u1')!.form).toMatchObject({ modality: 'presencial', type: 'fugaz' });
    localStorage.setItem(draftKey('u1'), JSON.stringify({ form: { title: 'Hola', modality: 'remoto', type: 'sostenido' }, step: 5 }));
    expect(loadDraft('u1')).toMatchObject({ form: { modality: 'remoto', type: 'sostenido' }, step: 5 });
  });

  test('si el navegador no deja usar localStorage, no rompe', () => {
    const real = { get: localStorage.getItem, set: localStorage.setItem, del: localStorage.removeItem };
    localStorage.getItem = () => { throw new Error('bloqueado'); };
    localStorage.setItem = () => { throw new Error('bloqueado'); };
    localStorage.removeItem = () => { throw new Error('bloqueado'); };
    try {
      expect(loadDraft('u1')).toBeNull();
      expect(() => saveDraft('u1', draft())).not.toThrow();
      expect(() => clearDraft('u1')).not.toThrow();
    } finally {
      localStorage.getItem = real.get; localStorage.setItem = real.set; localStorage.removeItem = real.del;
    }
  });
});
