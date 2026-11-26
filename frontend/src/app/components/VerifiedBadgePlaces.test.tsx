// src/app/components/VerifiedBadgePlaces.test.tsx — T12 (§347; hallazgo I3 de PLAN_FEBRERO): la insignia de ONG
// validada (`ui/VerifiedBadge`, nombre accesible "ONG validada") en los lugares que nombraban una ONG sin ella.
// Criterio de aceptación (antes de tocar los componentes): en cada lugar la insignia va junto al nombre de la ONG
// solo si la API dice que está validada (`verified` / `ngo_verified`); con `false` o sin el dato, no se dibuja.
//   - "ONGs para seguir" (FeedSidebar);
//   - la bandeja (MessagesScreen) y el encabezado de la conversación (ChatThread);
//   - las notificaciones: junto al nombre de la ONG dentro del texto (título o cuerpo), nunca dentro de las comillas
//     del título del voluntariado;
//   - las postulaciones de "Mis voluntariados" (MyParticipation);
//   - el vínculo de PostCard y el mosaico (VolunteeringTile), cuando nombran a la ONG.
// El feed vacío y las ONG seguidas del perfil: FollowErrors.test.tsx y VolunteerProfileErrors.test.tsx.
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';
import { UiProvider } from '../ui/UiProvider';
import type { NGO, Project } from '../../lib/api';

const { state } = vi.hoisted(() => ({
  state: { user: { id: 'u1', name: 'María', role: 'volunteer' } as Record<string, unknown>, conversations: [] as unknown[] },
}));
vi.mock('../../lib/AuthContext', () => ({ useAuth: () => ({ user: state.user, openAuthModal: () => {} }) }));
vi.mock('../../lib/ChatContext', () => ({
  useChat: () => ({ conversations: state.conversations, onMessage: () => () => {}, refreshConversations: () => {} }),
  useChatOptional: () => null,
}));
vi.mock('../../lib/api', async () => {
  const actual = await vi.importActual<typeof import('../../lib/api')>('../../lib/api');
  return {
    ...actual,
    api: {
      ...actual.api,
      messages: { ...actual.api.messages, thread: vi.fn(), markRead: vi.fn().mockResolvedValue({}) },
      notifications: { ...actual.api.notifications, list: vi.fn() },
      enrollments: { ...actual.api.enrollments, my: vi.fn() },
      follows: { ...actual.api.follows, myProjects: vi.fn() },
    },
  };
});

import { api } from '../../lib/api';
import { FeedSidebar } from './FeedSidebar';
import { MessagesScreen } from './MessagesScreen';
import { ChatThread } from './ChatThread';
import { NotificationsScreen, ngoMention } from './NotificationsScreen';
import { MyParticipation } from './MyParticipation';
import { PostCard } from './PostCard';
import { VolunteeringTile } from '../volunteering/VolunteeringTile';
import { makePost } from '../../test/postFixtures';

const BADGE = { name: 'ONG validada' };
const badgeIn = (el: HTMLElement) => within(el).queryByRole('img', BADGE);
const project = (over: Partial<Project> = {}) => ({
  id: 'proj-1', ngo_id: 'n1', ngo_name: 'Sustentando', title: 'Huerta', description: 'd', category: 'Ambiente', location: 'Córdoba',
  type: 'fugaz', status: 'active', volunteers_needed: 10, current_volunteers: 2, funding_goal: 0, current_funding: 0,
  cost_per_person: 0, ...over,
}) as Project;

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  state.user = { id: 'u1', name: 'María', role: 'volunteer' };
  state.conversations = [];
});

