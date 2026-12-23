// src/app/ui/UiProvider.test.tsx — la pregunta de confirmación (useConfirm). Lo demás se prueba en las pantallas que la usan.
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
