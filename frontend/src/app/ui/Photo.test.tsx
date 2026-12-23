import { describe, test, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { Photo } from './Photo';

const photo = (c: HTMLElement) => c.querySelector('img');
/** El reemplazo: el logo, sin foto. */
const logo = (c: HTMLElement) => c.querySelector('.bg-brand svg');

describe('Photo', () => {
  test('con foto: la muestra con sus clases y sus atributos', () => {
    const { container } = render(<Photo src="https://x/a.jpg" alt="Plantada" className="w-full h-full object-top" loading="lazy" draggable={false} />);
    expect(screen.getByRole('img', { name: 'Plantada' })).toHaveAttribute('src', 'https://x/a.jpg');
    expect(photo(container)).toHaveClass('object-cover', 'object-top', 'w-full', 'h-full');
    expect(photo(container)).toHaveAttribute('loading', 'lazy');
    expect(photo(container)).toHaveAttribute('draggable', 'false');
    expect(logo(container)).toBeNull();
  });

  test.each([undefined, null, ''])('sin foto (%s): el logo, y el lector de pantalla no nombra una imagen que no hay', (src) => {
    const { container } = render(<Photo src={src} alt="Plantada" className="w-14 h-14 rounded-xl" />);
    expect(photo(container)).toBeNull();
    expect(logo(container)).not.toBeNull();
    expect(screen.queryByRole('img')).toBeNull();
  });

  test('si no carga: el logo en el mismo lugar y con el mismo texto alternativo', () => {
    const { container } = render(<Photo src="https://x/borrada.jpg" alt="Plantada" className="w-14 h-14 rounded-xl" />);
    fireEvent.error(photo(container)!);
    expect(photo(container)).toBeNull();
    expect(logo(container)).not.toBeNull();
    expect(screen.getByRole('img', { name: 'Plantada' })).toHaveClass('w-14', 'h-14', 'rounded-xl', 'bg-surface-soft');
  });

  test('si no carga y era decorativa, sigue sin nombre', () => {
    const { container } = render(<Photo src="https://x/borrada.jpg" />);
    fireEvent.error(photo(container)!);
    expect(logo(container)).not.toBeNull();
    expect(screen.queryByRole('img')).toBeNull();
  });

  test('no la vuelve a pedir, pero si cambia la foto prueba la nueva', () => {
    const { container, rerender } = render(<Photo src="https://x/borrada.jpg" />);
    fireEvent.error(photo(container)!);
    rerender(<Photo src="https://x/borrada.jpg" className="w-10" />);
    expect(photo(container)).toBeNull();
    rerender(<Photo src="https://x/otra.jpg" />);
    expect(photo(container)).toHaveAttribute('src', 'https://x/otra.jpg');
  });
});
