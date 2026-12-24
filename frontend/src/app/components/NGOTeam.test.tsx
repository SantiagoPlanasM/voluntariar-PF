// src/app/components/NGOTeam.test.tsx — "Acceso del equipo" del dueño de la ONG (/ngo/equipo, §296).
//
// Lista a quienes tienen acceso (con su rol y si todavía no aceptaron), invita por email con un rol, cambia el rol
// y saca a alguien (con confirmación). De quien no aceptó se muestra solo el mail que se escribió: es lo único que manda
// la API. Los errores del backend (sin cuenta, ya invitada) se muestran tal cual.
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { api, ApiError, TeamMember } from '../../lib/api';

const { confirm } = vi.hoisted(() => ({ confirm: vi.fn() }));
vi.mock('../ui/UiProvider', async () => {
  const actual = await vi.importActual<typeof import('../ui/UiProvider')>('../ui/UiProvider');
  return { ...actual, useConfirm: () => confirm };
});
import { UiProvider } from '../ui/UiProvider';
import { NGOTeam } from './NGOTeam';

const m = (id: string, name: string, role: TeamMember['role']): TeamMember =>
  ({ id, user_id: `user-${id}`, name, email: `${id}@x.com`, avatar: null, role, status: 'active', created_at: '2026-10-30 12:00:00' });
const invited = (id: string, email: string, role: TeamMember['role']): TeamMember =>
  ({ id, email, role, status: 'invited', created_at: '2026-10-30 12:00:00' });
const mount = () => render(<MemoryRouter><UiProvider><NGOTeam /></UiProvider></MemoryRouter>);
const inviteForm = () => screen.getByRole('button', { name: 'Invitar' }).closest('form') as HTMLElement;
const row = async (name: string) => (await screen.findByText(name)).closest('li') as HTMLElement;

beforeEach(() => {
  vi.restoreAllMocks();
  confirm.mockReset().mockResolvedValue(true);
  vi.spyOn(api.team, 'members').mockResolvedValue({ members: [m('m1', 'Ana', 'coordinator'), invited('m2', 'beto@x.com', 'communicator')] });
});