describe('ONGs para seguir (FeedSidebar)', () => {
  test('la validada lleva la insignia; la otra, no', () => {
    const ngos = [
      { id: 'n1', name: 'Sustentando', followers: 3, verified: true },
      { id: 'n2', name: 'Green Córdoba', followers: 1, verified: false },
      { id: 'n3', name: 'Sin Dato', followers: 0 },
    ] as NGO[];
    render(<MemoryRouter><FeedSidebar user={null} suggestedNgos={ngos} followingNgoIds={new Set()} onFollowNgo={async () => {}} /></MemoryRouter>);
    expect(badgeIn(screen.getByRole('link', { name: /Sustentando/ }))).toBeInTheDocument();
    expect(badgeIn(screen.getByRole('link', { name: /Green Córdoba/ }))).toBeNull();
    expect(badgeIn(screen.getByRole('link', { name: /Sin Dato/ }))).toBeNull();
    expect(screen.getAllByRole('img', BADGE)).toHaveLength(1);
  });
});

describe('Mensajes', () => {
  const conv = (id: string, name: string, extra: Record<string, unknown>) => ({
    user: { id, name, avatar: null, ...extra }, last_message: 'Hola', last_at: new Date().toISOString(), last_from_me: false, unread: 0,
  });

  test('bandeja: insignia en la ONG validada, no en la otra ni en un voluntario', () => {
    state.conversations = [
      conv('a', 'Sustentando', { role: 'ngo', verified: true }),
      conv('b', 'Green Córdoba', { role: 'ngo', verified: false }),
      conv('c', 'Ana Paz', { role: 'volunteer' }),
    ];
    render(<MemoryRouter><MessagesScreen /></MemoryRouter>);
    expect(badgeIn(screen.getByRole('button', { name: /Sustentando/ }))).toBeInTheDocument();
    expect(badgeIn(screen.getByRole('button', { name: /Green Córdoba/ }))).toBeNull();
    expect(badgeIn(screen.getByRole('button', { name: /Ana Paz/ }))).toBeNull();
  });

  const openThread = () => render(
    <MemoryRouter initialEntries={['/messages/a']}>
      <Routes><Route path="/messages/:userId" element={<ChatThread />} /></Routes>
    </MemoryRouter>);

  test('conversación: insignia junto al nombre del encabezado', async () => {
    vi.mocked(api.messages.thread).mockResolvedValue({ messages: [], other: { id: 'a', name: 'Sustentando', role: 'ngo', verified: true } });
    openThread();
    expect(badgeIn(await screen.findByRole('heading', { name: /Sustentando/ }))).toBeInTheDocument();
  });

  test('conversación con una ONG sin validar: sin insignia', async () => {
    vi.mocked(api.messages.thread).mockResolvedValue({ messages: [], other: { id: 'a', name: 'Green Córdoba', role: 'ngo', verified: false } });
    openThread();
    expect(badgeIn(await screen.findByRole('heading', { name: /Green Córdoba/ }))).toBeNull();
  });
});

describe('ngoMention: dónde nombra a la ONG un texto', () => {
  test('parte el texto justo después del nombre', () => {
    expect(ngoMention('Sustentando te propone una entrevista.', 'Sustentando')).toEqual(['Sustentando', ' te propone una entrevista.']);
    expect(ngoMention('¡Sustentando aceptó tu patrocinio!', 'Sustentando')).toEqual(['¡Sustentando', ' aceptó tu patrocinio!']);
    expect(ngoMention('Te invitó Sustentando', 'Sustentando')).toEqual(['Te invitó Sustentando', '']);
  });
  test('no cuenta el nombre dentro de las comillas (es el título del voluntariado)', () => {
    expect(ngoMention('Entrevista para "Sustentando limpia"', 'Sustentando')).toBeNull();
    expect(ngoMention('Acuerdo de "Sustentando limpia": Sustentando aceptó', 'Sustentando'))
      .toEqual(['Acuerdo de "Sustentando limpia": Sustentando', ' aceptó']);
    expect(ngoMention('"Huerta" de Sustentando', 'Sustentando')).toEqual(['"Huerta" de Sustentando', '']);
  });
  test('sin nombre, sin texto o si el texto no la nombra: null', () => {
    expect(ngoMention('Ya podés ver los detalles.', 'Sustentando')).toBeNull();
    expect(ngoMention('Sustentando te invitó', '')).toBeNull();
    expect(ngoMention('Sustentando te invitó', undefined)).toBeNull();
    expect(ngoMention(undefined, 'Sustentando')).toBeNull();
  });
});

