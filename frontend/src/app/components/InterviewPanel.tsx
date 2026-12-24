// src/app/components/InterviewPanel.tsx — la entrevista de una postulación, en el panel de la ONG (§262).
//
// Pendiente sin entrevista programada: "Agendar entrevista". Programada: el resumen, "Reprogramar", "Cancelar
// entrevista" y, si ya pasó, "Marcar realizada". Lo que falta completar lo marca el formulario, todo junto; las demás reglas
// (fecha futura, link https, una sola programada) las valida el backend: acá se muestra su mensaje tal cual. Con el
// voluntariado cancelado (`projectCancelled`) no se agenda ni se reprograma: solo queda cancelar la que hubiera.
import { useId, useState } from 'react';
import { CalendarClock, Loader2 } from 'lucide-react';
import { api, EnrollmentWithVolunteer, Interview, InterviewInput } from '../../lib/api';
import { formatDateOnly, userMessage } from '../../lib/format';
import { PROFILE_FIELD } from '../ui/fieldStyles';
import { useConfirm } from '../ui/UiProvider';
import { googleCalendarUrl, icsHref, interviewEvent, toIcs } from '../../lib/calendar';

/** true si la fecha y hora (de Argentina, UTC-3) ya pasaron. */
export const interviewPassed = (iv: Interview) => Date.parse(`${iv.date}T${iv.time}:00-03:00`) <= Date.now();

/** Fecha y hora de la entrevista, para mostrar: "10 mar 2030 · 18:00". */
export const interviewWhen = (iv: Interview) => `${formatDateOnly(iv.date)} · ${iv.time}`;

/** Si hay algo para hacer o para ver: agendar, una programada o una ya hecha. El link "Entrevista" de Postulaciones mira lo mismo. */
export const hasInterviewPanel = ({ status, interview }: { status: string; interview?: Interview | null }, projectCancelled: boolean) =>
  interview?.status === 'done' || (status === 'pending' && (!projectCancelled || interview?.status === 'scheduled'));

const INTERVIEW_KEYS = ['id', 'date', 'time', 'link', 'place', 'note'] as const;
const sameInterview = (a: Interview | null, b: Interview | null) => INTERVIEW_KEYS.every(k => a?.[k] === b?.[k]);

const EMPTY = { date: '', time: '', link: '', place: '', note: '' };
type Values = typeof EMPTY;
const smallBtn = 'py-2 px-3 rounded-xl text-xs font-semibold transition-colors disabled:opacity-50';

/** En el orden de la pantalla. */
const FIELDS = [
  { name: 'date', label: 'Fecha de la entrevista', type: 'date' },
  { name: 'time', label: 'Hora de la entrevista', type: 'time' },
  { name: 'link', label: 'Link de la videollamada', type: 'url', placeholder: 'https://meet.google.com/…' },
  { name: 'place', label: 'Lugar de la entrevista', placeholder: 'O un lugar: Sede de la ONG', maxLength: 200 },
  { name: 'note', label: 'Nota (opcional)', maxLength: 500 },
] as const;

/** Lo que falta para guardar, por campo ('' si no falta). Con el link o el lugar alcanza. */
function missingIn(form: Values): Values {
  const where = form.link.trim() || form.place.trim() ? '' : 'Indicá un link o un lugar para la entrevista';
  return {
    date: form.date ? '' : 'Elegí la fecha de la entrevista',
    time: form.time ? '' : 'Elegí la hora de la entrevista',
    link: where, place: where, note: '',
  };
}

