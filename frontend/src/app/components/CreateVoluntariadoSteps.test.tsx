// T8 de la revisión contra DESIGN.md (→ Crear un voluntariado): el alta en cinco pasos.
//   1. Lo básico: título, foto, categoría, tipo y modalidad.  2. Cuándo y dónde.  3. Personas: cupos, roles,
//   requisitos y costo por persona.  4. Dinero (opcional).  5. Revisar: la tarjeta tal como se ve en el feed y "Publicar".
// Barra de progreso fina en `ink` (sin pastillas de pasos), título del paso de 22 px, "Continuar" fijo abajo y
// "Atrás" como texto. Se guarda como borrador al salir (en este navegador, solo el alta, sin la foto).
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { UiProvider } from '../ui/UiProvider';

vi.mock('../../lib/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u-ngo', name: 'Ana', email: 'o@x.com', role: 'ngo' }, account: { name: 'Río Limpio', avatar: null } }),
}));
vi.mock('../../lib/api', async () => {
  const actual = await vi.importActual<typeof import('../../lib/api')>('../../lib/api');
  return { ...actual, api: { ...actual.api, projects: { ...actual.api.projects, get: vi.fn(), update: vi.fn(), create: vi.fn(), uploadPhoto: vi.fn() } } };
});

import { api } from '../../lib/api';
import { CreateVoluntariado } from './CreateVoluntariado';
import { draftKey, saveDraft } from '../volunteering/projectDraft';
import { EMPTY_FORM } from '../volunteering/projectForm';

const create = vi.mocked(api.projects.create);
const get = vi.mocked(api.projects.get);
const update = vi.mocked(api.projects.update);
window.scrollTo = vi.fn() as never;

const fill = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const continuar = () => click(/^Continuar/);
// El primero: en Revisar, la tarjeta del feed trae su propio h2.
const stepTitle = () => screen.getAllByRole('heading', { level: 2 })[0].textContent;

const routes = (entry = '/ngo/create') => render(
  <UiProvider><MemoryRouter initialEntries={[entry]}><Routes>
    <Route path="/ngo/create" element={<CreateVoluntariado />} />
    <Route path="/ngo/dashboard/project/:projectId/editar" element={<CreateVoluntariado />} />
    <Route path="/ngo/dashboard/project/:projectId" element={<p>Detalle del voluntariado</p>} />
    <Route path="/ngo/dashboard" element={<p>Panel de la ONG</p>} />
  </Routes></MemoryRouter></UiProvider>);

/** Lo básico completo (fugaz y remoto, para no pedir el pin del mapa). */
const basico = () => {
  fill('Título del voluntariado', 'Limpieza del río');
  fill('Descripción corta', 'Juntamos residuos en la costanera');
  click(/Remoto/);
};
const hastaRevisar = () => {
  routes();
  basico(); continuar();
  fill('Duración del evento', '1 jornada'); continuar();
  fill('Voluntarios necesarios', '10'); continuar();
  fill('Meta de financiamiento', '50000'); continuar();
};

beforeEach(() => {
  localStorage.clear();
  create.mockReset().mockResolvedValue({ project: { id: 'nuevo' } as never });
  get.mockReset();
  update.mockReset().mockResolvedValue({ project: {} as never });
});

