// src/app/components/ChatThread.test.tsx — un chat abierto cuando la conexión se corta y vuelve.
//
// El servidor guarda lo que llega durante un corte, pero no lo manda al reconectar: no se veía hasta recargar la página.
// Va con el ChatProvider de verdad y un WebSocket falso; de la API solo se reemplazan los mensajes.
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useNavigate } from 'react-router';
import { FakeWebSocket } from '../../test/fakeWebSocket';
import { deferred } from '../../test/postFixtures';

const ME = 'u-me';
vi.mock('../../lib/AuthContext', () => {
  const auth = { user: { id: 'u-me', name: 'María', role: 'volunteer' }, token: 'tok' };
  return { useAuth: () => auth };
});
vi.mock('../../lib/api', async () => {
  const actual = await vi.importActual<typeof import('../../lib/api')>('../../lib/api');
  return { ...actual, api: { ...actual.api, messages: { conversations: vi.fn(), thread: vi.fn(), send: vi.fn(), markRead: vi.fn() } } };
});

import { api, ApiError, NetworkError, type ChatMessage } from '../../lib/api';
import { ChatProvider } from '../../lib/ChatContext';
import { ChatThread } from './ChatThread';

const thread = vi.mocked(api.messages.thread);
const send = vi.mocked(api.messages.send);
const markRead = vi.mocked(api.messages.markRead);

/** Mensaje de las 12:0<minuto>. Los de Ana llegan sin leer, salvo que se diga otra cosa. */
const from = (sender: string, minute: number, body: string, read = false): ChatMessage => ({
  id: `m-${minute}`, sender_id: sender, receiver_id: sender === ME ? 'ana' : ME, body, read, created_at: `2026-12-22T12:0${minute}:00.000Z`,
});
const page = (...messages: ChatMessage[]) => ({ messages, other: { id: 'ana', name: 'Ana', role: 'volunteer' } });
const HELLO = from('ana', 1, 'Hola', true);

function Go({ to }: { to: string }) {
  const navigate = useNavigate();
  return <button onClick={() => navigate(to)}>ir a {to}</button>;
}

