// src/app/components/CompanySection.test.tsx — "Empresas" del voluntario (§355): las invitaciones de empresas
// (aceptar o rechazar) y las empresas de las que es empleado (con "Dejar"). En el perfil y en Configuración. Sin
// datos, o si falla la carga, no se muestra nada (la mayoría no tiene ninguna).
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { api, CompanyEmployment } from '../../lib/api';

const { confirm } = vi.hoisted(() => ({ confirm: vi.fn() }));
vi.mock('../ui/UiProvider', async () => {
  const actual = await vi.importActual<typeof import('../ui/UiProvider')>('../ui/UiProvider');
  return { ...actual, useConfirm: () => confirm };
});
import { CompanySection } from './CompanySection';

const job = (company_id: string, company_name: string, over: Partial<CompanyEmployment> = {}): CompanyEmployment =>
  ({ company_id, company_name, company_logo: null, position: null, status: 'invited', ...over });
const mount = () => render(<MemoryRouter><CompanySection /></MemoryRouter>);
const row = async (name: string) => (await screen.findByText(name)).closest('li') as HTMLElement;

beforeEach(() => {
  vi.restoreAllMocks();
  confirm.mockReset().mockResolvedValue(true);
});

describe('Empresas del voluntario', () => {
  test('sin empresas, o si falla la carga: no se dibuja nada', async () => {
    const mine = vi.spyOn(api.employees, 'mine').mockResolvedValue({ employments: [] });
    const { container, unmount } = mount();
    await waitFor(() => expect(mine).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
    unmount();
    vi.spyOn(api.employees, 'mine').mockRejectedValue(new Error('red'));
    const second = mount();
    await waitFor(() => expect(api.employees.mine).toHaveBeenCalled());
    expect(second.container).toBeEmptyDOMElement();
  });

  test('una respuesta sin la lista no rompe la pantalla: no se dibuja nada', async () => {
    const mine = vi.spyOn(api.employees, 'mine').mockResolvedValue({} as never);
    const { container } = mount();
    await waitFor(() => expect(mine).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  test('invitación: dice qué ve la empresa si acepta; aceptar la deja activa', async () => {
    vi.spyOn(api.employees, 'mine').mockResolvedValue({ employments: [job('c1', 'TechCorp', { position: 'Analista' })] });
    const accept = vi.spyOn(api.employees, 'accept').mockResolvedValue({ employment: job('c1', 'TechCorp', { position: 'Analista', status: 'active' }) });
    mount();
    const li = await row('TechCorp');
    expect(within(li).getByText(/Te sumó como empleado: Analista/)).toBeInTheDocument();
    expect(screen.getByText(/ve en qué voluntariados participás y tus horas/)).toBeInTheDocument();
    fireEvent.click(within(li).getByRole('button', { name: 'Aceptar invitación de TechCorp' }));
    await waitFor(() => expect(accept).toHaveBeenCalledWith('c1'));
    expect(await within(li).findByRole('button', { name: 'Dejar de ser empleado de TechCorp' })).toBeInTheDocument();
  });

  test('rechazar una invitación no pide confirmación; dejar un empleo, sí', async () => {
    vi.spyOn(api.employees, 'mine').mockResolvedValue({ employments: [job('c1', 'TechCorp'), job('c2', 'Agro SA', { status: 'active' })] });
    const leave = vi.spyOn(api.employees, 'leave').mockResolvedValue({ removed: true });
    mount();
    fireEvent.click(within(await row('TechCorp')).getByRole('button', { name: 'Rechazar invitación de TechCorp' }));
    await waitFor(() => expect(leave).toHaveBeenCalledWith('c1'));
    expect(confirm).not.toHaveBeenCalled();
    fireEvent.click(within(await row('Agro SA')).getByRole('button', { name: 'Dejar de ser empleado de Agro SA' }));
    await waitFor(() => expect(leave).toHaveBeenCalledWith('c2'));
    expect(confirm).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByText('Agro SA')).toBeNull());
  });
});