describe('Notificaciones', () => {
  const notif = (id: string, title: string, body: string, extra: Record<string, unknown> = {}) => ({
    id, type: 'interview_scheduled', title, body, read: true, created_at: new Date().toISOString(), data: null, ...extra,
  });
  const show = async (...list: ReturnType<typeof notif>[]) => {
    vi.mocked(api.notifications.list).mockResolvedValue({ notifications: list, unread: 0 });
    render(<MemoryRouter><NotificationsScreen /></MemoryRouter>);
    await screen.findByText(list[0].title, { exact: false });
  };
  const item = (text: RegExp) => screen.getByText(text).closest('li')!;

  test('nombrada en el cuerpo: la insignia va ahí, pegada al nombre, y el texto no cambia', async () => {
    await show(notif('1', 'Entrevista para "Huerta"', 'Sustentando te propone una entrevista el 02/12/2026 a las 10:00.',
      { ngo_name: 'Sustentando', ngo_verified: true }));
    const body = screen.getByText(/te propone una entrevista/);
    expect(body).toHaveTextContent('Sustentando te propone una entrevista el 02/12/2026 a las 10:00.');
    expect(badgeIn(body)).toBeInTheDocument();
    expect(badgeIn(screen.getByText('Entrevista para "Huerta"'))).toBeNull();
    expect(screen.getAllByRole('img', BADGE)).toHaveLength(1);
  });

  test('nombrada en el título: la insignia va en el título y no se repite en el cuerpo', async () => {
    await show(notif('1', 'Sustentando te invitó a su equipo', 'Rol: coordinación. Sustentando te espera.',
      { ngo_name: 'Sustentando', ngo_verified: true }));
    expect(badgeIn(screen.getByText(/te invitó a su equipo/))).toBeInTheDocument();
    expect(screen.getAllByRole('img', BADGE)).toHaveLength(1);
  });

  test('sin validar, sin el dato o si el texto no la nombra: sin insignia', async () => {
    await show(
      notif('1', 'Green Córdoba te invitó a su equipo', 'c', { ngo_name: 'Green Córdoba', ngo_verified: false }),
      notif('2', 'Sustentando te escribió', 'c'),
      notif('3', '¡Inscripción aprobada en "Huerta"!', 'Ya podés ver los detalles.', { ngo_name: 'Sustentando', ngo_verified: true }),
      notif('4', 'Entrevista para "Plaza"', 'Green Córdoba te propone una entrevista.', { ngo_name: 'Green Córdoba', ngo_verified: false }),
    );
    expect(badgeIn(item(/Green Córdoba te propone/))).toBeNull();
    expect(badgeIn(item(/Green Córdoba te invitó/))).toBeNull();
    expect(badgeIn(item(/Sustentando te escribió/))).toBeNull();
    expect(badgeIn(item(/Inscripción aprobada/))).toBeNull();
    expect(screen.queryByRole('img', BADGE)).toBeNull();
  });
});

describe('Mis voluntariados (MyParticipation)', () => {
  test('la postulación a una ONG validada lleva la insignia junto a su nombre', async () => {
    const insc = (id: string, ngo_name: string, extra: Record<string, unknown>) => ({
      id, project_id: 'p-' + id, status: 'pending', title: 'Proyecto ' + id, ngo_name, location: 'Córdoba, Argentina',
      category: 'Ambiente', image: null, hours_logged: 0, project_status: 'active', ...extra,
    });
    vi.mocked(api.enrollments.my).mockResolvedValue({
      enrollments: [insc('1', 'Sustentando', { ngo_verified: true }), insc('2', 'Green Córdoba', { ngo_verified: false }), insc('3', 'Sin Dato', {})],
    } as never);
    vi.mocked(api.follows.myProjects).mockResolvedValue({ projects: [] });
    render(<MemoryRouter><UiProvider><MyParticipation /></UiProvider></MemoryRouter>);
    const row = async (title: string) => (await screen.findByText(title)).closest('a')!;
    expect(badgeIn(await row('Proyecto 1'))).toBeInTheDocument();
    expect(await row('Proyecto 1')).toHaveTextContent('Sustentando · Córdoba');
    expect(badgeIn(await row('Proyecto 2'))).toBeNull();
    expect(badgeIn(await row('Proyecto 3'))).toBeNull();
  });
});