describe('Acceso del equipo', () => {
  test('lista a cada persona con su rol, y marca la invitación sin aceptar', async () => {
    mount();
    const ana = await row('Ana');
    expect(within(ana).getByRole('combobox', { name: 'Rol de Ana' })).toHaveValue('coordinator');
    expect(within(ana).getByText('m1@x.com')).toBeInTheDocument();
    expect(within(ana).queryByText('Invitación enviada')).toBeNull();
    const beto = await row('beto@x.com');
    expect(within(beto).getAllByText('beto@x.com')).toHaveLength(1);
    expect(within(beto).getByRole('combobox', { name: 'Rol de beto@x.com' })).toHaveValue('communicator');
    expect(within(beto).getByText('Invitación enviada')).toBeInTheDocument();
  });

  // jsdom no mide: se controla cómo están agrupados.
  test('en el celular el rol va en su propio renglón, para que se lea el mail', async () => {
    mount();
    const beto = await row('beto@x.com');
    const texts = within(beto).getByRole('combobox', { name: 'Rol de beto@x.com' }).parentElement;
    expect(texts).toHaveClass('min-w-0', 'flex-col', 'sm:flex-row');
    expect(texts).toContainElement(within(beto).getByText('beto@x.com'));
  });

  test('invitar por email con un rol: llama a la API y la persona aparece en la lista', async () => {
    const invite = vi.spyOn(api.team, 'invite').mockResolvedValue({ member: invited('m3', 'caro@x.com', 'communicator') });
    mount();
    await row('Ana');
    fireEvent.change(screen.getByLabelText('Email de la persona'), { target: { value: 'caro@x.com' } });
    fireEvent.change(screen.getByLabelText('Rol'), { target: { value: 'communicator' } });
    fireEvent.click(screen.getByRole('button', { name: 'Invitar' }));
    await waitFor(() => expect(invite).toHaveBeenCalledWith('caro@x.com', 'communicator'));
    expect(await row('caro@x.com')).toBeInTheDocument();
    expect(screen.getByLabelText('Email de la persona')).toHaveValue('');
    expect(screen.getByRole('status')).toHaveTextContent('Invitaste a caro@x.com');   // la fila aparece abajo de todo
  });

  test('si el backend no puede invitar, se muestra su mensaje', async () => {
    vi.spyOn(api.team, 'invite').mockRejectedValue(new ApiError('No hay ninguna cuenta con ese email. Pedile que se registre como voluntario.', 404));
    mount();
    await row('Ana');
    fireEvent.change(screen.getByLabelText('Email de la persona'), { target: { value: 'nadie@x.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Invitar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No hay ninguna cuenta con ese email');
  });

  test('cambiar el rol', async () => {
    const setRole = vi.spyOn(api.team, 'setRole').mockResolvedValue({ member: m('m1', 'Ana', 'communicator') });
    mount();
    fireEvent.change(within(await row('Ana')).getByRole('combobox', { name: 'Rol de Ana' }), { target: { value: 'communicator' } });
    await waitFor(() => expect(setRole).toHaveBeenCalledWith('m1', 'communicator'));
    expect(within(await row('beto@x.com')).getByRole('combobox')).toHaveValue('communicator');
    expect(await screen.findByRole('status')).toHaveTextContent('El rol de Ana ahora es Comunicación');
  });

  test('si el rol no se puede cambiar, lo dice un aviso y no el formulario de invitar; la fila queda como estaba', async () => {
    vi.spyOn(api.team, 'setRole').mockRejectedValue(new ApiError('Esa persona no está en tu equipo', 404));
    mount();
    fireEvent.change(within(await row('Ana')).getByRole('combobox', { name: 'Rol de Ana' }), { target: { value: 'communicator' } });
    expect(await screen.findByRole('alert')).toHaveTextContent('Esa persona no está en tu equipo');
    expect(within(inviteForm()).queryByRole('alert')).toBeNull();
    expect(within(await row('Ana')).getByRole('combobox', { name: 'Rol de Ana' })).toHaveValue('coordinator');
  });

  test('si no se puede sacar a alguien, también: un aviso, y sigue en la lista', async () => {
    vi.spyOn(api.team, 'remove').mockRejectedValue(new TypeError('Failed to fetch'));
    mount();
    fireEvent.click(within(await row('Ana')).getByRole('button', { name: 'Sacar a Ana del equipo' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No pudimos sacar a Ana del equipo. Revisá tu conexión.');
    expect(within(inviteForm()).queryByRole('alert')).toBeNull();
    expect(await row('Ana')).toBeInTheDocument();
  });

  test('sacar a alguien pide confirmación; si se cancela, no pasa nada', async () => {
    const remove = vi.spyOn(api.team, 'remove').mockResolvedValue({ removed: true });
    confirm.mockResolvedValueOnce(false);
    mount();
    const quitar = () => within(screen.getByText('Ana').closest('li') as HTMLElement).getByRole('button', { name: 'Sacar a Ana del equipo' });
    await row('Ana');
    fireEvent.click(quitar());
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    expect(remove).not.toHaveBeenCalled();
    fireEvent.click(quitar());
    await waitFor(() => expect(remove).toHaveBeenCalledWith('m1'));
    await waitFor(() => expect(screen.queryByText('Ana')).toBeNull());
    expect(screen.getByText('beto@x.com')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Sacaste a Ana del equipo');
    // El botón se fue con la fila: el foco queda en la lista, y no al principio de la página.
    expect(screen.getByRole('region', { name: 'Tu equipo' })).toHaveFocus();
  });

  test('a quien todavía no aceptó se le cancela la invitación', async () => {
    const remove = vi.spyOn(api.team, 'remove').mockResolvedValue({ removed: true });
    mount();
    fireEvent.click(within(await row('beto@x.com')).getByRole('button', { name: 'Cancelar la invitación a beto@x.com' }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith('m2'));
    expect(confirm.mock.calls[0][0].title).toBe('¿Cancelar la invitación a beto@x.com?');
    await waitFor(() => expect(screen.queryByText('beto@x.com')).toBeNull());
    expect(screen.getByRole('status')).toHaveTextContent('Cancelaste la invitación a beto@x.com');
  });

  test('sin nadie todavía: lo explica', async () => {
    vi.mocked(api.team.members).mockResolvedValue({ members: [] });
    mount();
    expect(await screen.findByText(/Todavía no sumaste a nadie/)).toBeInTheDocument();
  });
});
