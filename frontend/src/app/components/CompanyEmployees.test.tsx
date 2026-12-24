// src/app/components/CompanyEmployees.test.tsx — "Empleados" de la empresa (/company/empleados, §355).
//
// Criterio: lista a cada empleado con su cargo; del invitado se muestra solo el mail que se escribió y "Invitación enviada";
// el activo muestra sus horas certificadas y en cuántos voluntariados. Invitar manda email y cargo; el cargo se
// edita en la fila y se guarda con Enter o al salir del campo (solo si cambió), con un aviso; Escape vuelve al guardado y, si
// no se puede guardar, el error sale en esa fila. Sacar pide confirmación. Los errores del backend se muestran tal cual.
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { api, ApiError, CompanyEmployee } from '../../lib/api';

const { confirm } = vi.hoisted(() => ({ confirm: vi.fn() }));
vi.mock('../ui/UiProvider', async () => {
  const actual = await vi.importActual<typeof import('../ui/UiProvider')>('../ui/UiProvider');
  return { ...actual, useConfirm: () => confirm };
});
import { UiProvider } from '../ui/UiProvider';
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
const mount = () => render(<MemoryRouter><UiProvider><CompanyEmployees /></UiProvider></MemoryRouter>);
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

  test('el activo: se abre en qué voluntariados participa, con la ONG y las horas de cada uno', async () => {
    mount();
    const ana = await row('Ana');
    expect(within(ana).getByText('Huerta')).not.toBeVisible();
    fireEvent.click(within(ana).getByText('Ver los 2 voluntariados'));
    expect(within(ana).getByRole('link', { name: 'Huerta' })).toBeVisible();
    expect(within(ana).getByRole('link', { name: 'Huerta' })).toHaveAttribute('href', '/project/p1');
    expect(within(ana).getByRole('link', { name: 'Huerta' })).toHaveClass('min-h-6', 'wrap-anywhere');   // 24 px: lo mínimo para tocarlo sin errarle; y un link pegado en el título corta
    expect(within(ana).getByText('Sustentando · 12 h')).toBeVisible();
    expect(within(ana).getByText('Banco · todavía sin horas')).toBeVisible();
  });

  test('con uno solo lo dice en singular, y las horas van con coma', async () => {
    vi.spyOn(api.employees, 'list').mockResolvedValue({ employees: [{ ...ANA, total_hours: 5.5, participations: [{ project_id: 'p1', title: 'Huerta', ngo_name: 'Sustentando', hours: 5.5 }] }] });
    mount();
    const ana = await row('Ana');
    expect(within(ana).getByText('5,5 h en 1 voluntariado')).toBeInTheDocument();
    expect(within(ana).getByText('Ver el voluntariado')).toBeInTheDocument();
    expect(within(ana).getByText('Sustentando · 5,5 h')).toBeInTheDocument();
  });

  test('sin voluntariados, o si todavía no aceptó, no hay nada para abrir', async () => {
    vi.spyOn(api.employees, 'list').mockResolvedValue({ employees: [{ ...ANA, participations: [], total_hours: 0 }, BETO] });
    mount();
    await row('Ana');
    expect(screen.queryByText(/^Ver /)).toBeNull();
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

  describe('el cargo', () => {
    const saves = () => vi.spyOn(api.employees, 'setPosition').mockImplementation(async (_, position) => ({ employee: { ...ANA, position } }));
    const field = async () => {
      mount();
      return within(await row('Ana')).getByRole('textbox', { name: 'Cargo de Ana' });
    };
    const type = (input: HTMLElement, value: string) => fireEvent.change(input, { target: { value } });

    test('se guarda al salir del campo, solo si cambió, y un aviso lo dice', async () => {
      const set = saves();
      const input = await field();
      fireEvent.blur(input);
      expect(set).not.toHaveBeenCalled();
      type(input, ' Líder ');
      fireEvent.blur(input);
      expect(await screen.findByText('Guardaste el cargo de Ana')).toBeInTheDocument();
      expect(set.mock.calls).toEqual([['e1', 'Líder']]);
      expect(input).toHaveValue('Líder');
    });

    test('Enter lo guarda, y salir del campo después no lo manda de nuevo', async () => {
      const set = saves();
      const input = await field();
      type(input, 'Líder');
      fireEvent.keyDown(input, { key: 'Enter' });
      fireEvent.blur(input);                              // con el pedido todavía en camino
      expect(await screen.findByText('Guardaste el cargo de Ana')).toBeInTheDocument();
      fireEvent.blur(input);                              // y con la respuesta
      expect(set.mock.calls).toEqual([['e1', 'Líder']]);
    });

    test('lo que se escribe mientras se guarda no se pisa con la respuesta', async () => {
      const set = saves();
      const input = await field();
      type(input, 'Líder');
      fireEvent.keyDown(input, { key: 'Enter' });
      type(input, 'Líder de datos');
      await screen.findByText('Guardaste el cargo de Ana');
      expect(input).toHaveValue('Líder de datos');
      fireEvent.blur(input);
      await waitFor(() => expect(set).toHaveBeenLastCalledWith('e1', 'Líder de datos'));
    });

    test('Escape vuelve al guardado, y salir del campo no manda nada', async () => {
      const set = saves();
      const input = await field();
      type(input, 'Líder');
      fireEvent.keyDown(input, { key: 'Escape' });
      expect(input).toHaveValue('Analista');
      fireEvent.blur(input);
      expect(set).not.toHaveBeenCalled();
    });

    test('si no se puede guardar, el error sale en esa fila y no en el formulario de invitar; lo escrito queda', async () => {
      const set = vi.spyOn(api.employees, 'setPosition').mockRejectedValue(new ApiError('Esa persona no es empleada de tu empresa', 404));
      const input = await field();
      type(input, 'Líder');
      fireEvent.keyDown(input, { key: 'Enter' });
      const ana = await row('Ana');
      expect(await within(ana).findByRole('alert')).toHaveTextContent('Esa persona no es empleada de tu empresa');
      expect(screen.getAllByRole('alert')).toHaveLength(1);
      expect(screen.queryByText('Guardaste el cargo de Ana')).not.toBeInTheDocument();
      expect(input).toHaveValue('Líder');
      expect(input).toBeInvalid();
      expect(input).toHaveAccessibleDescription('Esa persona no es empleada de tu empresa');
      fireEvent.blur(input);                              // vuelve a probar
      await waitFor(() => expect(set).toHaveBeenCalledTimes(2));
      await within(ana).findByRole('alert');
      fireEvent.keyDown(input, { key: 'Escape' });
      expect(within(ana).queryByRole('alert')).toBeNull();
      expect(input).toBeValid();
    });

    test('después de un error, escribir de nuevo el que estaba también lo saca, sin otro pedido', async () => {
      const set = vi.spyOn(api.employees, 'setPosition').mockRejectedValue(new ApiError('Esa persona no es empleada de tu empresa', 404));
      const input = await field();
      type(input, 'Líder');
      fireEvent.blur(input);
      await screen.findByRole('alert');
      type(input, 'Analista');
      fireEvent.blur(input);
      expect(screen.queryByRole('alert')).toBeNull();
      expect(set).toHaveBeenCalledTimes(1);
    });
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
    expect(screen.getByRole('status')).toHaveTextContent('Sacaste a Ana de tus empleados');
    expect(screen.getByRole('region', { name: 'Tus empleados' })).toHaveFocus();   // el botón se fue con la fila
  });

  test('si no se la puede sacar, lo dice un aviso y no el formulario de invitar; sigue en la lista', async () => {
    vi.spyOn(api.employees, 'remove').mockRejectedValue(new TypeError('Failed to fetch'));
    mount();
    fireEvent.click(within(await row('Ana')).getByRole('button', { name: 'Sacar a Ana' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No pudimos sacar a Ana de tus empleados. Revisá tu conexión.');
    expect(within(screen.getByRole('button', { name: 'Invitar' }).closest('form')!).queryByRole('alert')).toBeNull();
    expect(await row('Ana')).toBeInTheDocument();
  });

  test('a quien todavía no aceptó se le cancela la invitación', async () => {
    const remove = vi.spyOn(api.employees, 'remove').mockResolvedValue({ removed: true });
    mount();
    fireEvent.click(within(await row('beto@x.com')).getByRole('button', { name: 'Cancelar la invitación a beto@x.com' }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith('e2'));
    expect(confirm.mock.calls[0][0].title).toBe('¿Cancelar la invitación a beto@x.com?');
    await waitFor(() => expect(screen.queryByText('beto@x.com')).toBeNull());
    expect(screen.getByRole('status')).toHaveTextContent('Cancelaste la invitación a beto@x.com');
  });

  test('sin empleados: explica para qué sirve', async () => {
    vi.spyOn(api.employees, 'list').mockResolvedValue({ employees: [] });
    mount();
    expect(await screen.findByText(/Todavía no sumaste a nadie/)).toBeInTheDocument();
  });
});
