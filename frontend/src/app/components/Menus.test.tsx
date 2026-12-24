// src/app/components/Menus.test.tsx — el menú de los tres puntos, en la publicación y en "Mis voluntariados" (lib/useMenu.ts).
//
// Se cerraba solo tocando otra vez los tres puntos: si no, quedaba flotando arriba de la foto o de la fila, con la acción en rojo a la
// vista. El panel flotante de la barra lateral usa lo mismo: sus casos están en layout/SideNavGroups.test.tsx.
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import type { ReactNode } from 'react';

const { auth } = vi.hoisted(() => ({ auth: { user: { id: 'user-1', name: 'María García', role: 'volunteer' }, openAuthModal: () => {} } }));
vi.mock('../../lib/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('../../lib/api', async () => {
  const actual = await vi.importActual<typeof import('../../lib/api')>('../../lib/api');
  return { ...actual, api: { ...actual.api,
    enrollments: { ...actual.api.enrollments, my: vi.fn() }, follows: { ...actual.api.follows, myProjects: vi.fn().mockResolvedValue({ projects: [] }) } } };
});

import { api } from '../../lib/api';
import { makePost } from '../../test/postFixtures';
import { UiProvider } from '../ui/UiProvider';
import { Modal } from './Modal';
import { MyParticipation } from './MyParticipation';
import { PostCard } from './PostCard';

const mount = (screenUnderTest: ReactNode) => render(<MemoryRouter><UiProvider>{screenUnderTest}</UiProvider></MemoryRouter>);
const card = () => <PostCard post={makePost({ can_delete: true })} onDeleted={vi.fn()} />;
const row = (id: string) => ({
  id, project_id: `p-${id}`, status: 'pending', title: `Proyecto ${id}`, ngo_name: 'Sustentando', location: 'Córdoba', category: 'Ambiente',
  image: null, hours_logged: 0, project_status: 'active',
});
const dots = (name: string) => screen.findByRole('button', { name });

beforeEach(() => { vi.mocked(api.enrollments.my).mockReset().mockResolvedValue({ enrollments: [row('1'), row('2')] } as never); });

describe.each([
  ['la publicación', card, 'Más opciones', 'Borrar publicación'],
  ['Mis voluntariados', () => <MyParticipation />, 'Opciones de Proyecto 1', 'Cancelar postulación'],
])('el menú de los tres puntos: %s', (_, view, name, action) => {
  const option = () => screen.queryByRole('button', { name: action });
  const open = async () => {
    mount(view());
    const button = await dots(name);
    fireEvent.click(button);
    return button;
  };

  test('se cierra al tocar afuera; al tocar adentro, no', async () => {
    const button = await open();
    fireEvent.pointerUp(option()!);
    expect(option()).toBeInTheDocument();
    fireEvent.pointerUp(document.body);
    expect(option()).toBeNull();
    expect(button).toHaveAttribute('aria-expanded', 'false');
  });

  test('correr la página con el dedo no lo cierra', async () => {
    await open();
    fireEvent.pointerDown(document.body);
    fireEvent.pointerCancel(document.body);   // el navegador toma el gesto: no hay `pointerup`
    expect(option()).toBeInTheDocument();
  });

  test('al abrirse se trae a la vista: en una fila de abajo lo tapaba la barra del celular', async () => {
    const intoView = vi.fn();
    Element.prototype.scrollIntoView = intoView;
    try {
      await open();
      expect(intoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest' });
      expect(intoView.mock.contexts[0]).toBe(option()!.parentElement);
      expect(option()!.parentElement).toHaveClass('scroll-mb-[calc(64px+env(safe-area-inset-bottom,0px))]', 'md:scroll-mb-4');
    } finally { Reflect.deleteProperty(Element.prototype, 'scrollIntoView'); }
  });

  test('se cierra con Escape, y el foco vuelve a los tres puntos', async () => {
    const button = await open();
    option()!.focus();
    fireEvent.keyDown(option()!, { key: 'Escape' });
    expect(option()).toBeNull();
    expect(button).toHaveFocus();
  });

  test('se cierra al seguir de largo con Tab', async () => {
    const button = await open();
    fireEvent.focusOut(button, { relatedTarget: option() });
    expect(option()).toBeInTheDocument();
    fireEvent.focusOut(option()!, { relatedTarget: screen.getAllByRole('link')[0] });
    expect(option()).toBeNull();
  });

  test('si al final decís que no, el foco vuelve a los tres puntos', async () => {
    const button = await open();
    option()!.focus();
    fireEvent.click(option()!);
    fireEvent.keyDown(await screen.findByRole('dialog'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(button).toHaveFocus();
  });

  test('no se anuncia como un menú: eso promete recorrerlo con las flechas', async () => {
    const button = await open();
    expect(option()).toBeInTheDocument();
    expect(screen.queryByRole('menu')).toBeNull();
    expect(button).not.toHaveAttribute('aria-haspopup');
  });
});

test('en la foto ampliada del perfil, Escape cierra el menú y deja abierta la publicación', async () => {
  const onClose = vi.fn();
  mount(<Modal label="Momento" onClose={onClose}>{card()}</Modal>);
  fireEvent.click(await dots('Más opciones'));
  fireEvent.keyDown(screen.getByRole('button', { name: 'Más opciones' }), { key: 'Escape' });
  expect(screen.queryByRole('button', { name: 'Borrar publicación' })).toBeNull();
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.keyDown(screen.getByRole('button', { name: 'Más opciones' }), { key: 'Escape' });
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('abrir el de otra fila cierra el primero, y Escape devuelve el foco al que quedó abierto', async () => {
  mount(<MyParticipation />);
  fireEvent.click(await dots('Opciones de Proyecto 1'));
  const second = await dots('Opciones de Proyecto 2');
  fireEvent.pointerUp(second);
  fireEvent.click(second);
  expect(screen.getAllByRole('link', { name: 'Ver voluntariado' })).toHaveLength(1);
  expect(await dots('Opciones de Proyecto 1')).toHaveAttribute('aria-expanded', 'false');
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(second).toHaveFocus();
});

test('en el celular, la lista deja lugar abajo para el menú de la última fila', async () => {
  mount(<MyParticipation />);
  await dots('Opciones de Proyecto 2');
  expect(screen.getByRole('heading', { name: 'Mis voluntariados' }).closest('.min-h-screen')).toHaveClass('pb-24', 'md:pb-6');
});
