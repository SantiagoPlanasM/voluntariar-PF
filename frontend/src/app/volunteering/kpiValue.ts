// El valor de un indicador de impacto como se muestra: en la página del voluntariado y en el panel de la ONG.
import type { KPI } from '../../lib/api';
import { formatNumber } from '../../lib/format';

export function kpiValue({ valor, tipo_valor, unidad }: Pick<KPI, 'valor' | 'tipo_valor' | 'unidad'>): string {
  if (valor === null || valor === undefined) return '—';
  if (tipo_valor === 'booleano') return valor ? 'Sí' : 'No';
  if (tipo_valor === 'porcentaje') return `${formatNumber(valor)}\u00a0%`;
  return unidad ? `${formatNumber(valor)} ${unidad}` : formatNumber(valor);
}
