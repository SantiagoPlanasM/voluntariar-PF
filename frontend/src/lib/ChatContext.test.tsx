// src/lib/ChatContext.test.tsx
//
// REVISION.md F10: si el servidor cerraba el WebSocket con 4001 (token inválido o vencido, ws/index.js),
// ChatContext reconectaba con backoff hasta 10 s PARA SIEMPRE: con ese token cada intento falla igual.
// Ahora con 4001 deja de reconectar; ante un corte normal (reinicio del server, red) sigue reconectando.
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act } from '@testing-library/react';

// Referencias estables, como en la app: si useAuth devolviera un objeto nuevo en cada render, el efecto
// (que depende de user) reabriría el socket en cada render y el test contaría conexiones de más.
const MARIA = { id: 'u1', name: 'María', email: 'm@example.com', role: 'volunteer' };
const auth: { user: null | typeof MARIA; token: string } = { user: MARIA, token: 'tok-123' };
vi.mock('./AuthContext', () => ({ useAuth: () => auth }));

vi.mock('./api', async () => {
  const actual = await vi.importActual<typeof import('./api')>('./api');
  return {
    ...actual,
    api: { ...actual.api, messages: { ...actual.api.messages, conversations: vi.fn().mockResolvedValue({ conversations: [] }) } },
  };
});

import { api, ApiError, type Conversation } from './api';
import { ChatProvider, useChat, useChatOptional } from './ChatContext';
import { FakeWebSocket } from '../test/fakeWebSocket';

