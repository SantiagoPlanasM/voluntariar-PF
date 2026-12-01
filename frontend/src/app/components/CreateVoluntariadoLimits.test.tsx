// src/app/components/CreateVoluntariadoLimits.test.tsx
//
// §145: desde §143 el backend limita el título a 80 caracteres, la descripción corta a 1000 y la completa a 5000.
// El formulario mostraba "n/80" pero no limitaba: un título largo daba error recién al publicar (paso 3).
// Ahora los campos tienen el mismo tope y el paso 1 lo valida con su mensaje.
import { describe, test, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

vi.mock('../../lib/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u-ngo', name: 'ONG', email: 'o@x.com', role: 'ngo' } }) }));

import { CreateVoluntariado } from './CreateVoluntariado';

// Sin el borrador del test anterior (T8: el alta se guarda en localStorage mientras se escribe).
const mount = () => { localStorage.clear(); return render(<MemoryRouter><CreateVoluntariado /></MemoryRouter>); };
window.scrollTo = vi.fn() as never; // jsdom no lo implementa (lo llama "Continuar")
const fill = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });

describe('Crear voluntariado: los topes del backend también en el formulario', () => {
  test('título 80, descripción corta 1000 y completa 5000 (maxLength)', () => {
    mount();
    expect(screen.getByLabelText('Título del voluntariado')).toHaveAttribute('maxLength', '80');
    expect(screen.getByLabelText('Descripción corta')).toHaveAttribute('maxLength', '1000');
    expect(screen.getByText(/\/1000 caracteres/)).toBeInTheDocument();
  });

  test('un título de más de 80 (pegado o autocompletado) no pasa del paso 1', () => {
    mount();
    fireEvent.change(screen.getByLabelText('Título del voluntariado'), { target: { value: 'x'.repeat(81) } });
    fireEvent.change(screen.getByLabelText('Descripción corta'), { target: { value: 'Una descripción suficiente' } });
    fireEvent.click(screen.getByRole('button', { name: /Continuar/ }));
    expect(screen.getByText('Máximo 80 caracteres')).toBeInTheDocument();
    expect(screen.getByLabelText('Título del voluntariado')).toBeInTheDocument();
  });

  // Se manda recortado (`title.trim()`), como lo cuenta el backend: los espacios alrededor no suman.
  test('80 justos, con espacios alrededor, pasan al paso 2', () => {
    mount();
    fill('Título del voluntariado', '  ' + 'x'.repeat(80) + ' ');
    fill('Descripción corta', 'Una descripción suficiente');
    fireEvent.click(screen.getByRole('button', { name: /Continuar/ }));
    expect(screen.queryByText('Máximo 80 caracteres')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Ubicación')).toBeInTheDocument();
  });

  test('una descripción corta de más de 1000 no pasa del paso 1; 1000 justos (con espacios) sí', () => {
    mount();
    fill('Título del voluntariado', 'Limpieza del río');
    fill('Descripción corta', 'x'.repeat(1001));
    fireEvent.click(screen.getByRole('button', { name: /Continuar/ }));
    expect(screen.getByText('Máximo 1000 caracteres')).toBeInTheDocument();
    fill('Descripción corta', ' ' + 'x'.repeat(1000) + '  ');
    fireEvent.click(screen.getByRole('button', { name: /Continuar/ }));
    expect(screen.queryByText('Máximo 1000 caracteres')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Ubicación')).toBeInTheDocument();
  });

  test('la descripción completa (paso 1 desde T8) tiene maxLength 5000', () => {
    mount();
    expect(screen.getByLabelText('Descripción completa')).toHaveAttribute('maxLength', '5000');
  });
});

// §203 (SonarCloud S6853): las etiquetas visibles no estaban asociadas a su campo (sin htmlFor/id): el nombre accesible
// salía solo del aria-label, y tocar el texto de la etiqueta no llevaba al campo. Se busca por el texto VISIBLE de la
// etiqueta (con el "*" o el "(opcional)", que el aria-label no tiene): solo lo encuentra si está asociada. Desde T8
// los obligatorios no llevan "*" (se marca lo opcional) y el texto visible puede coincidir con el aria-label: se mira
// directamente que el `for` de cada etiqueta sea el `id` de un campo.
describe('Crear voluntariado: cada etiqueta está asociada a su campo', () => {
  /** Las etiquetas del paso apuntan justo a estos campos, y cada uno existe. */
  const labelsPointTo = (expected: string[]) => {
    const fors = [...document.querySelectorAll('label')].map(l => l.htmlFor).filter(Boolean);
    expect(fors.sort()).toEqual([...expected].sort());
    for (const id of expected) expect(document.getElementById(id)?.tagName).toMatch(/^(INPUT|TEXTAREA)$/);
  };

  test('pasos 1 a 4: cada etiqueta lleva a su campo', () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: /Sostenido/ }));
    fireEvent.click(screen.getByRole('button', { name: /Híbrido/ })); // un presencial pide el pin en el mapa (§260)
    labelsPointTo(['crear-titulo', 'crear-descripcion', 'crear-descripcion-completa']);
    fill('Título del voluntariado', 'Limpieza del río');
    fill('Descripción corta', 'Juntamos residuos en la costanera');
    fireEvent.click(screen.getByRole('button', { name: /^Continuar/ }));
    labelsPointTo(['crear-lugar', 'crear-horas', 'crear-start_date', 'crear-end_date', 'crear-start_time', 'crear-end_time']);
    fill('Ubicación', 'Córdoba');
    fill('Horas por semana', '4');
    fireEvent.click(screen.getByRole('button', { name: /^Continuar/ }));
    labelsPointTo(['crear-voluntarios', 'crear-costo', 'crear-recibe-completo']);   // §360: la casilla
    fill('Voluntarios necesarios', '10');
    fireEvent.click(screen.getByRole('button', { name: /^Continuar/ }));
    labelsPointTo(['crear-meta', 'crear-destino-concepto', 'crear-destino-monto']);   // §359: a qué se destina
    // el espacio antes de "(opcional)" es un margen (ml-1), no texto
    expect(screen.getByText(/^Meta de financiamiento/, { selector: 'label' })).toHaveTextContent(/^Meta de financiamiento\s*\(opcional\)$/);
  });

  test('fugaz: "Duración del evento" lleva a su campo', () => {
    mount();
    fill('Título del voluntariado', 'Limpieza del río');
    fill('Descripción corta', 'Juntamos residuos en la costanera');
    fireEvent.click(screen.getByRole('button', { name: /^Continuar/ }));
    expect(screen.getByText('Duración del evento', { selector: 'label' })).toHaveAttribute('for', 'crear-duracion');
  });
});
