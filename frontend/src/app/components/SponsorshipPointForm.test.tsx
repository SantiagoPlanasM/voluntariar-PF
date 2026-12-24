// src/app/components/SponsorshipPointForm.test.tsx
//
// "Listo" no toma un punto incompleto y dice en cada campo qué le falta. Un punto de dinero sin monto quedaba en la lista
// como "$ 0", y el error salía recién al enviar, lejos del campo; el monto era una caja vacía, sin etiqueta.
import { useState } from 'react';
import { describe, test, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { newPointForm, type PointFormValue } from '../../lib/sponsorship';
import { SponsorshipPointForm } from './SponsorshipPointForm';

function mount(over: Partial<PointFormValue>) {
  const onDone = vi.fn();
  function Host() {
    const [value, setValue] = useState<PointFormValue>({ ...newPointForm(), ...over });
    return <SponsorshipPointForm value={value} onChange={setValue} onDone={onDone} onCancel={() => {}} />;
  }
  render(<Host />);
  return onDone;
}
const listo = () => fireEvent.click(screen.getByRole('button', { name: 'Listo' }));
const detalle = () => screen.getByLabelText('Detalle del punto');
const monto = () => screen.getByLabelText('Monto en pesos');

describe('<SponsorshipPointForm />', () => {
  test('el monto tiene su etiqueta a la vista, y está solo en un punto de dinero', () => {
    mount({ type: 'supplies' });
    expect(screen.queryByText('Monto en pesos')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Tipo de punto'), { target: { value: 'money' } });
    expect(screen.getByText('Monto en pesos')).toBeInTheDocument();
    expect(monto()).toHaveAttribute('type', 'number');
    // Hasta tocar "Listo" no se reclama nada.
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(monto()).not.toHaveAttribute('aria-invalid');
  });

  test.each(['', '0', '-5'])('dinero con el monto "%s": "Listo" no lo toma, lo dice en el campo y deja el cursor ahí', (amount) => {
    const onDone = mount({ type: 'money', detail: 'Pintura', amount });
    listo();
    expect(onDone).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Poné un monto mayor a 0');
    expect(monto()).toHaveAccessibleDescription('Poné un monto mayor a 0');
    expect(monto()).toHaveAttribute('aria-invalid', 'true');
    expect(monto()).toHaveFocus();

    fireEvent.change(monto(), { target: { value: '1000' } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(monto()).not.toHaveAttribute('aria-invalid');
    listo();
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  test('sin detalle, "Listo" tampoco lo toma', () => {
    const onDone = mount({ type: 'supplies', detail: '   ' });
    listo();
    expect(onDone).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('El detalle no puede estar vacío');
  });

  test('sin detalle ni monto dice las dos cosas de una vez, cada una en su campo', () => {
    const onDone = mount({ type: 'money', detail: '   ' });
    listo();
    expect(onDone).not.toHaveBeenCalled();
    expect(detalle()).toHaveAccessibleDescription('El detalle no puede estar vacío');
    expect(monto()).toHaveAccessibleDescription('Poné un monto mayor a 0');
    expect(detalle()).toHaveFocus();
  });

  test('lo que no es dinero no pide monto', () => {
    const onDone = mount({ type: 'supplies', detail: 'Bolsas' });
    listo();
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
