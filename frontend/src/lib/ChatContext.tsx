import { createContext, useContext, useEffect, useRef, useState, useCallback, ReactNode } from 'react';
import { useAuth } from './AuthContext';
import { api, BASE, ChatMessage, Conversation } from './api';
import { userMessage } from './format';
import { useLatestRequest } from './useLatestRequest';

interface ChatContextValue {
  conversations: Conversation[];
  /** Todavía no llegó ninguna respuesta: no se sabe si hay conversaciones. */
  conversationsLoading: boolean;
  /** Por qué no se pudieron cargar, o ''. Si ya había una lista y falla un pedido posterior, queda la que se veía. */
  conversationsError: string;
  unreadTotal: number;
  connected: boolean;
  refreshConversations: () => void;
  /** Se suscribe a mensajes entrantes por WS. Devuelve la función para desuscribirse. */
  onMessage: (cb: (m: ChatMessage) => void) => () => void;
  /** §336: sube en uno con cada aviso `{ type: 'notification' }` del servidor. Quien muestra notificaciones o sus
   *  contadores lo pone como dependencia de su pedido. El aviso no trae el contenido: hay que pedirlo. También sube con
   *  cada conexión, por los avisos que pudieron perderse antes. */
  notificationTick: number;
  /** Sube en uno con cada conexión, también la primera. Lo que llegó antes está guardado, pero el servidor no lo
   *  manda: un chat abierto lo pone como dependencia y vuelve a pedir la conversación. */
  connectionTick: number;
}

const ChatContext = createContext<ChatContextValue | null>(null);

interface Inbox { list: Conversation[]; loaded: boolean; error: string }
const EMPTY_INBOX: Inbox = { list: [], loaded: false, error: '' };

export function ChatProvider({ children }: { children: ReactNode }) {
  const { user, token } = useAuth();
  // El id y no el objeto: con datos nuevos de la misma persona (la foto, por ejemplo) no hay que reconectar.
  const userId = user?.id;
  const [inbox, setInbox]         = useState<Inbox>(EMPTY_INBOX);
  const [connected, setConnected] = useState(false);
  const [notificationTick, setNotificationTick] = useState(0);
  const [connectionTick, setConnectionTick]     = useState(0);
  const wsRef        = useRef<WebSocket | null>(null);
  const listenersRef  = useRef<Set<(m: ChatMessage) => void>>(new Set());

  const latest = useLatestRequest();
  const refreshConversations = useCallback(() => {
    const req = latest.start();
    if (!userId) return;
    setInbox(prev => (prev.error ? EMPTY_INBOX : prev));
    api.messages.conversations()
      .then(r => { if (latest.isLatest(req)) setInbox({ list: r.conversations, loaded: true, error: '' }); })
      .catch(e => {
        if (!latest.isLatest(req)) return;
        const error = userMessage(e, 'No pudimos cargar tus conversaciones. Revisá tu conexión.');
        setInbox(prev => (prev.loaded ? prev : { ...EMPTY_INBOX, error }));
      });
  }, [userId, latest]);

  useEffect(() => { setInbox(EMPTY_INBOX); refreshConversations(); }, [refreshConversations]);

  // Conexión de WebSocket: se abre al loguearse, se cierra al desloguearse.
  // Si se corta sola (reinicio del server, blip de red, la laptop se
  // suspende y despierta), reconecta sola con backoff exponencial — antes
  // no había reconexión y el usuario dejaba de recibir mensajes en tiempo
  // real hasta recargar la página a mano.
  useEffect(() => {
    if (!userId || !token) return;

    // BASE es algo como "http://localhost:3001/api" — el WS vive en la raíz del
    // mismo host/puerto, en /ws (no bajo /api).
    const wsUrl = BASE.replace(/\/api\/?$/, '').replace(/^http/, 'ws') + `/ws?token=${encodeURIComponent(token)}`;

    let closedByEffect = false;      // true solo si se desmonta/desloguea a propósito
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;   // solo mientras espera para reintentar
    let attempt = 0;

    function connect() {
      reconnectTimer = null;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      // El servidor ya anotó esta conexión: desde acá manda lo nuevo. Lo que llegó antes está guardado, pero no lo manda:
      // se vuelve a pedir todo. También en la primera, porque pudo llegar algo después de los pedidos con que arrancó la app.
      const onConnected = () => {
        attempt = 0;
        setConnected(true);
        refreshConversations();
        setConnectionTick(t => t + 1);
        setNotificationTick(t => t + 1);
      };

      ws.onclose = (ev) => {
        if (closedByEffect) return; // cierre intencional (logout/unmount) — no reconectar
        setConnected(false);
        // 4001 = el servidor rechazó el token (inválido o vencido, ws/index.js): con el mismo token cada
        // intento falla igual. Antes reconectaba cada 10 s para siempre (REVISION F10).
        if (ev.code === 4001) return;
        attempt += 1;
        const delay = Math.min(1000 * 2 ** (attempt - 1), 10000); // 1s, 2s, 4s, 8s, tope 10s
        reconnectTimer = setTimeout(connect, delay);
      };

      ws.onerror = () => setConnected(false);

      ws.onmessage = (ev) => {
        try {
          const data = JSON.parse(ev.data);
          if (data.type === 'connected') {
            onConnected();
          } else if (data.type === 'message') {
            refreshConversations();
            listenersRef.current.forEach(cb => cb(data.message));
          } else if (data.type === 'notification') {
            setNotificationTick(t => t + 1);
          }
        } catch { /* mensaje no-JSON, ignorar */ }
      };
    }

    connect();

    // Al volver a la app o a internet se reconecta en el momento, sin esperar al próximo reintento. Si no hay uno
    // esperando no se hace nada: está conectado, conectándose, o el servidor cerró la sesión (4001).
    const reconnectNow = () => {
      if (!reconnectTimer) return;
      clearTimeout(reconnectTimer);
      attempt = 0;
      connect();
    };
    const onVisibilityChange = () => { if (document.visibilityState === 'visible') reconnectNow(); };
    window.addEventListener('online', reconnectNow);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      closedByEffect = true;
      window.removeEventListener('online', reconnectNow);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
      wsRef.current = null;
      setConnected(false);
    };
  }, [userId, token, refreshConversations]);

  const onMessage = useCallback((cb: (m: ChatMessage) => void) => {
    listenersRef.current.add(cb);
    return () => listenersRef.current.delete(cb);
  }, []);

  const conversations = inbox.list;
  const unreadTotal = conversations.reduce((sum, c) => sum + (c.unread || 0), 0);

  return (
    <ChatContext.Provider value={{
      conversations, conversationsLoading: Boolean(userId) && !inbox.loaded && !inbox.error, conversationsError: inbox.error,
      unreadTotal, connected, refreshConversations, onMessage, notificationTick, connectionTick,
    }}>
      {children}
    </ChatContext.Provider>
  );
}

/** Igual que useChat, pero sin proveedor devuelve null en vez de fallar (para piezas que solo muestran contadores). */
export function useChatOptional() {
  return useContext(ChatContext);
}

export function useChat() {
  const ctx = useContext(ChatContext);
  if (!ctx) throw new Error('useChat debe usarse dentro de <ChatProvider>');
  return ctx;
}