describe('El vínculo de PostCard', () => {
  const link = () => screen.getByText(/de 10 voluntarios/).closest('a')!;
  test('con el voluntariado de una ONG validada: insignia junto al nombre', () => {
    render(<MemoryRouter><PostCard post={makePost()} project={project({ ngo_verified: true })} /></MemoryRouter>);
    expect(badgeIn(link())).toBeInTheDocument();
    expect(link()).toHaveTextContent('Sustentando · 2 de 10 voluntarios');
  });
  test('sin validar: sin insignia', () => {
    render(<MemoryRouter><PostCard post={makePost()} project={project({ ngo_verified: false })} /></MemoryRouter>);
    expect(badgeIn(link())).toBeNull();
    expect(link()).toHaveTextContent('Sustentando · 2 de 10 voluntarios');
  });
  test('sin el voluntariado completo no nombra a la ONG: sin insignia', () => {
    render(<MemoryRouter><PostCard post={makePost()} /></MemoryRouter>);
    expect(screen.queryByRole('img', BADGE)).toBeNull();
  });
});

// §354: el autor de la publicación, cuando es una ONG.
describe('El autor de PostCard', () => {
  const ong = (verified?: boolean) => makePost({ author: { id: 'user-ngo-1', name: 'Sustentando', avatar: null, role: 'ngo', ...(verified === undefined ? {} : { verified }) } });
  const header = () => document.querySelector('article header') as HTMLElement;
  test('una ONG validada: insignia junto a su nombre', () => {
    render(<MemoryRouter><PostCard post={ong(true)} /></MemoryRouter>);
    expect(badgeIn(header())).toBeInTheDocument();
  });
  test('sin validar o sin el dato: sin insignia', () => {
    const { unmount } = render(<MemoryRouter><PostCard post={ong(false)} /></MemoryRouter>);
    expect(badgeIn(header())).toBeNull();
    unmount();
    render(<MemoryRouter><PostCard post={ong()} /></MemoryRouter>);
    expect(badgeIn(header())).toBeNull();
  });
  test('un voluntario nunca lleva insignia', () => {
    render(<MemoryRouter><PostCard post={makePost()} /></MemoryRouter>);
    expect(screen.queryByRole('img', BADGE)).toBeNull();
  });
});

describe('El mosaico (VolunteeringTile)', () => {
  const tile = (over: Partial<Project>, note?: string) =>
    render(<MemoryRouter><VolunteeringTile project={project(over)} note={note} /></MemoryRouter>);

  test('cuando nombra a la ONG (sin ubicación ni nota) y está validada: insignia', () => {
    tile({ location: '', ngo_verified: true });
    expect(screen.getByText('Sustentando')).toBeInTheDocument();
    expect(screen.getByRole('img', BADGE)).toBeInTheDocument();
  });
  test('nombra a la ONG pero no está validada: sin insignia', () => {
    tile({ location: '', ngo_verified: false });
    expect(screen.getByText('Sustentando')).toBeInTheDocument();
    expect(screen.queryByRole('img', BADGE)).toBeNull();
  });
  test('si muestra la ubicación o una nota en vez de la ONG: sin insignia', () => {
    tile({ ngo_verified: true });
    expect(screen.getByText('Córdoba')).toBeInTheDocument();
    expect(screen.queryByRole('img', BADGE)).toBeNull();
    tile({ location: '', ngo_verified: true }, 'Coincide con tus habilidades');
    expect(screen.queryByRole('img', BADGE)).toBeNull();
  });
});