/** Al guardar, lo que falta se marca todo junto, sin mandar nada, y el foco va al primero. */
function InterviewForm({ initial, busy, onSave, onCancel }: {
  initial: Values; busy: boolean; onSave: (values: Values) => void; onCancel: () => void;
}) {
  const id = useId();
  const [form, setForm] = useState(initial);
  const [tried, setTried] = useState(false);
  const missing = missingIn(form);

  const save = () => {
    const first = FIELDS.find(({ name }) => missing[name]);
    setTried(true);
    if (first) document.getElementById(`${id}-${first.name}`)?.focus();
    else onSave(form);
  };

  return (
    // En el celular, de a uno por renglón: de a dos, la fecha elegida quedaba cortada.
    <div className="p-3 rounded-xl bg-surface-soft grid sm:grid-cols-2 gap-3">
      {FIELDS.map(({ name, label, ...input }) => {
        const error = tried && missing[name];
        // El link y el lugar comparten el mensaje: va una sola vez, debajo del lugar.
        const errorId = `${id}-${name === 'link' ? 'place' : name}-error`;
        return (
          <div key={name} className={name === 'date' || name === 'time' ? 'min-w-0' : 'min-w-0 sm:col-span-2'}>
            <label htmlFor={`${id}-${name}`} className="block text-[13px] font-semibold text-ink-soft mb-1">{label}</label>
            <input id={`${id}-${name}`} {...input} value={form[name]} onChange={e => setForm(f => ({ ...f, [name]: e.target.value }))}
              aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined}
              className={`${PROFILE_FIELD} ${error ? '!border-critical' : ''}`} />
            {error && name !== 'link' && <p id={errorId} role="alert" className="text-[13px] font-medium text-critical mt-1">{error}</p>}
          </div>
        );
      })}
      <div className="sm:col-span-2 flex gap-2">
        <button type="button" onClick={save} disabled={busy}
          className={`${smallBtn} flex-1 bg-ink text-on-ink hover:opacity-90 flex items-center justify-center gap-1.5`}>
          {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}Guardar entrevista
        </button>
        <button type="button" onClick={onCancel} disabled={busy}
          className={`${smallBtn} bg-surface hover:bg-surface-pressed text-ink`}>Cancelar</button>
      </div>
    </div>
  );
}

