// "Editar perfil" del voluntario. La pantalla abre con la cuenta guardada en el dispositivo y la API puede contestar después, con
// otra cosa (al despertarse tarda casi un minuto): lo que se está escribiendo no se toca, y lo que no se tocó no se guarda.
import { test, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

const { auth } = vi.hoisted(() => ({
  auth: { user: { id: 'u-me', name: 'Lucía Fernández', email: 'l@x.com', role: 'volunteer' } as Record<string, unknown>, updateUser: vi.fn() },
}));
vi.mock('../../lib/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('./MomentsGrid', () => ({ MomentsGrid: () => null }));
vi.mock('./TeamSection', () => ({ TeamSection: () => null }));
vi.mock('./CompanySection', () => ({ CompanySection: () => null }));

import { api } from '../../lib/api';
import { UiProvider } from '../ui/UiProvider';
import { VolunteerProfile } from './VolunteerProfile';

const GUARDADA = { ...auth.user };
const EN_LA_API = { ...GUARDADA, bio: 'Estudio biología.', location: 'Alta Gracia' };
const App = () => <UiProvider><MemoryRouter><VolunteerProfile /></MemoryRouter></UiProvider>;
const campo = (name: string) => screen.getByRole('textbox', { name });
const escribir = (name: string, value: string) => fireEvent.change(campo(name), { target: { value } });

/** Abre "Editar perfil" con la cuenta que quedó guardada. Devuelve `contesta`: la API responde con la de verdad. */
const editar = async () => {
  const { rerender } = render(<App />);
  await screen.findByText('Jardinería · Básico');
  fireEvent.click(screen.getByRole('button', { name: 'Editar perfil' }));
  return () => { auth.user = EN_LA_API; rerender(<App />); };
};

beforeEach(() => {
  auth.user = GUARDADA;
  auth.updateUser.mockReset();
  vi.restoreAllMocks();
  vi.spyOn(api.enrollments, 'my').mockResolvedValue({ enrollments: [] });
  vi.spyOn(api.catalog, 'habilidades').mockResolvedValue({ habilidades: [{ id: 'h1', nombre: 'Jardinería' }, { id: 'h2', nombre: 'Cocina' }] } as never);
  vi.spyOn(api.voluntarios.habilidades, 'list').mockImplementation(async () => ({ habilidades: [{ id: 'h1', nombre: 'Jardinería', nivel: 'basico' }] }) as never);
  vi.spyOn(api.voluntarios.habilidades, 'update').mockResolvedValue({ habilidades: [{ id: 'h1', nombre: 'Jardinería', nivel: 'basico' }] } as never);
  vi.spyOn(api.follows, 'myNgos').mockResolvedValue({ ngos: [] });
  vi.spyOn(api.follows, 'myFollowing').mockResolvedValue({ volunteers: [] });
  vi.spyOn(api.follows, 'myFollowers').mockResolvedValue({ volunteers: [] });
  vi.spyOn(api.auth, 'updateMe').mockResolvedValue({ user: { ...EN_LA_API, bio: 'Me sumo los sábados' } } as never);
});

test('si la API contesta mientras se escribe, lo escrito sigue y lo que no se tocó se completa', async () => {
  const contesta = await editar();
  escribir('Sobre mí', 'Me sumo los sábados');
  fireEvent.click(screen.getByRole('button', { name: 'Cocina' }));
  contesta();
  expect(campo('Ubicación')).toHaveValue('Alta Gracia');
  expect(campo('Sobre mí')).toHaveValue('Me sumo los sábados');
  expect(screen.getByRole('button', { name: 'Cocina' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: 'Jardinería' })).toHaveAttribute('aria-pressed', 'true');
});

test('se guarda solo lo que cambió: con la cuenta guardada vieja, la ubicación de verdad no se borra', async () => {
  await editar();
  escribir('Sobre mí', 'Me sumo los sábados');
  fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
  await waitFor(() => expect(api.auth.updateMe).toHaveBeenCalledWith({ bio: 'Me sumo los sábados' }));
});

test('al guardar se ve lo guardado, sin recargar la página', async () => {
  await editar();
  escribir('Sobre mí', 'Me sumo los sábados');
  fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
  expect(await screen.findByText('Guardaste los cambios de tu perfil')).toBeInTheDocument();
  expect(auth.updateUser).toHaveBeenCalledWith({ ...EN_LA_API, bio: 'Me sumo los sábados' });
  expect(screen.queryByRole('heading', { name: 'Editar perfil' })).not.toBeInTheDocument();
});

test('cancelar descarta lo escrito', async () => {
  await editar();
  escribir('Sobre mí', 'Una prueba');
  fireEvent.click(screen.getByRole('button', { name: 'Cocina' }));
  fireEvent.click(screen.getByRole('button', { name: 'Cancelar edición' }));
  fireEvent.click(screen.getByRole('button', { name: 'Editar perfil' }));
  expect(campo('Sobre mí')).toHaveValue('');
  expect(screen.getByRole('button', { name: 'Cocina' })).toHaveAttribute('aria-pressed', 'false');
});
