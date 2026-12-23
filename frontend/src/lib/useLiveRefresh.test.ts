// src/lib/useLiveRefresh.test.ts — cada aviso en vivo se atiende una vez, y nunca durante una carga. Con las pantallas de la ONG,
// en app/components/NGORefresh.test.tsx.
import { test, expect, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

const { chat } = vi.hoisted(() => ({ chat: { value: { notificationTick: 0 } as { notificationTick: number } | null } }));
vi.mock('./ChatContext', () => ({ useChatOptional: () => chat.value }));
import { useLiveRefresh } from './useLiveRefresh';

test('un aviso que llega durante una carga se atiende al terminar, y una sola vez', () => {
  chat.value = { notificationTick: 3 };
  const refresh = vi.fn();
  const { rerender } = renderHook(({ ready }) => useLiveRefresh(ready, refresh), { initialProps: { ready: true } });
  expect(refresh).not.toHaveBeenCalled();
  chat.value = { notificationTick: 4 };
  rerender({ ready: false });
  expect(refresh).not.toHaveBeenCalled();
  rerender({ ready: true });
  expect(refresh).toHaveBeenCalledTimes(1);
  // Otra carga ("Reintentar", otro voluntariado) sin avisos nuevos: no pide de más.
  rerender({ ready: false });
  rerender({ ready: true });
  expect(refresh).toHaveBeenCalledTimes(1);
});

test('usa la función de ahora, no la del momento en que se abrió la pantalla', () => {
  chat.value = { notificationTick: 0 };
  const vieja = vi.fn(), nueva = vi.fn();
  const { rerender } = renderHook(({ refresh }) => useLiveRefresh(true, refresh), { initialProps: { refresh: vieja } });
  chat.value = { notificationTick: 1 };
  rerender({ refresh: nueva });
  expect(nueva).toHaveBeenCalledTimes(1);
  expect(vieja).not.toHaveBeenCalled();
});

test('sin el proveedor del chat (tests, pantallas sueltas) no hace nada', () => {
  chat.value = null;
  const refresh = vi.fn();
  renderHook(() => useLiveRefresh(true, refresh));
  expect(refresh).not.toHaveBeenCalled();
});