describe('ChatProvider: reconexión del WebSocket', () => {
  beforeEach(() => {
    FakeWebSocket.instances = [];
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', FakeWebSocket);
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  const mount = () => render(<ChatProvider><p>hijo</p></ChatProvider>);

  test('un corte normal (1006) reconecta', async () => {
    mount();
    expect(FakeWebSocket.instances).toHaveLength(1);
    FakeWebSocket.last().serverCloses(1006);
    await act(async () => { vi.advanceTimersByTime(1000); });
    expect(FakeWebSocket.instances).toHaveLength(2);
  });

  test('un cierre 4001 (token inválido o vencido) NO reconecta', async () => {
    mount();
    FakeWebSocket.last().serverCloses(4001);
    await act(async () => { vi.advanceTimersByTime(60_000); });
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  // En el celular, volver a la app (o a internet) con el socket cerrado esperaba al próximo reintento, hasta 10 s.
  describe('al volver a la app o a internet', () => {
    const visibility = (state: 'visible' | 'hidden') => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    const back = { 'volver a la app': () => visibility('visible'), 'volver a internet': () => { window.dispatchEvent(new Event('online')); } };
    afterEach(() => { delete (document as { visibilityState?: string }).visibilityState; });

    /** Corta y deja pasar reintentos fallidos: el próximo queda a 10 s. */
    const offline = async () => {
      for (const wait of [1000, 2000, 4000, 8000]) {
        FakeWebSocket.last().serverCloses(1006);
        await act(async () => { vi.advanceTimersByTime(wait); });
      }
      FakeWebSocket.last().serverCloses(1006);
      return FakeWebSocket.instances.length;
    };

    test.each(Object.entries(back))('%s con el socket cerrado reconecta en el momento, y una sola vez', async (_, event) => {
      mount();
      const tries = await offline();
      act(event);
      expect(FakeWebSocket.instances).toHaveLength(tries + 1);
      act(event);   // todavía conectando: no abre otro
      await act(async () => { vi.advanceTimersByTime(60_000); });   // el reintento que esperaba quedó anulado
      expect(FakeWebSocket.instances).toHaveLength(tries + 1);
    });

    test('si ese intento falla, los reintentos vuelven a empezar de 1 s', async () => {
      mount();
      const tries = await offline();
      act(back['volver a internet']);
      FakeWebSocket.last().serverCloses(1006);
      await act(async () => { vi.advanceTimersByTime(1000); });
      expect(FakeWebSocket.instances).toHaveLength(tries + 2);
    });

    test('irse de la app (hidden) no reconecta', async () => {
      mount();
      const tries = await offline();
      act(() => visibility('hidden'));
      expect(FakeWebSocket.instances).toHaveLength(tries);
    });

    test.each(Object.entries(back))('%s con el socket abierto no abre otro', (_, event) => {
      mount();
      FakeWebSocket.last().serverOpens();
      act(event);
      expect(FakeWebSocket.instances).toHaveLength(1);
    });

    test.each(Object.entries(back))('%s después de un 4001 (sesión cerrada) no reconecta', async (_, event) => {
      mount();
      FakeWebSocket.last().serverOpens();
      FakeWebSocket.last().serverCloses(4001);
      act(event);
      await act(async () => { vi.advanceTimersByTime(60_000); });
      expect(FakeWebSocket.instances).toHaveLength(1);
    });

    test('después de salir de la app (desmontar) ya no escucha', async () => {
      const r = mount();
      const tries = await offline();
      r.unmount();
      Object.values(back).forEach(event => act(event));
      await act(async () => { vi.advanceTimersByTime(60_000); });
      expect(FakeWebSocket.instances).toHaveLength(tries);
    });
  });
});

const conversation = (name: string, unread = 0): Conversation => ({
  user: { id: name, name, role: 'volunteer' }, last_message: 'Hola', last_at: '2026-12-22T12:00:00Z', last_from_me: false, unread,
});
const inbox = (...conversations: Conversation[]) => ({ conversations });
const conversationsMock = () => vi.mocked(api.messages.conversations);

function Probe() {
  const c = useChat();
  const state = c.conversationsLoading ? 'cargando' : c.conversationsError || c.conversations.map(x => x.user.name).join(', ') || 'ninguna';
  return (
    <>
      <p>conversaciones: {state}</p>
      <p>sin leer: {c.unreadTotal}</p>
      <p>avisos: {c.notificationTick}</p>
      <p>conexiones: {c.connectionTick}</p>
      <button onClick={c.refreshConversations}>reintentar</button>
    </>
  );
}

// Lo que llega mientras el socket está cortado queda guardado en el servidor, pero nadie lo mandaba después: no se veía
// hasta recargar la página.
describe('ChatProvider: ponerse al día al conectarse', () => {
  beforeEach(() => {
    FakeWebSocket.instances = [];
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', FakeWebSocket);
    conversationsMock().mockReset().mockResolvedValue(inbox());
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  const mount = async () => {
    const r = render(<ChatProvider><Probe /></ChatProvider>);
    await act(async () => {});
    return r;
  };
  const connects = async () => { FakeWebSocket.last().serverAccepts(); await act(async () => {}); };
  const drops = async (wait = 1000) => {
    FakeWebSocket.last().serverCloses(1006);
    await act(async () => { vi.advanceTimersByTime(wait); });
  };

  test('al reconectar vuelve a pedir las conversaciones, avisa a los contadores y al chat abierto', async () => {
    const r = await mount();
    await connects();
    expect(r.getByText('conversaciones: ninguna')).toBeInTheDocument();
    const before = conversationsMock().mock.calls.length;
    conversationsMock().mockResolvedValue(inbox(conversation('Ana', 2)));

    await drops();
    expect(conversationsMock()).toHaveBeenCalledTimes(before);   // cortado todavía: no hay a quién pedirle
    await connects();
    expect(conversationsMock()).toHaveBeenCalledTimes(before + 1);
    expect(r.getByText('conversaciones: Ana')).toBeInTheDocument();
    expect(r.getByText('sin leer: 2')).toBeInTheDocument();
    expect(r.getByText('avisos: 2')).toBeInTheDocument();
    expect(r.getByText('conexiones: 2')).toBeInTheDocument();
  });

  // Entre los primeros pedidos y la primera conexión pasa hasta un segundo (o un minuto, con la API despertándose), y lo
  // que llega ahí tampoco lo mandaba nadie.
  test('la primera conexión también: lo que llegó desde el primer pedido no se pierde', async () => {
    const r = await mount();
    expect(conversationsMock()).toHaveBeenCalledTimes(1);
    conversationsMock().mockResolvedValue(inbox(conversation('Ana', 1)));
    await connects();
    expect(conversationsMock()).toHaveBeenCalledTimes(2);
    expect(r.getByText('conversaciones: Ana')).toBeInTheDocument();
    expect(r.getByText('conexiones: 1')).toBeInTheDocument();
    expect(r.getByText('avisos: 1')).toBeInTheDocument();
  });

  // Abrirse no alcanza: el servidor todavía está revisando la sesión, y lo que se guarde mientras tanto no lo manda.
  test('pide recién cuando el servidor anotó la conexión, no al abrirse', async () => {
    const r = await mount();
    FakeWebSocket.last().serverOpens();
    await act(async () => {});
    expect(conversationsMock()).toHaveBeenCalledTimes(1);
    expect(r.getByText('conexiones: 0')).toBeInTheDocument();
    expect(r.getByText('avisos: 0')).toBeInTheDocument();
    FakeWebSocket.last().serverSends({ type: 'connected' });
    expect(conversationsMock()).toHaveBeenCalledTimes(2);
    expect(r.getByText('conexiones: 1')).toBeInTheDocument();
  });

  test('si se abre y se corta sin que el servidor la anote, los reintentos se siguen espaciando', async () => {
    await mount();
    for (const wait of [1000, 2000]) {
      FakeWebSocket.last().serverOpens();
      await drops(wait);
    }
    expect(FakeWebSocket.instances).toHaveLength(3);
    FakeWebSocket.last().serverOpens();
    await drops(3999);
    expect(FakeWebSocket.instances).toHaveLength(3);
    await act(async () => { vi.advanceTimersByTime(1); });
    expect(FakeWebSocket.instances).toHaveLength(4);
  });

  test('una respuesta vieja que llega última no pisa a la nueva', async () => {
    let old!: (r: { conversations: Conversation[] }) => void;
    conversationsMock().mockImplementationOnce(() => new Promise(resolve => { old = resolve; }));
    const r = await mount();
    conversationsMock().mockResolvedValue(inbox(conversation('Ana', 1)));
    await connects();
    await act(async () => { old(inbox()); });
    expect(r.getByText('conversaciones: Ana')).toBeInTheDocument();
  });
});

describe('ChatProvider: si no se pudieron cargar las conversaciones', () => {
  beforeEach(() => {
    FakeWebSocket.instances = [];
    vi.stubGlobal('WebSocket', FakeWebSocket);
    conversationsMock().mockReset();
  });
  afterEach(() => { vi.unstubAllGlobals(); auth.user = MARIA; });

  const mount = () => render(<ChatProvider><Probe /></ChatProvider>);

  test.each([
    ['sin conexión', new TypeError('Failed to fetch'), 'No pudimos cargar tus conversaciones. Revisá tu conexión.'],
    ['el servidor dice qué pasó', new ApiError('Error al obtener conversaciones', 500), 'Error al obtener conversaciones'],
  ])('%s: queda el motivo; al reintentar se va y vuelve la lista', async (_, error, message) => {
    conversationsMock().mockRejectedValueOnce(error);
    const r = mount();
    expect(r.getByText('conversaciones: cargando')).toBeInTheDocument();
    expect(await r.findByText(`conversaciones: ${message}`)).toBeInTheDocument();
    conversationsMock().mockResolvedValue(inbox(conversation('Ana')));
    act(() => r.getByRole('button', { name: 'reintentar' }).click());
    expect(r.getByText('conversaciones: cargando')).toBeInTheDocument();
    expect(await r.findByText('conversaciones: Ana')).toBeInTheDocument();
  });

  test('si ya había una lista y falla un pedido posterior, queda la que se veía', async () => {
    conversationsMock().mockResolvedValueOnce(inbox(conversation('Ana', 1))).mockRejectedValue(new TypeError('Failed to fetch'));
    const r = mount();
    expect(await r.findByText('conversaciones: Ana')).toBeInTheDocument();
    await act(async () => { r.getByRole('button', { name: 'reintentar' }).click(); });
    expect(conversationsMock()).toHaveBeenCalledTimes(2);
    expect(r.getByText('conversaciones: Ana')).toBeInTheDocument();
  });

  test('sin sesión no hay nada que cargar', () => {
    auth.user = null;
    const r = mount();
    expect(r.getByText('conversaciones: ninguna')).toBeInTheDocument();
    expect(conversationsMock()).not.toHaveBeenCalled();
    expect(FakeWebSocket.instances).toHaveLength(0);
  });

  test('al entrar con otra cuenta no queda a la vista la lista de la anterior', async () => {
    conversationsMock().mockResolvedValueOnce(inbox(conversation('Ana', 1))).mockImplementation(() => new Promise(() => {}));
    const r = mount();
    expect(await r.findByText('conversaciones: Ana')).toBeInTheDocument();
    auth.user = { ...MARIA, id: 'u2' };
    r.rerender(<ChatProvider><Probe /></ChatProvider>);
    expect(r.getByText('conversaciones: cargando')).toBeInTheDocument();
    expect(r.getByText('sin leer: 0')).toBeInTheDocument();
  });

  test('datos nuevos de la misma persona (cambió la foto) no cortan la conexión ni piden todo otra vez', async () => {
    conversationsMock().mockResolvedValue(inbox(conversation('Ana')));
    const r = mount();
    await r.findByText('conversaciones: Ana');
    auth.user = { ...MARIA, name: 'María G.' };
    r.rerender(<ChatProvider><Probe /></ChatProvider>);
    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(conversationsMock()).toHaveBeenCalledTimes(1);
  });
});

// §336: el servidor avisa de una notificación nueva con `{ type: 'notification', kind }`. ChatContext lo cuenta en
// `notificationTick`; la barra y la pantalla de notificaciones vuelven a pedir sus datos cuando cambia.
describe('ChatProvider: aviso de notificación', () => {
  beforeEach(() => { FakeWebSocket.instances = []; vi.stubGlobal('WebSocket', FakeWebSocket); });
  afterEach(() => { vi.unstubAllGlobals(); });

  function Ticks() {
    const c = useChatOptional();
    return <p>avisos: {c ? c.notificationTick : 'sin chat'}</p>;
  }
  const say = (data: string) => FakeWebSocket.last().serverSends(data);

  test('cada { type: "notification" } suma uno; un mensaje del chat o algo que no es JSON, no', () => {
    const r = render(<ChatProvider><Ticks /></ChatProvider>);
    expect(r.getByText('avisos: 0')).toBeTruthy();
    say(JSON.stringify({ type: 'notification', kind: 'new_enrollment' }));
    expect(r.getByText('avisos: 1')).toBeTruthy();
    say(JSON.stringify({ type: 'message', message: { id: 'm1', from_user_id: 'u2', to_user_id: 'u1', body: 'hola' } }));
    say('{esto no es json');
    expect(r.getByText('avisos: 1')).toBeTruthy();
    say(JSON.stringify({ type: 'notification', kind: 'new_follower' }));
    expect(r.getByText('avisos: 2')).toBeTruthy();
  });

  test('sin proveedor de chat, useChatOptional da null', () => {
    const r = render(<Ticks />);
    expect(r.getByText('avisos: sin chat')).toBeTruthy();
  });
});
