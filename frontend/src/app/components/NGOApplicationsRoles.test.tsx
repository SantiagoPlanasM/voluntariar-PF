// src/app/components/NGOApplicationsRoles.test.tsx — cupos por rol en Postulaciones (§360).
// Criterio de aceptación:
//  - con roles, cada postulación abierta muestra su rol ("Donde haga falta" si no tiene) y la ONG lo cambia (PATCH …/role);
//  - una pendiente con su rol lleno dice "Rol completo" y "Sumar un cupo" suma al rol (POST /projects/:id/slots);
//  - sin roles, con el voluntariado lleno: "Voluntariado completo" y "Sumar un cupo" sin rol;
//  - con roles, lleno y sin rol: no se puede sumar sin elegir uno (lo dice, sin botón);
//  - una aprobada no muestra "completo" (ya tiene su lugar); sin roles no hay selector;
//  - sin lugar, "Aprobar" está apagado, con el porqué a la vista; también en una rechazada;
//  - sumar un cupo lo confirma con un aviso, y "Aprobar" se prende;
//  - un error del backend se muestra.
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';
import { api, ApiError, ManagedProject, NgoEnrollment, NgoEnrollmentsPage } from '../../lib/api';
import { UiProvider } from '../ui/UiProvider';
import { NGOApplications } from './NGOApplications';

const app = (over: Partial<NgoEnrollment>): NgoEnrollment => ({
  id: 'e', user_id: 'u', project_id: 'p1', project_title: 'Huerta', status: 'pending', created_at: '2026-11-01 10:00:00',
  volunteer_name: 'Ana', volunteer_email: 'ana@x.com', interview: null, has_cv: false, phone: null, role_id: null, ...over,
} as NgoEnrollment);
const proj = (over: Partial<ManagedProject>): ManagedProject => ({
  id: 'p1', title: 'Huerta', status: 'active', volunteers_needed: 4, current_volunteers: 1, accepts_when_full: false,
  roles: [{ id: 'r1', name: 'Guía', slots: 2, filled: 1 }, { id: 'r2', name: 'Cocina', slots: 2, filled: 0 }], ...over,
});
const page = (enrollments: NgoEnrollment[], projects: ManagedProject[]): NgoEnrollmentsPage => ({
  ngo: { id: 'ngo-1', name: 'Sustentando' }, projects, enrollments, truncated: false,
});
const mount = () => render(
  <MemoryRouter initialEntries={['/ngo/postulaciones']}><UiProvider><Routes>
    <Route path="/ngo/postulaciones" element={<NGOApplications />} />
  </Routes></UiProvider></MemoryRouter>);
const row = (name: string) => screen.findByRole('article', { name });

beforeEach(() => { vi.restoreAllMocks(); });