describe('crear un voluntariado en cinco pasos', () => {
  test('los pasos y su título: Lo básico, Cuándo y dónde, Personas, Dinero y Revisar', () => {
    routes();
    expect(screen.getByRole('heading', { level: 1, name: 'Nuevo voluntariado' })).toBeInTheDocument();
    const bar = screen.getByRole('progressbar');
    const seen: string[] = [];
    seen.push(stepTitle()!);
    expect(bar).toHaveAttribute('aria-valuenow', '1');
    expect(bar).toHaveAttribute('aria-valuemax', '5');
    basico(); continuar(); seen.push(stepTitle()!);
    fill('Duración del evento', '1 jornada'); continuar(); seen.push(stepTitle()!);
    fill('Voluntarios necesarios', '10'); continuar(); seen.push(stepTitle()!);
    continuar(); seen.push(stepTitle()!);
    expect(seen).toEqual(['Lo básico', 'Cuándo y dónde', 'Personas', 'Dinero', 'Revisar']);
    expect(bar).toHaveAttribute('aria-valuenow', '5');
    expect(bar).toHaveAttribute('aria-valuetext', 'Paso 5 de 5: Revisar');
    expect(screen.queryByRole('button', { name: /^Continuar/ })).toBeNull();
  });

  test('Lo básico tiene la foto, la categoría, el tipo y la modalidad', () => {
    routes();
    expect(screen.getByLabelText('Elegir una foto para el voluntariado')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Salud' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Sostenido/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Híbrido/ })).toBeInTheDocument();
    expect(screen.queryByLabelText('Voluntarios necesarios')).toBeNull();
    expect(screen.queryByLabelText('Meta de financiamiento')).toBeNull();
  });

  test('los cupos se piden en Personas: sin ellos no pasa a Dinero', () => {
    routes();
    basico(); continuar();
    expect(screen.queryByLabelText('Voluntarios necesarios')).toBeNull();
    fill('Duración del evento', '1 jornada'); continuar();
    expect(stepTitle()).toBe('Personas');
    expect(screen.getByLabelText('Costo por persona')).toBeInTheDocument();
    expect(screen.getByLabelText('Rol personalizado')).toBeInTheDocument();
    continuar();
    expect(stepTitle()).toBe('Personas');
    expect(screen.getByText('¿Cuántos voluntarios necesitás?')).toBeInTheDocument();
  });

  // jsdom no mide: se comprueban las clases. Con el ícono al lado, a 375 px "Presencial" terminaba 15 px afuera de su botón.
  test.each(['Presencial', 'Remoto', 'Híbrido'])('Modalidad "%s": en el celular, el ícono arriba y el texto abajo', name => {
    routes();
    const label = within(screen.getByRole('button', { name: new RegExp(`^${name}`) })).getByText(name);
    expect(label).toHaveClass('text-[13px]', 'sm:text-[15px]');
    expect(label.parentElement).toHaveClass('flex-col', 'sm:flex-row');
  });

  test('en el alta no hay "Guardar cambios" (eso es de la edición): se publica en Revisar', () => {
    routes();
    expect(screen.queryByRole('button', { name: 'Guardar cambios' })).toBeNull();
    basico(); continuar();
    expect(screen.queryByRole('button', { name: 'Guardar cambios' })).toBeNull();
  });

  test('"Atrás" es un botón de texto que vuelve un paso sin perder lo cargado', () => {
    routes();
    expect(screen.queryByRole('button', { name: 'Atrás' })).toBeNull();
    basico(); continuar();
    click('Atrás');
    expect(stepTitle()).toBe('Lo básico');
    expect(screen.getByLabelText('Título del voluntariado')).toHaveValue('Limpieza del río');
  });

  test('Revisar muestra la tarjeta del feed con lo cargado, y publica desde ahí', async () => {
    hastaRevisar();
    const preview = screen.getByRole('region', { name: 'Así se va a ver en el feed' });
    expect(within(preview).getByText('Limpieza del río')).toBeInTheDocument();
    expect(within(preview).getByText('Río Limpio')).toBeInTheDocument();   // la ONG de la cuenta, no la persona
    // La tarjeta no se puede tocar: su envoltura directa es `inert` (la tarjeta usa `inert` adentro, en lo plegado).
    expect(preview.querySelector(':scope > [inert]')).not.toBeNull();
    click('Publicar voluntariado');
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0][0]).toMatchObject({ title: 'Limpieza del río', modality: 'remoto', volunteers_needed: 10, funding_goal: 50000 });
    expect(await screen.findByText('Panel de la ONG')).toBeInTheDocument();
  });

  test('sin el estilo viejo: ni la paleta vieja, ni sombras, ni pastillas de pasos', () => {
    const src = readFileSync(join(process.cwd(), 'src/app/components/CreateVoluntariado.tsx'), 'utf8');
    expect(src).not.toMatch(/(?<![\w-])[a-z]+-(gray|blue|emerald|red|green)-\d/);
    expect(src).not.toMatch(/(?<![\w-])(bg-white|shadow-sm|shadow-md|shadow-\[)/);
    expect(src).not.toMatch(/STEPS\.map/);
  });
});

describe('borrador del alta', () => {
  test('lo cargado queda guardado al salir y vuelve al entrar, con el paso en que estaba', () => {
    const first = routes();
    basico(); continuar();
    first.unmount();
    routes();
    expect(screen.getByRole('status')).toHaveTextContent('Seguís con el borrador');
    expect(stepTitle()).toBe('Cuándo y dónde');
    click('Atrás');
    expect(screen.getByLabelText('Título del voluntariado')).toHaveValue('Limpieza del río');
  });

  test('"Empezar de nuevo" borra el borrador', () => {
    const first = routes();
    basico();
    first.unmount();
    routes();
    click('Empezar de nuevo');
    expect(screen.getByLabelText('Título del voluntariado')).toHaveValue('');
    expect(localStorage.getItem(draftKey('u-ngo'))).toBeNull();
    expect(screen.queryByText(/Seguís con el borrador/)).toBeNull();
  });

  test('al publicar, el borrador se borra', async () => {
    hastaRevisar();
    expect(localStorage.getItem(draftKey('u-ngo'))).not.toBeNull();
    click('Publicar voluntariado');
    expect(await screen.findByText('Panel de la ONG')).toBeInTheDocument();
    expect(localStorage.getItem(draftKey('u-ngo'))).toBeNull();
  });

  test('si al publicar falta algo de un paso anterior, vuelve a ese paso con el error', async () => {
    saveDraft('u-ngo', { form: { ...EMPTY_FORM, title: 'ab', modality: 'remoto', duration: '1 jornada', volunteers_needed: '5' }, roles: [], requirements: [], coords: null, imagePosition: 'center', step: 5, moneyUses: [] });
    routes();
    expect(stepTitle()).toBe('Revisar');
    click('Publicar voluntariado');
    expect(stepTitle()).toBe('Lo básico');
    expect(screen.getByText('Mínimo 3 caracteres')).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
  });

  test('editar no usa borrador', async () => {
    get.mockResolvedValue({ project: {
      id: 'p1', ngo_id: 'n1', title: 'Jornada de limpieza', description: 'Limpiamos la costa de la laguna', category: 'Medio Ambiente',
      location: 'Remoto', modality: 'remoto', type: 'fugaz', duration: '1 jornada', volunteers_needed: 10, current_volunteers: 0,
      funding_goal: 0, current_funding: 0, cost_per_person: 0, roles_needed: [], requirements: [], status: 'active', can_manage: true,
    } as never });
    routes('/ngo/dashboard/project/p1/editar');
    await screen.findByRole('heading', { level: 1, name: 'Editar voluntariado' });
    fill('Título del voluntariado', 'Otro título');
    continuar();
    expect(localStorage.getItem(draftKey('u-ngo'))).toBeNull();
    expect(screen.queryByText(/Seguís con el borrador/)).toBeNull();
  });
});
