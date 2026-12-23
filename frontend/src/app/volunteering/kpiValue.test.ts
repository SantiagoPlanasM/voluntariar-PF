import { describe, test, expect } from 'vitest';
import { kpiValue } from './kpiValue';

describe('kpiValue', () => {
  test('número con su unidad, con coma decimal y punto de miles', () => {
    expect(kpiValue({ valor: 1.5, tipo_valor: 'numero', unidad: 'hectáreas' })).toBe('1,5 hectáreas');
    expect(kpiValue({ valor: 12500, tipo_valor: 'numero', unidad: 'kg' })).toBe('12.500 kg');
  });

  test('sin unidad, el número solo', () => {
    expect(kpiValue({ valor: 320, tipo_valor: 'numero' })).toBe('320');
    expect(kpiValue({ valor: 320, tipo_valor: 'numero', unidad: '' })).toBe('320');
  });

  test('porcentaje: el signo no queda solo en otro renglón', () => {
    expect(kpiValue({ valor: 87.5, tipo_valor: 'porcentaje' })).toBe('87,5\u00a0%');
  });

  test('sí o no', () => {
    expect(kpiValue({ valor: 1, tipo_valor: 'booleano' })).toBe('Sí');
    expect(kpiValue({ valor: 0, tipo_valor: 'booleano' })).toBe('No');
  });

  test('sin valor cargado, una raya (el cero sí es un valor)', () => {
    expect(kpiValue({ valor: null as never, tipo_valor: 'numero', unidad: 'kg' })).toBe('—');
    expect(kpiValue({ tipo_valor: 'booleano' })).toBe('—');
    expect(kpiValue({ valor: 0, tipo_valor: 'numero', unidad: 'kg' })).toBe('0 kg');
  });
});
