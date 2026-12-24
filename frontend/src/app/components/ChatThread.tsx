import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useParams, useNavigate } from 'react-router';
import { ArrowLeft, Send, Loader2 } from 'lucide-react';
import { Avatar } from '../ui/Avatar';
import { VerifiedBadge } from '../ui/VerifiedBadge';
import { useAuth } from '../../lib/AuthContext';
import { useChat } from '../../lib/ChatContext';
import { api, ChatMessage, Conversation } from '../../lib/api';
import { formatTime, parseBackendDate, userMessage } from '../../lib/format';
import { useLatestRequest } from '../../lib/useLatestRequest';
import { InlineError } from './LoadError';

/** Junta mensajes en orden y sin repetirlos: el mismo puede llegar al pedir la conversación, por el socket y al mandarlo. */
function mergeMessages(shown: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const ids = new Set(incoming.map(m => m.id));
  return [...shown.filter(m => !ids.has(m.id)), ...incoming]
    .sort((a, b) => parseBackendDate(a.created_at) - parseBackendDate(b.created_at));
}

/** Cada conversación empieza de cero: con otra `key`, nada de la anterior (mensajes, borrador, errores) pasa a la nueva. */
export function ChatThread() {
  const { userId } = useParams();
  return userId ? <Thread key={userId} userId={userId} /> : null;
}

