// Mis voluntariados (DESIGN.md → Mis voluntariados): cuatro pestañas.
//   Próximos      → inscripciones aprobadas de voluntariados que siguen activos
//   Postulaciones → todas las inscripciones, con su estado (o "Voluntariado cancelado": esas están solo acá)
//   Seguidos      → los voluntariados que sigo (grilla)
//   Realizados    → aprobadas en voluntariados terminados (con "Dejá tu reseña")
// El menú "···" de cada fila deja cancelar una postulación pendiente, o darse de baja de un voluntariado activo en el que ya
// te aceptaron. Las dos piden confirmación en un diálogo propio.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { CalendarClock, Check, Clock, MoreHorizontal } from 'lucide-react';
import { api, EnrollmentWithProject, Project } from '../../lib/api';
import { useAuth } from '../../lib/AuthContext';
import { useMenu } from '../../lib/useMenu';
import { MenuPanel } from '../ui/MenuPanel';
import { ReviewsModal } from './ReviewsModal';
import { InlineError } from './LoadError';
import { Photo } from '../ui/Photo';
import { Button } from '../ui/Button';
import { useConfirm, useToast } from '../ui/UiProvider';
import { VolunteeringTile } from '../volunteering/VolunteeringTile';
import { VerifiedBadge } from '../ui/VerifiedBadge';
import { formatNumber, userMessage } from '../../lib/format';
import { interviewPassed, interviewWhen } from './InterviewPanel';
import { CalendarEvent, googleCalendarUrl, icsHref, interviewEvent, projectEvent, schedulePassed, toIcs } from '../../lib/calendar';
import { scheduleLabel } from '../volunteering/projectFacts';

type TabKey = 'upcoming' | 'applications' | 'following' | 'done';

const STATUS: Record<string, { label: string; tone: 'soft' | 'ok' }> = {
  pending:   { label: 'Pendiente',       tone: 'soft' },
  approved:  { label: 'Aceptado',        tone: 'ok' },
  rejected:  { label: 'No seleccionado', tone: 'soft' },
  cancelled: { label: 'Cancelado',       tone: 'soft' },
  project_cancelled: { label: 'Voluntariado cancelado', tone: 'soft' },   // la ONG lo canceló: tapa "Aceptado" y "Pendiente"
};

type LeaveCopy = { action: string; title: string; body: (ngo: string) => string; done: (project: string) => string; failed: string };
const LEAVE: Record<'pending' | 'approved', LeaveCopy> = {
  pending: {
    action: 'Cancelar postulación',
    title: '¿Cancelar tu postulación?',
    body: ngo => `${ngo} deja de verla y le avisamos. Podés volver a postularte más adelante.`,
    done: project => `Cancelaste tu postulación a ${project}`,
    failed: 'No pudimos cancelar la postulación. Probá de nuevo.',
  },
  approved: {
    action: 'Darme de baja',
    title: '¿Te das de baja?',
    body: ngo => `Tu lugar queda libre y le avisamos a ${ngo}. Si después querés volver, tenés que postularte de nuevo.`,
    done: project => `Te diste de baja de ${project}`,
    failed: 'No pudimos darte de baja. Probá de nuevo.',
  },
};
/** Lo que se puede dejar desde el menú. De un voluntariado terminado no hay baja: la participación ya quedó registrada. */
function leaveOf(item: EnrollmentWithProject): LeaveCopy | null {
  if (item.status === 'pending') return LEAVE.pending;
  return item.status === 'approved' && item.project_status === 'active' ? LEAVE.approved : null;
}

function StatusChip({ status, interview }: { status: string; interview?: boolean }) {
  const s = STATUS[status] || STATUS.rejected;
  // Pendiente con entrevista programada: el chip "Entrevista" de DESIGN.md (§262).
  if (status === 'pending' && interview) return (
    <span className="h-7 px-2.5 rounded-full text-xs font-semibold inline-flex items-center gap-1 flex-shrink-0 bg-surface-soft text-ink-soft">
      <CalendarClock size={14} strokeWidth={1.75} aria-hidden="true" />Entrevista
    </span>
  );
  return (
    <span className={`h-7 px-2.5 rounded-full text-xs font-semibold inline-flex items-center gap-1 flex-shrink-0 ${s.tone === 'ok' ? 'bg-people-soft text-people-text' : 'bg-surface-soft text-ink-soft'}`}>
      {status === 'approved' && <Check size={14} strokeWidth={2.25} aria-hidden="true" />}
      {status === 'pending' && <Clock size={14} strokeWidth={1.75} aria-hidden="true" />}
      {s.label}
    </span>
  );
}