export function InterviewPanel({ enrollment, onChange, startOpen = false, projectCancelled = false }: {
  enrollment: EnrollmentWithVolunteer; onChange: (interview: Interview) => void;
  /** §279: se llegó desde el panel con esta postulación marcada: si se puede agendar, el formulario arranca abierto. */
  startOpen?: boolean;
  projectCancelled?: boolean;
}) {
  const confirm = useConfirm();
  // Con qué arranca el formulario y qué entrevista había al abrirlo; null, cerrado.
  const [form, setForm] = useState<{ initial: Values; from: Interview | null } | null>(() =>
    (startOpen && enrollment.status === 'pending' && enrollment.interview?.status !== 'scheduled' ? { initial: EMPTY, from: null } : null));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const iv = enrollment.interview;
  const scheduled = iv?.status === 'scheduled' ? iv : null;
  // §271: la entrevista en el calendario de la ONG, con el nombre de quien se postuló. Si ya pasó, no se ofrece.
  const calendarEvent = scheduled && !interviewPassed(scheduled)
    && { ...interviewEvent(scheduled, '', ''), title: `Entrevista con ${enrollment.volunteer_name}` };

  const canSchedule = enrollment.status === 'pending' && !projectCancelled;
  if (!hasInterviewPanel(enrollment, projectCancelled)) return null;

  const run = async (call: () => Promise<{ interview: Interview }>) => {
    setBusy(true);
    setError('');
    try {
      const { interview } = await call();
      onChange(interview);
      setForm(null);
    } catch (e) {
      setError(userMessage(e, 'No pudimos guardar la entrevista. Revisá tu conexión y probá de nuevo.'));
    } finally {
      setBusy(false);
    }
  };

  const save = (from: Interview | null, values: Values) => {
    // La fila se actualiza sola: si otra persona del equipo la cambió con el formulario abierto, no se la pisa sin decirlo.
    if (!sameInterview(from, scheduled)) {
      setForm({ initial: values, from: scheduled });
      setError(scheduled
        ? `Mientras completabas, otra persona del equipo la dejó para el ${interviewWhen(scheduled)}. Para cambiarla igual, guardá de nuevo.`
        : 'Mientras completabas, otra persona del equipo la canceló. Para agendarla igual, guardá de nuevo.');
      return;
    }
    // Solo lo cargado: un campo vacío no se manda (el backend lo toma como "sin link" o "sin lugar").
    const body: InterviewInput = { date: values.date, time: values.time };
    for (const k of ['link', 'place', 'note'] as const) if (values[k].trim()) body[k] = values[k].trim();
    void run(() => (scheduled ? api.enrollments.updateInterview(enrollment.id, body) : api.enrollments.scheduleInterview(enrollment.id, body)));
  };

  const cancel = async () => {
    const ok = await confirm({
      title: '¿Cancelar la entrevista?',
      body: `A ${enrollment.volunteer_name} le llega un aviso. La postulación sigue pendiente.`,
      confirmLabel: 'Cancelar entrevista',
      cancelLabel: 'Volver',
      danger: true,
    });
    if (ok) void run(() => api.enrollments.updateInterview(enrollment.id, { status: 'cancelled' }));
  };

  return (
    <section aria-label={`Entrevista con ${enrollment.volunteer_name}`} className="mt-3 ml-13 flex flex-col gap-2">
      {iv?.status === 'done' && (
        <p className="text-xs text-ink-soft flex items-center gap-1.5">
          <CalendarClock className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Entrevista realizada</span> <span className="text-ink-muted">({interviewWhen(iv)})</span>
        </p>
      )}

      {scheduled && !form && (
        <div className="p-3 rounded-xl bg-surface-soft flex flex-col gap-1.5">
          <p className="text-xs font-semibold text-ink flex items-center gap-1.5">
            <CalendarClock className="w-3.5 h-3.5" aria-hidden="true" />Entrevista: {interviewWhen(scheduled)}
          </p>
          {scheduled.place && <p className="text-xs text-ink-soft wrap-anywhere">{scheduled.place}</p>}
          {scheduled.link && (
            <a href={scheduled.link} target="_blank" rel="noopener noreferrer" aria-label="Abrir el link de la entrevista"
              className="text-xs font-semibold text-ink underline break-all">{scheduled.link}</a>
          )}
          {scheduled.note && <p className="text-xs text-ink-muted italic wrap-anywhere">{scheduled.note}</p>}
          {calendarEvent && (
            <p className="text-xs flex flex-wrap gap-x-3">
              <a href={googleCalendarUrl(calendarEvent)} target="_blank" rel="noopener noreferrer" className="font-semibold text-ink underline">Agregar a Google Calendar</a>
              <a href={icsHref(toIcs(calendarEvent, scheduled.id))} download="entrevista.ics" className="font-semibold text-ink underline">Descargar .ics</a>
            </p>
          )}
          <div className="flex flex-wrap gap-2 mt-1">
            {!projectCancelled && (
              <button type="button" disabled={busy} onClick={() => setForm({ from: scheduled, initial: { date: scheduled.date, time: scheduled.time,
                link: scheduled.link ?? '', place: scheduled.place ?? '', note: scheduled.note ?? '' } })}
                className={`${smallBtn} bg-surface hover:bg-surface-pressed text-ink`}>Reprogramar</button>
            )}
            <button type="button" disabled={busy} onClick={() => void cancel()}
              className={`${smallBtn} bg-surface hover:bg-surface-pressed text-critical`}>Cancelar entrevista</button>
            {interviewPassed(scheduled) && (
              <button type="button" disabled={busy} onClick={() => void run(() => api.enrollments.updateInterview(enrollment.id, { status: 'done' }))}
                className={`${smallBtn} bg-surface hover:bg-surface-pressed text-people-text`}>Marcar realizada</button>
            )}
          </div>
        </div>
      )}

      {!scheduled && !form && canSchedule && (
        <button type="button" onClick={() => setForm({ initial: EMPTY, from: null })}
          className={`${smallBtn} self-start bg-surface-soft hover:bg-surface-pressed text-ink flex items-center gap-1.5`}>
          <CalendarClock className="w-3.5 h-3.5" aria-hidden="true" />Agendar entrevista
        </button>
      )}

      {form && canSchedule && (
        <InterviewForm initial={form.initial} busy={busy} onSave={values => save(form.from, values)} onCancel={() => { setForm(null); setError(''); }} />
      )}

      {error && <p role="alert" className="text-xs text-critical">{error}</p>}
    </section>
  );
}