function Thread({ userId }: { userId: string }) {
  const navigate    = useNavigate();
  const { pathname, state } = useLocation();
  const { user }    = useAuth();
  const { onMessage, refreshConversations, connectionTick } = useChat();

  const [other, setOther]       = useState<Conversation['user'] | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading]   = useState(true);
  const [loadError, setLoadError] = useState('');
  // `state.draft`: lo que quedó sin mandar en otra pantalla (la charla de un acuerdo de patrocinio que se cerró).
  const [draft, setDraft]       = useState<string>(state?.draft ?? '');
  const [sending, setSending]   = useState(false);
  const [sendError, setSendError] = useState('');
  // El envío del que todavía no hubo respuesta. Puede haberse guardado igual: el mismo texto se vuelve a mandar con el mismo id.
  const unanswered = useRef<{ body: string; id?: string } | null>(null);
  const latest    = useLatestRequest();
  const opened    = useRef(false);   // ya se mostró la conversación
  const listRef   = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const toEnd     = useRef<ScrollBehavior | null>(null);   // cómo ir al final con lo que se agrega; null: no mover la pantalla

  const backTo = user?.role === 'ngo' ? '/ngo/messages' : user?.role === 'company' ? '/company/messages' : '/messages';

  const add = (incoming: ChatMessage[], scroll: ScrollBehavior | null) => {
    toEnd.current = scroll;
    setMessages(shown => mergeMessages(shown, incoming));
  };
  // Ya pasó al campo: si siguiera en la dirección, al recargar volvería a aparecer aunque se haya mandado.
  useEffect(() => { if (state) navigate(pathname, { replace: true }); }, []);
  const markRead = () => { api.messages.markRead(userId).then(refreshConversations).catch(() => {}); };
  /** Con un margen: a un par de renglones del final todavía se lo está siguiendo. */
  const readingAbove = () => {
    const el = listRef.current;
    return el !== null && el.scrollHeight - el.scrollTop - el.clientHeight > 150;
  };

  const load = async () => {
    const req = latest.start();
    if (!opened.current) { setLoading(true); setLoadError(''); }
    try {
      const r = await api.messages.thread(userId);
      // Se mezcla con lo que ya se ve, así que sirve aunque después haya salido otro pedido.
      const first = !opened.current;
      opened.current = true;
      if (first) add(r.messages, 'instant');
      else add(r.messages, readingAbove() ? null : 'smooth');
      setOther(r.other);
      setLoading(false);
      setLoadError('');
      // Recién ahora se vieron. Al abrir se marca siempre: además, pone al día el contador.
      if (latest.isLatest(req) && (first || r.messages.some(m => m.sender_id === userId && !m.read))) markRead();
    } catch (e) {
      // Si la conversación ya se ve, queda como está.
      if (!latest.isLatest(req) || opened.current) return;
      setLoading(false);
      setLoadError(userMessage(e, 'No pudimos cargar la conversación. Revisá tu conexión.'));
    }
  };

  // Al abrir y cada vez que vuelve la conexión: lo que llegó durante el corte está guardado, pero nadie lo manda.
  useEffect(() => {
    void load();
    return () => { latest.start(); };   // si se va antes de que llegue la respuesta, no la vio: no se marca como leída
  }, [connectionTick]);

  useEffect(() => {
    return onMessage(m => {
      if (m.sender_id !== userId && m.receiver_id !== userId) return;
      add([m], 'smooth');
      if (m.sender_id === userId) markRead();
    });
  }, [userId, onMessage, refreshConversations]);

  useLayoutEffect(() => {
    if (toEnd.current) bottomRef.current?.scrollIntoView({ behavior: toEnd.current });
  }, [messages.length]);

  const handleSend = async () => {
    const body = draft.trim();
    if (!body || sending) return;
    setSending(true); setSendError('');
    setDraft('');
    // randomUUID no está fuera de https y localhost: sin id, el mensaje sale igual.
    const attempt = unanswered.current?.body === body ? unanswered.current : { body, id: crypto.randomUUID?.() };
    unanswered.current = attempt;
    try {
      // Siempre por REST (decisión del usuario, PROJECT_ANALYSIS.md §92): si el servidor rechaza el mensaje, el
      // error vuelve acá y el borrador se restaura. Antes, con el socket abierto se mandaba por ahí y un rechazo
      // ({type:'error'}) no lo escuchaba nadie: el mensaje se perdía sin aviso. El socket queda para recibir.
      const { message } = await api.messages.send(userId, body, attempt.id);
      unanswered.current = null;
      add([message], 'smooth');
      refreshConversations();
    } catch (e) {
      setSendError(userMessage(e, 'No pudimos mandar el mensaje. Revisá tu conexión y probá de nuevo.'));
      setDraft(written => (written.trim() ? `${body} ${written}` : body));   // sin pisar lo que se escribió mientras tanto
    } finally { setSending(false); }
  };

  return (
    <div className="max-w-2xl mx-auto w-full flex flex-col h-[calc(100dvh-56px)] md:h-screen bg-canvas">
      <header className="flex items-center gap-2 px-2 h-14 border-b border-hairline bg-canvas sticky top-0 z-10 flex-shrink-0">
        <button type="button" onClick={() => navigate(backTo)} aria-label="Volver" className="w-11 h-11 flex-shrink-0 flex items-center justify-center rounded-full hover:bg-surface-soft">
          <ArrowLeft size={22} strokeWidth={1.75} />
        </button>
        <Avatar src={other?.avatar} name={other?.name || '?'} kind={other && other.role !== 'volunteer' ? 'org' : 'person'} size={32} />
        <h1 className="text-[15px] font-semibold min-w-0 flex items-center gap-1"><span className="truncate">{other?.name || (loadError ? 'Conversación' : 'Cargando…')}</span>{other?.verified && <VerifiedBadge />}</h1>
      </header>

      <div ref={listRef} className="flex-1 overflow-y-auto px-4 py-4 flex flex-col gap-0.5">
        {loading && <div role="status" aria-label="Cargando mensajes" className="flex justify-center py-10"><Loader2 className="w-5 h-5 animate-spin text-ink-muted" /></div>}
        {loadError && <div className="pb-4"><InlineError message={loadError} onRetry={load} /></div>}
        {!loading && !loadError && messages.length === 0 && (
          <p className="text-center text-[13px] text-ink-muted py-10">Todavía no hay mensajes. Escribí el primero.</p>
        )}
        {messages.map(m => {
          const mine = m.sender_id === user?.id;
          return (
            <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
              <div className={`max-w-[75%] px-3.5 py-2 rounded-[20px] text-[15px] leading-snug ${mine ? 'bg-ink text-on-ink rounded-br-[6px]' : 'bg-surface-soft text-ink rounded-bl-[6px]'}`}>
                <p className="whitespace-pre-wrap break-words">{m.body}</p>
                <p className={`text-xs mt-0.5 ${mine ? 'text-on-ink/70' : 'text-ink-muted'}`}>{formatTime(m.created_at)}</p>
              </div>
            </div>
          );
        })}
        <div ref={bottomRef} />
      </div>

      {sendError && <p role="alert" className="text-[13px] text-critical px-4 pb-1">{sendError}</p>}

      <div className="flex items-center gap-2 px-3 py-2 border-t border-hairline bg-canvas flex-shrink-0">
        <input
          aria-label="Mensaje"
          value={draft}
          onChange={e => setDraft(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void handleSend(); } }}
          placeholder="Mensaje…"
          className="flex-1 h-11 bg-surface-soft rounded-full px-4 text-[15px] focus:outline-none focus:bg-surface focus:ring-[1.5px] focus:ring-ink"
        />
        <button type="button" onClick={handleSend} disabled={!draft.trim() || sending} aria-label="Enviar mensaje"
          className="w-11 h-11 rounded-full bg-ink text-on-ink flex items-center justify-center disabled:opacity-40 flex-shrink-0 transition-opacity">
          {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
        </button>
      </div>
    </div>
  );
}