/** "Agregar al calendario": Google, o el .ics para cualquier otro. */
function CalendarLinks({ event, id, kind }: { event: CalendarEvent; id: string; kind: 'entrevista' | 'voluntariado' }) {
  return (
    <span className="flex flex-wrap gap-x-3 gap-y-1 mt-0.5">
      <a href={googleCalendarUrl(event)} target="_blank" rel="noopener noreferrer" className="font-semibold text-ink underline">Agregar a Google Calendar</a>
      <a href={icsHref(toIcs(event, id, new Date(), kind))} download={`${kind}.ics`} className="font-semibold text-ink underline">Descargar .ics</a>
    </span>
  );
}

// En el celular, el estado, los datos y las acciones van debajo del título, en ese orden, para que se lea entero. Desde
// `sm`, el estado y las acciones quedan a la derecha.
const BELOW = 'basis-full pl-[68px] sm:order-none sm:basis-auto sm:pl-0 sm:mt-0';
const DETAILS = 'order-2 basis-full pl-[68px] -mt-1 pb-1 flex flex-col gap-0.5 text-[13px]';

export function MyParticipation() {
  const { user, openAuthModal } = useAuth();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const toast = useToast();
  const [items, setItems]       = useState<EnrollmentWithProject[]>([]);
  const [followed, setFollowed] = useState<Project[]>([]);
  const [loading, setLoading]   = useState(true);
  const [error, setError]       = useState('');
  // ?ver=postulaciones (los avisos y el mail de una entrevista): empezar por ahí.
  const asked = useSearchParams()[0].get('ver') === 'postulaciones';
  const [tab, setTab]           = useState<TabKey>('applications');
  const [menuFor, setMenuFor]   = useState<string | null>(null);
  const menu = useMenu(menuFor !== null, () => setMenuFor(null));
  const [reviewTarget, setReviewTarget] = useState<{ id: string; title: string } | null>(null);
  const tabChosen = useRef(asked);

  const load = () => {
    setLoading(true);
    setError('');
    // allSettled no rechaza nunca: los errores de cada pedido se leen en su `status` (de ahí el `void`).
    void Promise.allSettled([api.enrollments.my(), api.follows.myProjects()]).then(([mine, fol]) => {
      if (mine.status === 'rejected') setError(userMessage(mine.reason, 'No pudimos cargar tus voluntariados. Revisá tu conexión.'));
      else setItems(mine.value.enrollments);
      if (fol.status === 'fulfilled') setFollowed(fol.value.projects);
      setLoading(false);
    });
  };

  useEffect(() => {
    if (!user) { setLoading(false); return; }
    if (user.role === 'ngo') { navigate('/ngo/dashboard', { replace: true }); return; }
    if (user.role === 'company') { navigate('/company/profile', { replace: true }); return; }
    load();
  }, [user]);

  const upcoming = useMemo(() => items.filter(i => i.status === 'approved' && i.project_status === 'active'), [items]);
  const done = useMemo(() => items.filter(i => i.status === 'approved' && i.project_status === 'completed'), [items]);
  const applications = useMemo(() => items.filter(i => (i.status as string) !== 'cancelled'), [items]);

  // La primera vez, si hay algo próximo, se empieza por ahí.
  useEffect(() => {
    if (!loading && !tabChosen.current && upcoming.length > 0) setTab('upcoming');
  }, [loading, upcoming.length]);

  const handleLeave = async (item: EnrollmentWithProject, copy: LeaveCopy) => {
    menu.close();
    const ok = await confirm({
      title: copy.title, body: copy.body(item.ngo_name), confirmLabel: copy.action, cancelLabel: 'Volver', danger: true,
    });
    if (!ok) return;
    try {
      await api.enrollments.cancel(item.id);
      setItems(prev => prev.filter(i => i.id !== item.id));
      toast(copy.done(item.title));
    } catch (e) {
      toast(userMessage(e, copy.failed), { kind: 'error' });
    }
  };

  if (!user) return (
    <div className="min-h-screen flex flex-col items-center justify-center gap-3 px-6 text-center bg-canvas">
      <h1 className="text-[22px] font-bold tracking-[-0.3px]">Mis voluntariados</h1>
      <p className="text-[15px] text-ink-soft">Iniciá sesión para ver tus postulaciones y lo que seguís.</p>
      <Button variant="primary" onClick={() => openAuthModal()}>Iniciar sesión</Button>
    </div>
  );

  const tabs: { key: TabKey; label: string; n: number }[] = [
    { key: 'upcoming', label: 'Próximos', n: upcoming.length },
    { key: 'applications', label: 'Postulaciones', n: applications.length },
    { key: 'following', label: 'Seguidos', n: followed.length },
    { key: 'done', label: 'Realizados', n: done.length },
  ];

  const row = (item: EnrollmentWithProject, opts: { menu?: boolean; review?: boolean; hours?: boolean } = {}) => {
    const off = item.project_status === 'cancelled' && item.status !== 'rejected';   // aceptada o pendiente, pero ya no va
    const iv = !off && item.status === 'pending' && item.interview?.status === 'scheduled' ? item.interview : null;
    // §315: un voluntariado en el que ya me aceptaron, si tiene fecha, dice cuándo es y se puede agregar al calendario.
    const when = !off && item.status === 'approved' ? scheduleLabel(item) : null;
    const ev = when ? projectEvent(item, `${window.location.origin}/project/${item.project_id}`) : null;
    const leave = opts.menu ? leaveOf(item) : null;
    return (
    <li key={item.id} className="relative flex flex-wrap items-center gap-3 min-h-[72px]">
      <Link to={`/project/${item.project_id}`} className="flex items-center gap-3 flex-1 min-w-0">
        <Photo src={item.image} className="w-14 h-14 rounded-xl flex-shrink-0" />
        <span className="min-w-0 flex flex-col gap-0.5">
          <span className="text-[15px] font-semibold leading-snug break-words">{item.title}</span>
          <span className="text-[13px] text-ink-muted truncate">{item.ngo_name}{item.ngo_verified && <VerifiedBadge size={14} className="ml-1 align-text-bottom" />}{item.location ? ` · ${item.location.split(',')[0]}` : ''}</span>
          {opts.hours && !!item.hours_logged && (
            <span className="text-[13px] font-semibold text-people-text">{formatNumber(item.hours_logged)} {item.hours_logged === 1 ? 'hora verificada' : 'horas verificadas'} por la ONG</span>
          )}
        </span>
      </Link>
      {opts.review ? (
        <span className={`order-3 -mt-3 flex items-center gap-3 flex-shrink-0 ${BELOW}`}>
          <Link to={`/certificado/${item.id}`} aria-label={`Certificado de ${item.title}`} className="h-11 pr-1 sm:pl-1 inline-flex items-center text-[13px] font-semibold">Certificado</Link>
          <button type="button" onClick={() => setReviewTarget({ id: item.project_id, title: item.title })} className="h-11 px-1 text-[13px] font-semibold">Dejá tu reseña</button>
        </span>
      ) : (
        <span className={`order-1 -mt-1 flex flex-shrink-0 ${BELOW}`}>
          <StatusChip status={off ? 'project_cancelled' : item.status} interview={!!iv} />
        </span>
      )}
      {leave && (
        <div ref={menuFor === item.id ? menu.box : undefined} className="relative flex-shrink-0 -mr-3">
          <button type="button" onClick={() => setMenuFor(menuFor === item.id ? null : item.id)} aria-label={`Opciones de ${item.title}`} aria-expanded={menuFor === item.id}
            className="w-11 h-11 flex-shrink-0 inline-flex items-center justify-center rounded-full text-ink-muted hover:bg-surface-soft">
            <MoreHorizontal size={22} strokeWidth={1.75} aria-hidden="true" />
          </button>
          {menuFor === item.id && (
            <MenuPanel className="right-2 w-60">
              <Link to={`/project/${item.project_id}`} className="h-11 px-3 rounded-lg flex items-center text-[15px] hover:bg-surface-soft">Ver voluntariado</Link>
              <button type="button" onClick={() => handleLeave(item, leave)} className="w-full h-11 px-3 rounded-lg text-left text-[15px] font-semibold text-critical hover:bg-surface-soft">{leave.action}</button>
            </MenuPanel>
          )}
        </div>
      )}
      {iv && (
        // Fuera del <Link> de la fila: el link de la videollamada no puede ir adentro de otro enlace.
        <div className={DETAILS}>
          <span className="font-semibold">Entrevista: {interviewWhen(iv)}</span>
          {iv.place && <span className="text-ink-soft wrap-anywhere">{iv.place}</span>}
          {iv.link && (
            <a href={iv.link} target="_blank" rel="noopener noreferrer" aria-label="Abrir el link de la entrevista"
              className="font-semibold text-ink underline break-all">{iv.link}</a>
          )}
          {iv.note && <span className="text-ink-muted italic wrap-anywhere">{iv.note}</span>}
          {!interviewPassed(iv) && <CalendarLinks event={interviewEvent(iv, item.title, item.ngo_name)} id={iv.id} kind="entrevista" />}
        </div>
      )}
      {ev && (
        <div className={DETAILS}>
          <span className="font-semibold">{when}</span>
          {!schedulePassed(item) && <CalendarLinks event={ev} id={item.project_id} kind="voluntariado" />}
        </div>
      )}
    </li>
    );
  };

  return (
    <div className="min-h-screen bg-canvas md:bg-canvas-soft pb-24 md:pb-6">
      <div className="max-w-[640px] mx-auto md:pt-8">
        <div className="bg-canvas md:rounded-2xl md:border md:border-hairline min-h-[60vh]">
          <h1 className="px-4 pt-4 text-[22px] font-bold tracking-[-0.3px]">Mis voluntariados</h1>
          <div role="tablist" aria-label="Mis voluntariados" className="mt-2 px-4 flex gap-5 border-b border-hairline overflow-x-auto scrollbar-hide">
            {tabs.map(t => (
              <button key={t.key} type="button" role="tab" aria-selected={tab === t.key}
                onClick={() => { tabChosen.current = true; setTab(t.key); }}
                className={`h-11 whitespace-nowrap text-[13px] border-b-2 -mb-px transition-colors ${tab === t.key ? 'border-ink font-bold text-ink' : 'border-transparent font-semibold text-ink-muted'}`}>
                {t.label}{!loading && t.n > 0 ? ` · ${t.n}` : ''}
              </button>
            ))}
          </div>

          <div className="p-4 flex flex-col gap-5" role="tabpanel">
            {loading ? (
              <div role="status" aria-label="Cargando tus voluntariados" className="flex flex-col gap-4">
                {[1, 2, 3].map(i => <div key={i} aria-hidden="true" className="flex gap-3"><div className="w-14 h-14 rounded-xl skeleton" /><div className="flex-1 flex flex-col gap-2 pt-1"><div className="h-4 w-3/4 rounded skeleton" /><div className="h-3 w-1/2 rounded skeleton" /></div></div>)}
              </div>
            ) : error ? (
              <InlineError message={error} onRetry={load} />
            ) : tab === 'upcoming' ? (
              upcoming.length === 0
                ? <Empty text="Todavía no tenés voluntariados próximos" hint="Cuando una ONG acepte tu postulación, aparece acá." cta />
                : <ul className="flex flex-col gap-4">{upcoming.map(i => row(i, { menu: true, hours: true }))}</ul>
            ) : tab === 'applications' ? (
              applications.length === 0
                ? <Empty text="No te postulaste a ningún voluntariado" hint="Elegí uno en Explorar y tocá Inscribirme." cta />
                : (
                  <>
                    <p className="rounded-xl bg-surface-soft px-3.5 py-3 text-[13px] leading-snug text-ink-soft">Las ONG suelen responder en pocos días. Te avisamos por notificación y por email.</p>
                    <ul className="flex flex-col gap-4">{applications.map(i => row(i, { menu: true, hours: true }))}</ul>
                  </>
                )
            ) : tab === 'following' ? (
              followed.length === 0
                ? <Empty text="Todavía no seguís ningún voluntariado" hint="Tocá Seguir en un voluntariado para recibir sus novedades." cta />
                : <div className="grid grid-cols-2 gap-x-2 gap-y-5">{followed.map(p => <VolunteeringTile key={p.id} project={p} />)}</div>
            ) : (
              done.length === 0
                ? <Empty text="Todavía no realizaste voluntariados" hint="Los que termines aparecen acá, con tus horas verificadas." />
                : <ul className="flex flex-col gap-4">{done.map(i => row(i, { review: true, hours: true }))}</ul>
            )}
          </div>
        </div>
      </div>

      {reviewTarget && (
        // El mismo modal que el feed (antes había un ReviewModal aparte que hacía lo mismo; §101): muestra las
        // reseñas de otros y, como la inscripción está aprobada, el formulario para dejar la propia.
        <ReviewsModal
          isOpen
          projectId={reviewTarget.id}
          projectTitle={reviewTarget.title}
          canRate
          onClose={() => setReviewTarget(null)}
        />
      )}
    </div>
  );
}

function Empty({ text, hint, cta }: { text: string; hint: string; cta?: boolean }) {
  return (
    <div className="py-12 text-center flex flex-col items-center gap-1">
      <p className="text-[15px] font-semibold">{text}</p>
      <p className="text-[13px] text-ink-muted max-w-xs">{hint}</p>
      {cta && <Link to="/explore" className="mt-2 h-10 px-4 rounded-[10px] bg-ink text-on-ink text-[15px] font-bold inline-flex items-center">Explorar voluntariados</Link>}
    </div>
  );
}
