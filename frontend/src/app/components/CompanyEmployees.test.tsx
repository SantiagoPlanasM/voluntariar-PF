// src/app/components/CompanyEmployees.test.tsx — "Empleados" de la empresa (/company/empleados, §355).
//
// Criterio: lista a cada empleado con su cargo; del invitado se muestra solo el mail que se escribió y "Invitación enviada";
// el activo muestra sus horas certificadas y en cuántos voluntariados. Invitar manda email y cargo; el cargo se
// edita en la fila y se guarda al salir del campo (solo si cambió); sacar pide confirmación. Los errores del backend
// se muestran tal cual.
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { api, ApiError, CompanyEmployee } from '../../lib/api';

const { confirm } = vi.hoisted(() => ({ confirm: vi.fn() }));
vi.mock('../ui/UiProvider', async () => {
  const actual = await vi.importActual<typeof import('../ui/UiProvider')>('../ui/UiProvider');
  return { ...actual, useConfirm: () => confirm };
});
import { CompanyEmployees } from './CompanyEmployees';

const invited = (id: string, email: string, over: Partial<CompanyEmployee> = {}): CompanyEmployee =>
  ({ id, email, position: null, status: 'invited', created_at: '2026-11-26 12:00:00', ...over });
const active = (id: string, name: string, over: Partial<CompanyEmployee> = {}): CompanyEmployee =>
  ({ ...invited(id, `${id}@x.com`), user_id: `user-${id}`, name, avatar: null, status: 'active', ...over });
const ANA = active('e1', 'Ana', {
  position: 'Analista', total_hours: 12,
  participations: [{ project_id: 'p1', title: 'Huerta', ngo_name: 'Sustentando', hours: 12 }, { project_id: 'p2', title: 'Colecta', ngo_name: 'Banco', hours: 0 }],
});
const BETO = invited('e2', 'beto@x.com');
const mount = () => render(<MemoryRouter><CompanyEmployees /></MemoryRouter>);
const row = async (name: string) => (await screen.findByText(name)).closest('li') as HTMLElement;

beforeEach(() => {
  vi.restoreAllMocks();
  confirm.mockReset().mockResolvedValue(true);
  vi.spyOn(api.employees, 'list').mockResolvedValue({ employees: [ANA, BETO] });
});

describe('Empleados de la empresa', () => {
  test('el activo muestra cargo, horas y voluntariados; el invitado, solo que falta que acepte', async () => {
    mount();
    const ana = await row('Ana');
    expect(within(ana).getByRole('textbox', { name: 'Cargo de Ana' })).toHaveValue('Analista');
    expect(within(ana).getByText('12 h en 2 voluntariados')).toBeInTheDocument();
    expect(within(ana).queryByText('Invitación enviada')).toBeNull();
    const beto = await row('beto@x.com');
    expect(within(beto).getAllByText('beto@x.com')).toHaveLength(1);
    expect(within(beto).getByRole('textbox', { name: 'Cargo de beto@x.com' })).toHaveValue('');
    expect(within(beto).getByText('Invitación enviada')).toBeInTheDocument();
    expect(within(beto).queryByText(/ h en /)).toBeNull();
  });

  test('un activo sin voluntariados lo dice', async () => {
    vi.spyOn(api.employees, 'list').mockResolvedValue({ employees: [active('e3', 'Caro', { participations: [], total_hours: 0 })] });
    mount();
    expect(within(await row('Caro')).getByText('Todavía no participó en voluntariados')).toBeInTheDocument();
  });

  test('invitar con email y cargo: llama a la API y aparece en la lista', async () => {
    const invite = vi.spyOn(api.employees, 'invite').mockResolvedValue({ employee: invited('e4', 'dani@x.com', { position: 'Diseño' }) });
    mount();
    await row('Ana');
    fireEvent.change(screen.getByLabelText('Email de la persona'), { target: { value: ' dani@x.com ' } });
    fireEvent.change(screen.getByLabelText('Cargo (opcional)'), { target: { value: 'Diseño' } });
    fireEvent.click(screen.getByRole('button', { name: 'Invitar' }));
    await waitFor(() => expect(invite).toHaveBeenCalledWith('dani@x.com', 'Diseño'));
    expect(await row('dani@x.com')).toBeInTheDocument();
    expect(screen.getByLabelText('Email de la persona')).toHaveValue('');
  });

  test('el error del backend se muestra tal cual', async () => {
    vi.spyOn(api.employees, 'invite').mockRejectedValue(new ApiError('No hay ninguna cuenta con ese email. Pedile que se registre como voluntario.', 404));
    mount();
    await row('Ana');
    fireEvent.change(screen.getByLabelText('Email de la persona'), { target: { value: 'nadie@x.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Invitar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No hay ninguna cuenta con ese email');
  });

  test('el cargo se guarda al salir del campo, solo si cambió', async () => {
    const set = vi.spyOn(api.employees, 'setPosition').mockResolvedValue({ employee: { ...ANA, position: 'Líder' } });
    mount();
    const input = within(await row('Ana')).getByRole('textbox', { name: 'Cargo de Ana' });
    fireEvent.blur(input);
    expect(set).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: 'Líder' } });
    fireEvent.blur(input);
    await waitFor(() => expect(set).toHaveBeenCalledWith('e1', 'Líder'));
  });

  test('sacar pide confirmación; si se confirma, sale de la lista', async () => {
    const remove = vi.spyOn(api.employees, 'remove').mockResolvedValue({ removed: true });
    confirm.mockResolvedValueOnce(false);
    mount();
    const btn = within(await row('Ana')).getByRole('button', { name: 'Sacar a Ana' });
    fireEvent.click(btn);
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(remove).not.toHaveBeenCalled();
    fireEvent.click(btn);
    await waitFor(() => expect(remove).toHaveBeenCalledWith('e1'));
    await waitFor(() => expect(screen.queryByText('Ana')).toBeNull());
    expect(screen.getByText('beto@x.com')).toBeInTheDocument();
  });

  test('a quien todavía no aceptó se le cancela la invitación', async () => {
    const remove = vi.spyOn(api.employees, 'remove').mockResolvedValue({ removed: true });
    mount();
    fireEvent.click(within(await row('beto@x.com')).getByRole('button', { name: 'Cancelar la invitación a beto@x.com' }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith('e2'));
    expect(confirm.mock.calls[0][0].title).toBe('¿Cancelar la invitación a beto@x.com?');
    await waitFor(() => expect(screen.queryByText('beto@x.com')).toBeNull());
  });

  test('sin empleados: explica para qué sirve', async () => {
    vi.spyOn(api.employees, 'list').mockResolvedValue({ employees: [] });
    mount();
    expect(await screen.findByText(/Todavía no sumaste a nadie/)).toBeInTheDocument();
  });
});
