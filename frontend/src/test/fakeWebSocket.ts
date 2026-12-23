// src/test/fakeWebSocket.ts — un WebSocket que manejan los tests: el servidor "abre", "manda" y "corta" cuando el test lo dice.
import { act } from '@testing-library/react';

export class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  static OPEN = 1;
  OPEN = 1;
  readyState = 0;
  onopen: (() => void) | null = null;
  onclose: ((ev: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  constructor(public url: string) { FakeWebSocket.instances.push(this); }
  /** La última conexión que abrió la app. */
  static last() { return FakeWebSocket.instances[FakeWebSocket.instances.length - 1]; }
  send() {}
  close() { this.readyState = 3; }
  serverOpens() { act(() => { this.readyState = 1; this.onopen?.(); }); }
  /** Además de abrirse, el servidor revisó la sesión y anotó la conexión (backend/src/ws/index.js). */
  serverAccepts() { this.serverOpens(); this.serverSends({ type: 'connected' }); }
  serverSends(data: unknown) { act(() => this.onmessage?.({ data: typeof data === 'string' ? data : JSON.stringify(data) })); }
  serverCloses(code: number) { act(() => { this.readyState = 3; this.onclose?.({ code }); }); }
}
