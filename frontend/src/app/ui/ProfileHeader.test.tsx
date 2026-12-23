// A 320 px las tres estadísticas no entran al lado del avatar: empujaban la pantalla 13 px de costado y las palabras quedaban
// pegadas ("VoluntariadosVoluntariosSeguidores").
import { describe, test, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { ProfileHeader } from './ProfileHeader';

describe('ProfileHeader: estadísticas', () => {
  test('van en una fila que pasa abajo del avatar si no entra, separadas entre sí', () => {
    const verSeguidores = vi.fn();
    render(<ProfileHeader name="Sustentando" kind="org" stats={[{ n: 7, label: 'Voluntariados' }, { n: 1240, label: 'Seguidores', onClick: verSeguidores }]} />);
    const stats = screen.getByRole('group', { name: 'Estadísticas' });
    expect(stats.parentElement).toHaveClass('flex', 'flex-wrap');
    expect(stats).toHaveClass('gap-1');
    expect(within(stats).getByText('1.240')).toBeInTheDocument();
    within(stats).getByRole('button', { name: /Seguidores/ }).click();
    expect(verSeguidores).toHaveBeenCalledTimes(1);
  });
});
