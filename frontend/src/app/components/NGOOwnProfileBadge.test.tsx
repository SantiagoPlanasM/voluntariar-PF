// src/app/components/NGOOwnProfileBadge.test.tsx — editar el perfil de una ONG validada: cambiar el nombre o el CUIT le
// saca la insignia hasta que se vuelva a revisar (decisión del dueño, 22/12/2026).
//
// Criterio: la regla es del servidor. Si responde 409 con `code: 'badge_loss'`, no guardó nada: la pantalla pregunta con ese
// mismo texto. "Guardar igual" manda lo mismo con `accept_badge_loss: true` y ofrece ir a mandar la documentación; "Volver"
// deja el formulario con lo escrito. Cualquier otro error se muestra como siempre, sin preguntar.
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { AuthProvider } from '../../lib/AuthContext';
import type { NGO } from '../../lib/api';

// Pide sus datos aparte: sin esto, su error de red podía llegar antes que el mensaje que se busca.
vi.mock('./MercadoPagoAccount', () => ({ MercadoPagoAccountSection: () => null }));
vi.mock('../../lib/api', async () => {
  const actual = await vi.importActual<typeof import('../../lib/api')>('../../lib/api');
  return {
    ...actual,
    api: {
      ...actual.api,
      auth: { ...actual.api.auth, me: vi.fn() },
      ngos: { ...actual.api.ngos, me: vi.fn(), update: vi.fn() },
      projects: { ...actual.api.projects, list: vi.fn().mockResolvedValue({ projects: [] }) },
    },
  };
});
import { api, ApiError } from '../../lib/api';
import { UiProvider } from '../ui/UiProvider';
import { NGOOwnProfile } from './NGOOwnProfile';

const ngo = { id: 'ngo-1', user_id: 'u-ngo', name: 'Sustentando', followers: 2, cuit: '30-71234567-1', mission: 'Reforestar' } as NGO;
const user = { id: 'u-ngo', name: 'Sustentando', email: 's@x.org', role: 'ngo' };
const WARNING = 'Si cambiás el nombre o el CUIT, la ONG pierde la insignia hasta que volvamos a revisar la documentación.';
const badgeLoss = () => new ApiError(WARNING, 409, 'badge_loss');

beforeEach(() => {
  localStorage.setItem('v_token', 'tok');
  localStorage.setItem('v_user', JSON.stringify(user));
  vi.mocked(api.auth.me).mockResolvedValue({ user } as never);
  vi.mocked(api.ngos.me).mockReset().mockResolvedValue({ ngo, projects: [], stats: {} as never, pending_enrollments: [] });
  vi.mocked(api.ngos.update).mockReset().mockResolvedValue({ ngo });
});
afterEach(() => localStorage.clear());

const mount = () => render(
  <MemoryRouter initialEntries={['/ngo/profile']}>
    <AuthProvider><UiProvider>
      <Routes>
        <Route path="/ngo/profile" element={<NGOOwnProfile />} />
        <Route path="/ngo/validacion" element={<p>Pantalla de validación</p>} />
      </Routes>
    </UiProvider></AuthProvider>
  </MemoryRouter>);
/** Cambia el nombre y toca "Guardar cambios". */
const rename = async (name = 'Fundación Luna') => {
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Editar perfil' }));
  fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: name } });
  fireEvent.click(screen.getByRole('button', { name: /Guardar cambios/ }));
};

describe('Editar el perfil de una ONG validada', () => {
  test('si perdería la insignia, pregunta con el texto del servidor y todavía no lo da por guardado', async () => {
    vi.mocked(api.ngos.update).mockRejectedValue(badgeLoss());
    await rename();
    const dialog = await screen.findByRole('dialog', { name: '¿Guardar y perder la insignia?' });
    expect(dialog).toHaveTextContent(WARNING);
    expect(within(dialog).getByRole('button', { name: 'Volver' })).toHaveFocus();
    expect(api.ngos.update).toHaveBeenCalledTimes(1);
    expect(vi.mocked(api.ngos.update).mock.calls[0][0]).not.toHaveProperty('accept_badge_loss');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();   // es una pregunta, no un error
    expect(api.ngos.me).toHaveBeenCalledTimes(1);
  });

  test('"Guardar igual": manda lo mismo con accept_badge_loss, cierra la edición y lleva a mandar la documentación', async () => {
    vi.mocked(api.ngos.update).mockRejectedValueOnce(badgeLoss()).mockResolvedValue({ ngo: { ...ngo, name: 'Fundación Luna' } });
    await rename();
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Guardar igual' }));
    await waitFor(() => expect(api.ngos.update).toHaveBeenCalledTimes(2));
    const [[first], [second]] = vi.mocked(api.ngos.update).mock.calls;
    expect(second).toEqual({ ...first, accept_badge_loss: true });
    expect(second).toMatchObject({ name: 'Fundación Luna', mission: 'Reforestar' });
    await waitFor(() => expect(screen.queryByLabelText('Nombre')).not.toBeInTheDocument());
    expect(api.ngos.me).toHaveBeenCalledTimes(2);
    expect(await screen.findByText('Guardado. Para recuperar la insignia, volvé a enviar la documentación.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Enviarla' }));
    expect(await screen.findByText('Pantalla de validación')).toBeInTheDocument();
  });

  test('"Volver": no guarda, y el formulario queda con lo que había escrito', async () => {
    vi.mocked(api.ngos.update).mockRejectedValue(badgeLoss());
    await rename();
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Volver' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.ngos.update).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('Nombre')).toHaveValue('Fundación Luna');
    expect(screen.getByRole('button', { name: /Guardar cambios/ })).toBeEnabled();
    expect(screen.getByRole('button', { name: /Guardar cambios/ })).toHaveFocus();
  });

  test('si falla el segundo envío: el error, y la edición sigue abierta', async () => {
    vi.mocked(api.ngos.update).mockRejectedValueOnce(badgeLoss()).mockRejectedValue(new ApiError('Error al actualizar el perfil', 500));
    await rename();
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Guardar igual' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Error al actualizar el perfil');
    expect(screen.getByLabelText('Nombre')).toHaveValue('Fundación Luna');
    expect(screen.queryByText(/recuperar la insignia/)).not.toBeInTheDocument();
  });

  test('otro 409 (el alias en uso) no pregunta: se muestra como cualquier error', async () => {
    vi.mocked(api.ngos.update).mockRejectedValue(new ApiError('El alias ya está en uso', 409));
    await rename();
    expect(await screen.findByRole('alert')).toHaveTextContent('El alias ya está en uso');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  test('un guardado común no pregunta ni habla de la insignia', async () => {
    await rename('Sustentando');
    await waitFor(() => expect(screen.queryByLabelText('Nombre')).not.toBeInTheDocument());
    expect(api.ngos.update).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByText(/insignia/)).not.toBeInTheDocument();
  });
});