describe('<NGOApplications />: cupos por rol (§360)', () => {
  test('muestra el rol de cada postulación y cambiarlo llama a setRole y recarga', async () => {
    const manage = vi.spyOn(api.enrollments, 'manage').mockResolvedValue(page(
      [app({ id: 'a', volunteer_name: 'Ana', role_id: 'r1' }), app({ id: 'b', volunteer_name: 'Bruno' })], [proj({})]));
    const setRole = vi.spyOn(api.enrollments, 'setRole').mockResolvedValue({ enrollment: { id: 'b', role_id: 'r2', role_name: 'Cocina' } });
    mount();
    const ana = within(await row('Ana')).getByLabelText('Rol') as HTMLSelectElement;
    expect(ana.value).toBe('r1');
    expect(within(ana).getByRole('option', { name: 'Guía · 1/2' })).toBeInTheDocument();
    const bruno = within(await row('Bruno')).getByLabelText('Rol') as HTMLSelectElement;
    expect(bruno.value).toBe('');
    expect(within(bruno).getByRole('option', { name: 'Donde haga falta' })).toBeInTheDocument();
    expect(manage).toHaveBeenCalledTimes(1);

    fireEvent.change(bruno, { target: { value: 'r2' } });
    await waitFor(() => expect(setRole).toHaveBeenCalledWith('b', 'r2'));
    await waitFor(() => expect(manage).toHaveBeenCalledTimes(2));
  });

  test('volver a "Donde haga falta" manda null', async () => {
    vi.spyOn(api.enrollments, 'manage').mockResolvedValue(page([app({ id: 'a', volunteer_name: 'Ana', role_id: 'r1' })], [proj({})]));
    const setRole = vi.spyOn(api.enrollments, 'setRole').mockResolvedValue({ enrollment: { id: 'a', role_id: null, role_name: null } });
    mount();
    fireEvent.change(within(await row('Ana')).getByLabelText('Rol'), { target: { value: '' } });
    await waitFor(() => expect(setRole).toHaveBeenCalledWith('a', null));
  });

  test('rol lleno en una pendiente: "Rol completo" y "Sumar un cupo" suma a ese rol', async () => {
    const full = proj({ roles: [{ id: 'r1', name: 'Guía', slots: 2, filled: 2 }, { id: 'r2', name: 'Cocina', slots: 2, filled: 0 }], current_volunteers: 2 });
    const manage = vi.spyOn(api.enrollments, 'manage').mockResolvedValue(page([app({ id: 'a', volunteer_name: 'Ana', role_id: 'r1' })], [full]));
    const addSlot = vi.spyOn(api.projects, 'addSlot').mockResolvedValue({ project: full });
    mount();
    const r = await row('Ana');
    expect(within(r).getByText('Rol completo')).toBeInTheDocument();
    fireEvent.click(within(r).getByRole('button', { name: 'Sumar un cupo a Guía en Huerta' }));
    await waitFor(() => expect(addSlot).toHaveBeenCalledWith('p1', 'r1'));
    await waitFor(() => expect(manage).toHaveBeenCalledTimes(2));
  });

  test('sin roles y lleno: "Voluntariado completo", sin selector, y "Sumar un cupo" sin rol', async () => {
    const full = proj({ roles: [], volunteers_needed: 3, current_volunteers: 3 });
    vi.spyOn(api.enrollments, 'manage').mockResolvedValue(page([app({ id: 'a', volunteer_name: 'Ana' })], [full]));
    const addSlot = vi.spyOn(api.projects, 'addSlot').mockResolvedValue({ project: full });
    mount();
    const r = await row('Ana');
    expect(within(r).queryByLabelText('Rol')).not.toBeInTheDocument();
    expect(within(r).getByText('Voluntariado completo')).toBeInTheDocument();
    fireEvent.click(within(r).getByRole('button', { name: 'Sumar un cupo en Huerta' }));
    await waitFor(() => expect(addSlot).toHaveBeenCalledWith('p1', undefined));
  });

  test('con roles, lleno y sin rol: pide elegir un rol y no ofrece sumar', async () => {
    const full = proj({ volunteers_needed: 4, current_volunteers: 4 });
    vi.spyOn(api.enrollments, 'manage').mockResolvedValue(page([app({ id: 'a', volunteer_name: 'Ana' })], [full]));
    mount();
    const r = await row('Ana');
    expect(within(r).getByText(/Voluntariado completo: elegí un rol para sumarle un cupo/)).toBeInTheDocument();
    expect(within(r).queryByRole('button', { name: /Sumar un cupo/ })).not.toBeInTheDocument();
  });

  test('una aprobada no dice "completo" aunque el rol esté lleno', async () => {
    const full = proj({ roles: [{ id: 'r1', name: 'Guía', slots: 1, filled: 1 }], volunteers_needed: 1, current_volunteers: 1 });
    vi.spyOn(api.enrollments, 'manage').mockResolvedValue(page([app({ id: 'a', volunteer_name: 'Ana', role_id: 'r1', status: 'approved' })], [full]));
    mount();
    fireEvent.click(await screen.findByRole('tab', { name: /Aprobadas/ }));
    const r = await row('Ana');
    expect(within(r).getByLabelText('Rol')).toBeInTheDocument();
    expect(within(r).queryByText(/completo/)).not.toBeInTheDocument();
  });

  test('una rechazada no muestra el rol (solo pendientes y aprobadas)', async () => {
    vi.spyOn(api.enrollments, 'manage').mockResolvedValue(page([app({ id: 'a', volunteer_name: 'Ana', role_id: 'r1', status: 'rejected' })], [proj({})]));
    mount();
    fireEvent.click(await screen.findByRole('tab', { name: /Rechazadas/ }));
    expect(within(await row('Ana')).queryByLabelText('Rol')).not.toBeInTheDocument();
  });

  const GUIA_LLENO = [{ id: 'r1', name: 'Guía', slots: 2, filled: 2 }, { id: 'r2', name: 'Cocina', slots: 2, filled: 0 }];
  test.each([
    ['su rol completo', { role_id: 'r1' }, { roles: GUIA_LLENO, current_volunteers: 2 }, 'Rol completo'],
    ['el voluntariado completo, sin roles', {}, { roles: [], volunteers_needed: 3, current_volunteers: 3 }, 'Voluntariado completo'],
    ['el voluntariado completo, con roles y sin elegir', {}, { current_volunteers: 4 }, 'Voluntariado completo: elegí un rol para sumarle un cupo'],
    ['otro rol completo', { role_id: 'r2' }, { roles: GUIA_LLENO, current_volunteers: 2 }, null],
    ['con lugar', {}, {}, null],
  ])('"Aprobar" sabe si hay lugar: %s', async (_, over, project, why) => {
    vi.spyOn(api.enrollments, 'manage').mockResolvedValue(page([app({ id: 'a', ...over })], [proj(project)]));
    mount();
    const r = await row('Ana');
    const approve = within(r).getByRole('button', { name: 'Aprobar a Ana' });
    if (why) { expect(approve).toBeDisabled(); expect(within(r).getByText(why)).toBeVisible(); }
    else { expect(approve).toBeEnabled(); expect(r).not.toHaveTextContent('completo'); }
    expect(within(r).getByRole('button', { name: 'Rechazar a Ana' })).toBeEnabled();
  });

  test('una rechazada sin lugar: "Aprobar" apagado y por qué, sin pedirle que elija un rol (ahí no se puede)', async () => {
    vi.spyOn(api.enrollments, 'manage').mockResolvedValue(page([app({ id: 'a', status: 'rejected' })], [proj({ current_volunteers: 4 })]));
    mount();
    fireEvent.click(await screen.findByRole('tab', { name: /Rechazadas/ }));
    const r = await row('Ana');
    expect(within(r).getByRole('button', { name: 'Aprobar a Ana' })).toBeDisabled();
    expect(within(r).getByText('Voluntariado completo')).toBeVisible();
    expect(r).not.toHaveTextContent('elegí un rol');
  });

  test.each([
    ['a un rol', { role_id: 'r1' }, { roles: GUIA_LLENO, current_volunteers: 2 }, { roles: [{ ...GUIA_LLENO[0], slots: 3 }, GUIA_LLENO[1]], current_volunteers: 2 }, 'Sumaste un cupo a Guía en "Huerta"'],
    ['al voluntariado', {}, { roles: [], current_volunteers: 4 }, { roles: [], volunteers_needed: 5, current_volunteers: 4 }, 'Sumaste un cupo en "Huerta"'],
  ])('sumar un cupo %s lo confirma con un aviso y prende "Aprobar"', async (_, over, before, after, text) => {
    const manage = vi.spyOn(api.enrollments, 'manage').mockResolvedValue(page([app({ id: 'a', ...over })], [proj(before)]));
    vi.spyOn(api.projects, 'addSlot').mockImplementation(async () => {
      manage.mockResolvedValue(page([app({ id: 'a', ...over })], [proj(after)]));
      return { project: proj(after) };
    });
    mount();
    fireEvent.click(within(await row('Ana')).getByRole('button', { name: /^Sumar un cupo/ }));
    expect(await screen.findByText(text)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Aprobar a Ana' })).toBeEnabled());
    expect(screen.queryByText(/completo/)).not.toBeInTheDocument();
  });

  test('si el cupo no se pudo sumar, dice por qué y no lo da por hecho', async () => {
    vi.spyOn(api.enrollments, 'manage').mockResolvedValue(page([app({ id: 'a' })], [proj({ roles: [], current_volunteers: 4 })]));
    vi.spyOn(api.projects, 'addSlot').mockRejectedValue(new ApiError('Los cupos pueden ser hasta 1000', 400));
    mount();
    fireEvent.click(within(await row('Ana')).getByRole('button', { name: /^Sumar un cupo/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Los cupos pueden ser hasta 1000');
    expect(screen.queryByText(/Sumaste/)).not.toBeInTheDocument();
  });

  test('con lugar libre no aparece "Sumar un cupo"', async () => {
    vi.spyOn(api.enrollments, 'manage').mockResolvedValue(page([app({ id: 'a', volunteer_name: 'Ana', role_id: 'r2' })], [proj({})]));
    mount();
    const r = await row('Ana');
    expect(within(r).queryByRole('button', { name: /Sumar un cupo/ })).not.toBeInTheDocument();
  });

  test('si el backend rechaza el cambio de rol, muestra el mensaje', async () => {
    vi.spyOn(api.enrollments, 'manage').mockResolvedValue(page([app({ id: 'a', volunteer_name: 'Ana', status: 'pending' })], [proj({})]));
    vi.spyOn(api.enrollments, 'setRole').mockRejectedValue(new ApiError('El rol "Guía" está completo', 409));
    mount();
    fireEvent.change(within(await row('Ana')).getByLabelText('Rol'), { target: { value: 'r1' } });
    expect(await screen.findByRole('alert')).toHaveTextContent('El rol "Guía" está completo');
  });
});
