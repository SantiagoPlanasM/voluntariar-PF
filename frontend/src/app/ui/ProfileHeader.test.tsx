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

  test.each([
    [1, '1Voluntariado1Voluntario1Seguidor1Patrocinio1Siguiendo'],
    [0, '0Voluntariados0Voluntarios0Seguidores0Patrocinios0Siguiendo'],
    ['—', '—Voluntariados—Voluntarios—Seguidores—Patrocinios—Siguiendo'],
  ])('con %s, la palabra concuerda con el número', (n, text) => {
    const stats = ['Voluntariados', 'Voluntarios', 'Seguidores', 'Patrocinios', 'Siguiendo'].map(label => ({ n, label }));
    render(<ProfileHeader name="Sustentando" kind="org" stats={stats} />);
    expect(screen.getByRole('group', { name: 'Estadísticas' })).toHaveTextContent(text);
  });
});