const scroll = vi.fn();
beforeEach(() => {
  FakeWebSocket.instances = [];
  vi.stubGlobal('WebSocket', FakeWebSocket);
  Element.prototype.scrollIntoView = scroll;
  scroll.mockClear();
  thread.mockReset().mockResolvedValue(page(HELLO));
  send.mockReset();
  markRead.mockReset().mockResolvedValue({});
  vi.mocked(api.messages.conversations).mockReset().mockResolvedValue({ conversations: [] });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const mount = () => render(
  <MemoryRouter initialEntries={['/messages/ana']}>
    <ChatProvider>
      <Go to="/messages/juan" />
      <Routes><Route path="/messages/:userId" element={<ChatThread />} /></Routes>
    </ChatProvider>
  </MemoryRouter>,
);
/** El chat con Ana abierto y conectado, con "Hola" a la vista. */
const open = async () => {
  mount();
  await screen.findByText('Hola');
  await act(async () => FakeWebSocket.last().serverAccepts());
  thread.mockClear(); markRead.mockClear(); scroll.mockClear();
};
/** Se corta y vuelve; `meanwhile` es lo que hace el test durante el corte. */
const cutAndReturn = async (meanwhile = () => {}) => {
  vi.useFakeTimers();
  FakeWebSocket.last().serverCloses(1006);
  meanwhile();
  act(() => { vi.advanceTimersByTime(1000); });
  vi.useRealTimers();
  await act(async () => FakeWebSocket.last().serverAccepts());
};
const box = () => screen.getByRole('textbox', { name: 'Mensaje' });
const type = (text: string) => fireEvent.change(box(), { target: { value: text } });
const clickSend = () => fireEvent.click(screen.getByRole('button', { name: 'Enviar mensaje' }));
/** Los mensajes a la vista, en orden. */
const bodies = () => [...document.querySelectorAll('p.whitespace-pre-wrap')].map(p => p.textContent);

describe('ChatThread: al volver la conexión', () => {
  test('aparece lo que llegó durante el corte, en orden y sin repetirse, y queda leído', async () => {
    await open();
    await cutAndReturn(() => thread.mockResolvedValue(page(HELLO, from('ana', 2, '¿Venís?'), from('ana', 3, 'Avisame'))));
    expect(bodies()).toEqual(['Hola', '¿Venís?', 'Avisame']);
    expect(markRead).toHaveBeenCalledTimes(1);
    expect(markRead).toHaveBeenCalledWith('ana');
  });

  test('si no llegó nada, no cambia nada ni se marca como leído de nuevo', async () => {
    await open();
    await cutAndReturn();
    expect(thread).toHaveBeenCalledTimes(1);
    expect(bodies()).toEqual(['Hola']);
    expect(markRead).not.toHaveBeenCalled();
    expect(scroll).not.toHaveBeenCalled();
  });

  test('un mensaje en vivo que entra mientras se pide la conversación no se pierde', async () => {
    await open();
    const answer = deferred<ReturnType<typeof page>>();
    thread.mockReturnValue(answer.promise);
    await cutAndReturn();
    FakeWebSocket.last().serverSends({ type: 'message', message: from('ana', 4, 'Recién mandado') });
    await act(async () => answer.resolve(page(HELLO, from('ana', 2, 'Durante el corte'))));
    expect(bodies()).toEqual(['Hola', 'Durante el corte', 'Recién mandado']);
  });

  test('si no se pudo pedir, queda lo que se veía y no aparece un error', async () => {
    await open();
    await cutAndReturn(() => thread.mockRejectedValue(new NetworkError(new TypeError('Failed to fetch'))));
    expect(thread).toHaveBeenCalledTimes(1);
    expect(bodies()).toEqual(['Hola']);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('no toca lo que se está escribiendo', async () => {
    await open();
    type('Estoy escribiendo un');
    await cutAndReturn(() => thread.mockResolvedValue(page(HELLO, from('ana', 2, '¿Venís?'))));
    expect(bodies()).toEqual(['Hola', '¿Venís?']);
    expect(box()).toHaveValue('Estoy escribiendo un');
  });
});

// El mismo mensaje puede llegar por la respuesta del envío y por la conversación que se vuelve a pedir.
describe('ChatThread: un mensaje que se está mandando cuando vuelve la conexión', () => {
  const MINE = from(ME, 5, 'Voy en camino');
  const start = async () => {
    await open();
    const sent = deferred<{ message: ChatMessage }>();
    send.mockReturnValue(sent.promise);
    type('Voy en camino');
    clickSend();
    return sent;
  };

  test.each([
    ['ya está en la conversación', [HELLO, MINE]],
    ['todavía no está en la conversación', [HELLO]],
  ])('%s: se ve una sola vez', async (_, messages) => {
    const sent = await start();
    await cutAndReturn(() => thread.mockResolvedValue(page(...messages)));
    await act(async () => sent.resolve({ message: MINE }));
    expect(bodies()).toEqual(['Hola', 'Voy en camino']);
  });

  test('si su respuesta llega antes que la conversación, que se pidió sin él, no desaparece', async () => {
    const sent = await start();
    const answer = deferred<ReturnType<typeof page>>();
    await cutAndReturn(() => thread.mockReturnValue(answer.promise));
    await act(async () => sent.resolve({ message: MINE }));
    await act(async () => answer.resolve(page(HELLO, from('ana', 2, '¿Venís?'))));
    expect(bodies()).toEqual(['Hola', '¿Venís?', 'Voy en camino']);
  });

  test('si no sale, vuelve al borrador sin pisar lo que se escribió mientras tanto', async () => {
    const sent = await start();
    type('Llego 10 y media');
    await act(async () => sent.reject(new NetworkError(new TypeError('Failed to fetch'))));
    expect(box()).toHaveValue('Voy en camino Llego 10 y media');
    expect(screen.getByRole('alert')).toHaveTextContent('Revisá tu conexión');
  });
});

// Sin respuesta no se sabe si el servidor lo guardó. El id de cada envío le deja reconocer un reintento y no repetirlo.
describe('ChatThread: mandar de nuevo lo que quedó sin respuesta', () => {
  const lost = () => new NetworkError(new TypeError('Failed to fetch'));
  const SENT = { message: from(ME, 5, 'Voy en camino') };
  const ids = () => send.mock.calls.map(([, , id]) => id);
  /** Manda `text` y espera a que termine: el botón se vuelve a poder usar o queda sin nada para mandar. */
  const sendText = async (text: string) => {
    type(text);
    clickSend();
    await waitFor(() => expect(document.querySelector('.animate-spin')).toBeNull());
  };

  test('el mismo texto va con el mismo id', async () => {
    await open();
    send.mockRejectedValueOnce(lost()).mockResolvedValue(SENT);
    await sendText('Voy en camino');
    expect(box()).toHaveValue('Voy en camino');
    clickSend();
    await waitFor(() => expect(bodies()).toEqual(['Hola', 'Voy en camino']));
    expect(ids()[0]).toMatch(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
    expect(ids()).toEqual([ids()[0], ids()[0]]);
    expect(box()).toHaveValue('');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('si el texto cambió es otro mensaje: va con otro id', async () => {
    await open();
    send.mockRejectedValueOnce(lost()).mockResolvedValue(SENT);
    await sendText('Voy');
    await sendText('Voy en camino');
    expect(new Set(ids()).size).toBe(2);
  });

  test('el mismo texto después de uno que sí salió es otro mensaje', async () => {
    await open();
    send.mockResolvedValue(SENT);
    await sendText('ok');
    await sendText('ok');
    expect(new Set(ids()).size).toBe(2);
  });

  // crypto.randomUUID solo está en https y en localhost: al abrir la app desde el celular con la IP de la PC, no.
  test('si el navegador no puede armar el id, el mensaje sale igual', async () => {
    await open();
    vi.stubGlobal('crypto', {});
    send.mockResolvedValue(SENT);
    await sendText('Voy en camino');
    expect(send).toHaveBeenCalledExactlyOnceWith('ana', 'Voy en camino', undefined);
    expect(bodies()).toEqual(['Hola', 'Voy en camino']);
  });
});

describe('ChatThread: la pantalla no se mueve si la persona está leyendo más arriba', () => {
  /** jsdom no dibuja: se le dicen las medidas de la lista. 1500 es el final. */
  const scrolledTo = (scrollTop: number) => {
    const list = screen.getByText('Hola').closest('.overflow-y-auto')!;
    Object.defineProperties(list, { scrollHeight: { value: 2000 }, clientHeight: { value: 500 }, scrollTop: { value: scrollTop } });
  };
  const missedOne = () => { thread.mockResolvedValue(page(HELLO, from('ana', 2, '¿Venís?'))); };

  test('más arriba: lo que llegó en el corte se agrega sin mover la pantalla', async () => {
    await open();
    scrolledTo(300);
    await cutAndReturn(missedOne);
    expect(bodies()).toEqual(['Hola', '¿Venís?']);
    expect(scroll).not.toHaveBeenCalled();
  });

  test('al final: baja a lo nuevo', async () => {
    await open();
    scrolledTo(1480);
    await cutAndReturn(missedOne);
    expect(scroll).toHaveBeenCalledTimes(1);
  });

  test('después de no moverse, un mensaje propio sí lleva al final', async () => {
    await open();
    scrolledTo(300);
    await cutAndReturn(missedOne);
    send.mockResolvedValue({ message: from(ME, 5, 'Voy en camino') });
    type('Voy en camino');
    clickSend();
    await screen.findByText('Voy en camino');
    expect(scroll).toHaveBeenCalledTimes(1);
  });

  // Con una animación desde arriba de todo, la conexión que llega enseguida la encontraba "leyendo más arriba".
  test('al abrir el chat va directo al final, sin animación', async () => {
    mount();
    await screen.findByText('Hola');
    expect(scroll).toHaveBeenCalledExactlyOnceWith({ behavior: 'instant' });
  });
});

describe('ChatThread: si no se pudo cargar', () => {
  const EMPTY = 'Todavía no hay mensajes. Escribí el primero.';
  const ERROR = 'No pudimos cargar la conversación. Revisá tu conexión.';

  test('dice qué pasó en vez de "no hay mensajes", no marca nada como leído, y "Reintentar" la trae', async () => {
    thread.mockRejectedValue(new NetworkError(new TypeError('Failed to fetch')));
    mount();
    expect(await screen.findByRole('alert')).toHaveTextContent(ERROR);
    expect(screen.queryByText(EMPTY)).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).not.toHaveTextContent('Cargando');
    expect(markRead).not.toHaveBeenCalled();

    const answer = deferred<ReturnType<typeof page>>();
    thread.mockReturnValue(answer.promise);
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(screen.getByRole('status', { name: 'Cargando mensajes' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await act(async () => answer.resolve(page(HELLO)));
    expect(bodies()).toEqual(['Hola']);
    expect(markRead).toHaveBeenCalledTimes(1);
  });

  test('el motivo que da el servidor se muestra tal cual', async () => {
    thread.mockRejectedValue(new ApiError('Usuario no encontrado', 404));
    mount();
    expect(await screen.findByRole('alert')).toHaveTextContent('Usuario no encontrado');
  });

  test('al volver la conexión se carga sola', async () => {
    thread.mockRejectedValue(new NetworkError(new TypeError('Failed to fetch')));
    mount();
    await screen.findByRole('alert');
    thread.mockResolvedValue(page(HELLO));
    await act(async () => FakeWebSocket.last().serverAccepts());
    expect(bodies()).toEqual(['Hola']);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('un mensaje mandado igual se ve', async () => {
    thread.mockRejectedValue(new NetworkError(new TypeError('Failed to fetch')));
    mount();
    await screen.findByRole('alert');
    send.mockResolvedValue({ message: from(ME, 5, 'Voy en camino') });
    type('Voy en camino');
    clickSend();
    expect(await screen.findByText('Voy en camino')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(ERROR);
  });
});

describe('ChatThread: pasar a otra conversación', () => {
  test('la conexión que llega durante la primera carga no la demora: sirve la respuesta que llegue antes', async () => {
    const first = deferred<ReturnType<typeof page>>();
    thread.mockReturnValueOnce(first.promise).mockReturnValue(new Promise(() => {}));
    mount();
    await act(async () => FakeWebSocket.last().serverAccepts());
    expect(thread).toHaveBeenCalledTimes(2);
    await act(async () => first.resolve(page(HELLO)));
    expect(bodies()).toEqual(['Hola']);
  });

  test('no marca como leída una conversación de la que se salió antes de verla, ni lleva el borrador a la otra', async () => {
    const ana = deferred<ReturnType<typeof page>>();
    thread.mockImplementation(id => (id === 'ana' ? ana.promise : new Promise(() => {})));
    mount();
    type('Para Ana');
    fireEvent.click(screen.getByText('ir a /messages/juan'));
    await act(async () => ana.resolve(page(from('ana', 2, '¿Venís?'))));
    expect(markRead).not.toHaveBeenCalled();
    expect(box()).toHaveValue('');
    await waitFor(() => expect(screen.getByRole('status', { name: 'Cargando mensajes' })).toBeInTheDocument());
  });
});
