// src/app/components/CreateVoluntariadoDone.test.tsx — publicar o guardar termina con un aviso.
//
// Las dos llevan a otra pantalla, y en el celular el Panel se ve igual que antes de publicar: el voluntariado nuevo queda en la
// lista, abajo de todo. Sin el aviso no se sabe si salió.
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';

vi.mock('../../lib/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u-ngo', name: 'ONG', email: 'o@x.com', role: 'ngo' } }) }));
vi.mock('../../lib/imageCompress', async () => {
  const actual = await vi.importActual<typeof import('../../lib/imageCompress')>('../../lib/imageCompress');
  return { ...actual, compressImage: vi.fn(async (f: File) => f) };
});
import { api, ApiError } from '../../lib/api';
import { UiProvider } from '../ui/UiProvider';
import { CreateVoluntariado } from './CreateVoluntariado';

window.scrollTo = vi.fn() as never;
URL.createObjectURL = vi.fn(() => 'blob:vista-previa');
URL.revokeObjectURL = vi.fn();

const PROJECT = {
  id: 'p1', title: 'Jornada de limpieza', description: 'Limpiamos la costa de la laguna', category: 'Medio Ambiente',
  location: 'Remoto', modality: 'remoto', type: 'fugaz', duration: '1 jornada', volunteers_needed: 10, current_volunteers: 0,
  roles_needed: [], requirements: [], status: 'active', can_manage: true,
};

const abrir = (entry: string) => render(
  <UiProvider><MemoryRouter initialEntries={[entry]}><Routes>
    <Route path="/ngo/create" element={<CreateVoluntariado />} />
    <Route path="/ngo/dashboard/project/:projectId/editar" element={<CreateVoluntariado />} />
    <Route path="/ngo/dashboard/project/:projectId" element={<p>Detalle del voluntariado</p>} />
    <Route path="/ngo/dashboard" element={<p>Panel de la ONG</p>} />
    <Route path="/project/:id" element={<p>Página del voluntariado</p>} />
  </Routes></MemoryRouter></UiProvider>);
const fill = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const elegirFoto = () => fireEvent.change(screen.getByLabelText('Elegir una foto para el voluntariado'),
  { target: { files: [new File(['x'], 'foto.jpg', { type: 'image/jpeg' })] } });

const publicar = (antes: () => void = () => {}) => {
  abrir('/ngo/create');
  fill('Título del voluntariado', 'Limpieza del río');
  fill('Descripción corta', 'Juntamos residuos en la costanera');
  click(/Remoto/);
  antes();
  click(/^Continuar/);
  fill('Duración del evento', '1 jornada');
  click(/^Continuar/);
  fill('Voluntarios necesarios', '10');
  click(/^Continuar/);
  click(/^Continuar/);
  click('Publicar voluntariado');
};
const editar = async (antes: () => void = () => {}) => {
  abrir('/ngo/dashboard/project/p1/editar');
  await screen.findByRole('heading', { name: 'Editar voluntariado' });
  fill('Título del voluntariado', 'Jornada de limpieza en la laguna');
  antes();
  click('Guardar cambios');
};

beforeEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  vi.spyOn(api.projects, 'get').mockResolvedValue({ project: PROJECT } as never);
  vi.spyOn(api.projects, 'create').mockResolvedValue({ project: { ...PROJECT, id: 'p9' } } as never);
  vi.spyOn(api.projects, 'update').mockResolvedValue({ project: PROJECT } as never);
  vi.spyOn(api.projects, 'uploadPhoto').mockRejectedValue(new ApiError('La subida de fotos no está disponible por el momento', 503));
});

describe('Publicar un voluntariado', () => {
  test('lo dice, con el título, y deja ir a verlo', async () => {
    publicar();
    expect(await screen.findByText('Publicaste "Limpieza del río"')).toBeInTheDocument();
    expect(await screen.findByText('Panel de la ONG')).toBeInTheDocument();   // el aviso puede dibujarse antes que la otra pantalla
    click('Ver');
    expect(await screen.findByText('Página del voluntariado')).toBeInTheDocument();
  });

  test('si la foto no se pudo subir, ese aviso ya dice que se publicó: no hay otro', async () => {
    publicar(elegirFoto);
    expect(await screen.findByText(/El voluntariado se publicó, pero la foto no se pudo subir/)).toBeInTheDocument();
    expect(screen.queryByText(/^Publicaste/)).toBeNull();
  });
});

describe('Guardar una edición', () => {
  test('lo dice', async () => {
    await editar();
    expect(await screen.findByText('Cambios guardados')).toBeInTheDocument();
    expect(await screen.findByText('Detalle del voluntariado')).toBeInTheDocument();
  });

  test('si la foto no se pudo subir, no dice dos cosas', async () => {
    await editar(elegirFoto);
    expect(await screen.findByText(/Los cambios se guardaron, pero la foto no se pudo subir/)).toBeInTheDocument();
    expect(screen.queryByText('Cambios guardados')).toBeNull();
  });

  test('si no se guardó, no lo dice', async () => {
    vi.mocked(api.projects.update).mockRejectedValue(new ApiError('Hay más personas aceptadas que lugares', 409));
    await editar();
    expect(await screen.findByText('Hay más personas aceptadas que lugares')).toBeInTheDocument();
    expect(screen.queryByText('Cambios guardados')).toBeNull();
  });
});
