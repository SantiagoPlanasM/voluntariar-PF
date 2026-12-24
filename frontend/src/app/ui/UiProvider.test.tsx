// src/app/ui/UiProvider.test.tsx — la pregunta de confirmación (useConfirm). Lo demás se prueba en las pantallas que la usan.
import { useState } from 'react';
import { expect, test } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { UiProvider, useConfirm } from './UiProvider';

const TITLE = '¿Cancelar la invitación a una.persona.con.un.mail.largo@una-organizacion-larga.example?';

function Ask() {
  const confirm = useConfirm();
  return <button type="button" onClick={() => void confirm({ title: TITLE })}>Preguntar</button>;
}

// Un mail es una sola palabra: sin esto, uno largo se sale del diálogo (jsdom no mide, se controla la clase).
test('el título se corta donde haga falta para entrar en el diálogo', () => {
  render(<UiProvider><Ask /></UiProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Preguntar' }));
  expect(screen.getByRole('heading', { name: TITLE })).toHaveClass('break-words');
});

// Quien preguntó suele deshabilitar su botón apenas le contestan, y a un botón deshabilitado no se le puede devolver el foco: quedaba
// en la pregunta que se acababa de ir, al final de la página, y con Tab se salía del sitio.
test('al contestar, el foco vuelve al botón que preguntó antes de que siga la acción', async () => {
  function AskAndSave() {
    const confirm = useConfirm();
    const [focused, setFocused] = useState('');
    const ask = async () => { if (await confirm({ title: '¿Borrar?', confirmLabel: 'Borrar' })) setFocused(document.activeElement?.textContent || 'nada'); };
    return <><button type="button" onClick={() => void ask()}>Preguntar</button><p>foco: {focused}</p></>;
  }
  render(<UiProvider><AskAndSave /></UiProvider>);
  const button = screen.getByRole('button', { name: 'Preguntar' });
  button.focus();
  fireEvent.click(button);
  // Sin fireEvent: React dibujaría antes de que siga la acción, y en el navegador es al revés.
  (await screen.findByRole('button', { name: 'Borrar' })).click();
  expect(await screen.findByText('foco: Preguntar')).toBeInTheDocument();
});
