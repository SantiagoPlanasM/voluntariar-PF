// Mientras la acción está en curso, el botón se deshabilitaba y el navegador le sacaba el foco: con el teclado o con un lector de
// pantalla se volvía a empezar desde arriba de todo después de casi cualquier acción (Seguir, Guardar horas, Invitar…).
import { describe, test, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { Button } from './Button';

describe('Button con la acción en curso', () => {
  test('conserva el foco, dice que está ocupado y no manda de nuevo', () => {
    const onClick = vi.fn();
    const { rerender } = render(<Button onClick={onClick}>Seguir</Button>);
    const button = screen.getByRole('button', { name: 'Seguir' });
    button.focus();
    fireEvent.click(button);
    rerender(<Button onClick={onClick} busy busyLabel="Siguiendo…">Seguir</Button>);
    expect(button).toHaveTextContent('Siguiendo…');
    expect(button).toHaveFocus();
    expect(button).toBeEnabled();   // deshabilitado de verdad, el navegador le saca el foco
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(button).toHaveClass('aria-disabled:opacity-40', 'aria-disabled:cursor-not-allowed');
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  // Uno deshabilitado se traga el clic. Adentro de una tarjeta que también se toca, no puede terminar abriéndola.
  test('el clic no llega a lo que lo contiene', () => {
    const onCard = vi.fn();
    render(<div onClick={onCard}><Button busy>Seguir</Button></div>);
    fireEvent.click(screen.getByRole('button'));
    expect(onCard).not.toHaveBeenCalled();
  });

  test('en un formulario tampoco se manda dos veces', () => {
    const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());
    const form = (busy: boolean) => <form onSubmit={onSubmit}><Button type="submit" busy={busy}>Guardar</Button></form>;
    const { rerender } = render(form(false));
    fireEvent.click(screen.getByRole('button'));
    rerender(form(true));
    fireEvent.click(screen.getByRole('button'));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  test('uno deshabilitado (falta algo para mandar) sigue deshabilitado', () => {
    render(<Button disabled>Publicar</Button>);
    expect(screen.getByRole('button')).toBeDisabled();
    expect(screen.getByRole('button')).not.toHaveAttribute('aria-busy');
  });
});
