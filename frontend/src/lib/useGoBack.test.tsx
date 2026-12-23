// "Volver" desde un link compartido: sin pantalla anterior, el botón no hacía nada.
import { describe, test, expect, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { useGoBack } from './useGoBack';

function Screen({ home }: { home?: string }) {
  return <button type="button" onClick={useGoBack(home)}>Volver</button>;
}
const Where = () => <p>estoy en {useLocation().pathname}</p>;

/** `idx`: lo que guarda React Router en `history.state`, cuántas pantallas hay antes de esta. */
function open(idx: number | null, home?: string) {
  window.history.replaceState(idx === null ? null : { idx }, '');
  render(
    <MemoryRouter initialEntries={['/explore', '/project/p1']} initialIndex={1}>
      <Routes><Route path="/project/:id" element={<Screen home={home} />} /><Route path="*" element={<Where />} /></Routes>
    </MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'Volver' }));
}
afterEach(() => { window.history.replaceState(null, ''); });

describe('useGoBack', () => {
  test('con pantalla anterior, vuelve a esa', () => {
    open(3);
    expect(screen.getByText('estoy en /explore')).toBeInTheDocument();
  });

  test.each([[0], [null]])('si es la primera pantalla (idx %s), va al inicio', idx => {
    open(idx);
    expect(screen.getByText('estoy en /')).toBeInTheDocument();
  });

  test('o a donde diga la pantalla', () => {
    open(0, '/ngo/dashboard');
    expect(screen.getByText('estoy en /ngo/dashboard')).toBeInTheDocument();
  });
});
