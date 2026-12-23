// src/lib/api.errors.test.ts
//
// Errores del cliente HTTP (REVISION.md F4 + F5):
//   - F5: `req()` hacía `await res.json()` sin protección. Un 502/503 en HTML de un proxy (Render
//     "dormido", un balanceador) mostraba al usuario `Unexpected token '<' ...`.
//   - F4: el error no decía el código HTTP, así que AuthContext no podía distinguir "token inválido"
//     (401) de "el servidor no responde" y cerraba la sesión ante cualquier error. Ahora `req()` y
//     `upload()` lanzan `ApiError` con `status`.
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { api, ApiError, NetworkError } from './api';
import { userMessage } from './format';
import { describeLoadError } from '../app/components/LoadError';

// Respuesta cuyo cuerpo NO es JSON (p. ej. la página HTML de error de un proxy).
const htmlResponse = (status: number) =>
  Promise.resolve({
    ok: status < 400, status,
    json: async () => { throw new SyntaxError("Unexpected token '<', \"<html>\" is not valid JSON"); },
  } as unknown as Response);
const jsonResponse = (body: unknown, status = 200) =>
  Promise.resolve({ ok: status < 400, status, json: async () => body } as Response);

describe('req() / upload(): errores con status y sin mensajes técnicos', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

  const caught = async (p: Promise<unknown>) => {
    try { await p; } catch (e) { return e; }
    throw new Error('se esperaba que fallara');
  };

  test('502 en HTML → ApiError 502 con mensaje en español (no "Unexpected token")', async () => {
    fetchMock.mockImplementation(() => htmlResponse(502));
    const e = await caught(api.auth.me());
    expect(e).toBeInstanceOf(ApiError);
    expect((e as ApiError).status).toBe(502);
    expect((e as ApiError).message).toBe('El servidor no está disponible en este momento. Probá de nuevo en un rato.');
  });

  test('503 y 504 sin JSON también dicen que el servidor no está disponible', async () => {
    for (const status of [503, 504]) {
      fetchMock.mockImplementation(() => htmlResponse(status));
      const e = (await caught(api.projects.list())) as ApiError;
      expect(e.status).toBe(status);
      expect(e.message).toMatch(/no está disponible/);
    }
  });

  test('otro error sin JSON (500 en HTML) → "Error del servidor"', async () => {
    fetchMock.mockImplementation(() => htmlResponse(500));
    const e = (await caught(api.projects.list())) as ApiError;
    expect(e.status).toBe(500);
    expect(e.message).toBe('Error del servidor');
  });

  test('error con JSON → el mensaje del backend (ya viene en español) y su status', async () => {
    fetchMock.mockImplementation(() => jsonResponse({ error: 'Token inválido o expirado' }, 401));
    const e = (await caught(api.auth.me())) as ApiError;
    expect(e).toBeInstanceOf(ApiError);
    expect(e).toBeInstanceOf(Error);
    expect(e.status).toBe(401);
    expect(e.message).toBe('Token inválido o expirado');
  });

  test('si el backend manda `code`, llega en el error: distingue dos respuestas con el mismo status', async () => {
    fetchMock.mockImplementation(() => jsonResponse({ error: 'Perdés la insignia', code: 'badge_loss' }, 409));
    const e = (await caught(api.ngos.update({ name: 'Otra' }))) as ApiError;
    expect([e.status, e.message, e.code]).toEqual([409, 'Perdés la insignia', 'badge_loss']);
    fetchMock.mockImplementation(() => jsonResponse({ error: 'El alias ya está en uso' }, 409));
    expect(((await caught(api.ngos.update({ name: 'Otra' }))) as ApiError).code).toBeUndefined();
  });

  test('200 con un cuerpo que no es JSON → ApiError, no un SyntaxError', async () => {
    fetchMock.mockImplementation(() => htmlResponse(200));
    const e = (await caught(api.projects.list())) as ApiError;
    expect(e).toBeInstanceOf(ApiError);
    expect(e.status).toBe(200);
    expect(e.message).toBe('Respuesta inesperada del servidor');
  });

  test('una respuesta OK con JSON se devuelve tal cual', async () => {
    fetchMock.mockImplementation(() => jsonResponse({ projects: [{ id: 'p1' }] }));
    await expect(api.projects.list()).resolves.toEqual({ projects: [{ id: 'p1' }] });
  });

  test('upload(): 502 en HTML → ApiError 502 con el mismo mensaje', async () => {
    fetchMock.mockImplementation(() => htmlResponse(502));
    const e = (await caught(api.posts.create(new FormData()))) as ApiError;
    expect(e).toBeInstanceOf(ApiError);
    expect(e.status).toBe(502);
    expect(e.message).toMatch(/no está disponible/);
  });

  // Con la API dormida o sin internet, fetch rechaza con un TypeError en inglés ("Failed to fetch", "Load failed" en
  // Safari) y las pantallas que muestran `e.message` lo dejaban ver tal cual.
  test.each([
    ['req()', () => api.auth.me()],
    ['upload()', () => api.posts.create(new FormData())],
  ])('%s sin conexión: el mensaje en castellano, y sigue siendo un TypeError (así lo reconocen userMessage y describeLoadError)', async (_, call) => {
    const original = new TypeError('Failed to fetch');
    fetchMock.mockImplementation(() => Promise.reject(original));
    const e = (await caught(call())) as Error;
    expect(e.message).toBe('No pudimos conectarnos con el servidor. Revisá tu conexión y probá de nuevo.');
    expect(e).toBeInstanceOf(NetworkError);
    expect(e).toBeInstanceOf(TypeError);
    expect(e).not.toBeInstanceOf(ApiError);
    expect(e.cause).toBe(original);
    expect(userMessage(e, 'Texto de la pantalla')).toBe('Texto de la pantalla');
    expect(describeLoadError(e, 'No existe').retry).toBe(true);
  });

  test('un pedido abortado a propósito (AbortError) no es un corte: pasa como está', async () => {
    const aborted = new DOMException('The user aborted a request.', 'AbortError');
    fetchMock.mockImplementation(() => Promise.reject(aborted));
    expect(await caught(api.auth.me())).toBe(aborted);
  });

  test('un TypeError del código, después de que el servidor contestó, no es un corte: pasa como está', async () => {
    fetchMock.mockImplementation(() => Promise.resolve({ ok: true, status: 200 } as Response));   // sin json(): "is not a function"
    const e = await caught(api.auth.me());
    expect(e).toBeInstanceOf(TypeError);
    expect(e).not.toBeInstanceOf(NetworkError);
  });
});
