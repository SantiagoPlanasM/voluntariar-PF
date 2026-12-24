// Postulaciones de la ONG (/ngo/postulaciones y, para un coordinador, /equipo/:ngoId/postulaciones; §319).
// Todas las de todos los voluntariados juntas, pensada para cientos: pestañas por estado con su cantidad, filtros
// (voluntariado con sus cupos, entrevista, solo con CV, búsqueda, orden), de a 50 con "Mostrar más", y decisión en lote.
// El lote manda las elegidas de la más vieja a la más nueva (orden de llegada) en tandas de 500; el backend aprueba hasta
// llenar los cupos de cada voluntariado (regla 20) y el resumen dice qué pasó con cada una. La lógica, en lib/applications.ts.
// Cupos por rol (§360): cada postulación muestra su rol y la ONG lo cambia; si el rol o el voluntariado están completos,
// "Sumar un cupo" agrega un lugar (al rol y al total).
// Con el voluntariado cancelado no se acepta a nadie: esas filas dicen por qué y solo dejan rechazar. La propia (quien
// coordina también se puede postular) no tiene acciones ni se elige: la resuelve otra persona de la ONG.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { ArrowLeft, CalendarClock, Check, FileText, Loader2, Plus, X } from 'lucide-react';
import { api, BulkSummary, ManagedProject, NgoEnrollment, NgoEnrollmentsPage } from '../../lib/api';
import { openCv } from '../../lib/cv';
import { timeAgo, userMessage } from '../../lib/format';
import {
  ApplicationFilters, DEFAULT_FILTERS, InterviewFilter, OWN_APPLICATION, SortKey, StatusFilter,
  bulkOrder, chunk, countByStatus, filterApplications, mergeSummaries, noRoom, summaryText,
} from '../../lib/applications';
import { useLatestRequest } from '../../lib/useLatestRequest';
import { useLiveRefresh } from '../../lib/useLiveRefresh';
import { Avatar } from '../ui/Avatar';
import { Button, ButtonLink } from '../ui/Button';
import { PROFILE_FIELD } from '../ui/fieldStyles';
import { useConfirm, useToast } from '../ui/UiProvider';
import { rejectManyQuestion, rejectQuestion } from '../volunteering/status';
import { EnrollmentPhone } from './EnrollmentPhone';
import { hasInterviewPanel, interviewWhen } from './InterviewPanel';
import { InlineError } from './LoadError';

const NETWORK_ERROR = 'No pudimos conectarnos. Revisá tu conexión y probá de nuevo.';
const PAGE = 50;
const TABS: { key: StatusFilter; label: string }[] = [
  { key: 'pending', label: 'Pendientes' }, { key: 'approved', label: 'Aprobadas' },
  { key: 'rejected', label: 'Rechazadas' }, { key: 'all', label: 'Todas' },
];
const STATUS_LABEL: Record<NgoEnrollment['status'], string> = {
  pending: 'Pendiente', approved: 'Aprobada', rejected: 'Rechazada', cancelled: 'Cancelada',
};
const ZERO: BulkSummary = { applied: 0, unchanged: 0, full: 0, cancelled: 0, stale: 0, not_found: 0 };
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

export function NGOApplications({ team = false }: { team?: boolean }) {
  const { ngoId } = useParams();
  const scope = team ? ngoId : undefined;
  const confirm = useConfirm();
  const [data, setData] = useState<NgoEnrollmentsPage | null>(null);
  const [loadError, setLoadError] = useState('');
  const [filters, setFiltersState] = useState<ApplicationFilters>(DEFAULT_FILTERS);
  const [visible, setVisible] = useState(PAGE);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; done: boolean } | null>(null);
  const [error, setError] = useState('');

  // El pedido de un aviso y el de una decisión pueden cruzarse: el más viejo no puede traer de vuelta a alguien ya resuelto.
  const latest = useLatestRequest();
  /** `quiet`: recargar sin vaciar la pantalla (después de decidir, o cuando llega un aviso). */
  const load = useCallback(async (quiet = false) => {
    const req = latest.start();
    if (!quiet) { setData(null); setLoadError(''); }
    try {
      const page = await api.enrollments.manage(scope);
      if (latest.isLatest(req)) { setData(page); setLoadError(''); }
    } catch (err) { if (!quiet && latest.isLatest(req)) setLoadError(userMessage(err, NETWORK_ERROR)); }
  }, [scope, latest]);
  useEffect(() => { void load(); }, [load]);
  useLiveRefresh(data !== null || loadError !== '', () => void load(true));

  // Cambiar un filtro vuelve a la primera página y vacía la selección: no se decide sobre lo que ya no se ve.
  const setFilters = (patch: Partial<ApplicationFilters>) => {
    setFiltersState((f) => ({ ...f, ...patch }));
    setVisible(PAGE);
    setSelected(new Set());
  };

  const list = data?.enrollments ?? [];
  const filtered = useMemo(() => filterApplications(list, filters), [list, filters]);
  const counts = useMemo(() => countByStatus(list, filters.project), [list, filters.project]);
  const shown = filtered.slice(0, visible);
  const choosable = useMemo(() => filtered.filter((e) => !e.is_mine), [filtered]);
  const allSelected = choosable.length > 0 && choosable.every((e) => selected.has(e.id));
  // Las elegidas que siguen a la vista, de la más vieja a la más nueva. La lista cambia sola con cada aviso, también con la pregunta
  // abierta: `chosenNow` son las de este momento.
  const chosen = useMemo(() => bulkOrder(choosable, selected), [choosable, selected]);
  const chosenNow = useRef(chosen);
  useEffect(() => { chosenNow.current = chosen; }, [chosen]);

  const toggle = (id: string) => setSelected((s) => { const next = new Set(s); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(choosable.map((e) => e.id)));

  /** `gone`: las que se habían elegido y ya no se deciden, porque dejaron de verse. */
  const decide = async (ids: string[], status: 'approved' | 'rejected', gone = 0) => {
    setBusy(true);
    setNotice(null);
    setError('');
    let total: BulkSummary = { ...ZERO, stale: gone };
    let done = 0;
    try {
      for (const part of chunk(ids)) {
        total = mergeSummaries(total, (await api.enrollments.bulk(part, status)).summary);
        done += 1;
      }
      setNotice({ text: summaryText(total, status), done: total.applied > 0 });
      setSelected(new Set());
    } catch (err) {
      setError(userMessage(err, NETWORK_ERROR));
    } finally {
      if (done > 0) await load(true);
      setBusy(false);
    }
  };

  const decideSelected = async (status: 'approved' | 'rejected') => {
    const asked = chosen;
    const what = plural(asked.length, 'postulación', 'postulaciones');
    const ok = await confirm(status === 'approved'
      ? { title: `¿Aprobar ${what}?`, confirmLabel: 'Aprobar', cancelLabel: 'Volver',
          body: 'Se aprueban por orden de llegada (las más viejas primero) hasta llenar los cupos de cada voluntariado; las que no entren siguen igual. A cada persona le llega un aviso y un email.' }
      : rejectManyQuestion(what));
    if (!ok) return;
    const still = new Set(chosenNow.current);
    const ids = asked.filter((id) => still.has(id));
    await decide(ids, status, asked.length - ids.length);
  };

  const decideOne = async (e: NgoEnrollment, status: 'approved' | 'rejected') => {
    if (status === 'rejected' && !(await confirm(rejectQuestion(e.volunteer_name, e.project_title, e.status)))) return;
    await decide([e.id], status);
  };

  const projectOf = (id: string) => data?.projects.find((p) => p.id === id);

  const back = team ? `/equipo/${ngoId}` : '/ngo/dashboard';
  const detail = (e: NgoEnrollment) => `${team ? `/equipo/${ngoId}` : '/ngo/dashboard'}/project/${e.project_id}?postulacion=${e.id}`;

  return (
    <div className="min-h-screen bg-canvas-soft pb-28">
      <div className="max-w-[880px] mx-auto px-4 pt-2 md:pt-8 flex flex-col gap-4">
        <header className="flex items-center gap-1 -ml-3">
          <Link to={back} aria-label="Volver" className="w-11 h-11 flex-shrink-0 flex items-center justify-center rounded-full hover:bg-surface-soft">
            <ArrowLeft size={22} strokeWidth={1.75} aria-hidden="true" />
          </Link>
          <div className="min-w-0">
            <h1 className="text-[22px] font-bold tracking-[-0.3px]">Postulaciones</h1>
            {data && <p className="text-[13px] text-ink-muted truncate">{data.ngo.name}</p>}
          </div>
        </header>

        {loadError ? (
          <InlineError message={loadError} onRetry={() => void load()} />
        ) : !data ? (
          <Loader2 className="w-5 h-5 animate-spin text-ink-muted" aria-label="Cargando" />
        ) : (
          <>
            {data.truncated && (
              <p className="rounded-xl bg-surface border border-hairline p-3 text-[13px] text-ink-soft">
                Se muestran las 2000 postulaciones más nuevas. Filtrá por voluntariado para ver el resto.
              </p>
            )}

            {/* overflow-y-hidden (§322): el -mb-px de las pestañas dibujaba una barra de scroll vertical. */}
            <div role="tablist" aria-label="Estado" className="flex border-b border-hairline overflow-x-auto overflow-y-hidden">
              {TABS.map((t) => (
                <button key={t.key} type="button" role="tab" aria-selected={filters.status === t.key}
                  onClick={() => setFilters({ status: t.key })}
                  className={`flex-1 min-w-0 h-12 flex flex-col items-center justify-center leading-tight text-[13px] border-b-2 -mb-px ${filters.status === t.key ? 'border-ink font-bold text-ink' : 'border-transparent font-semibold text-ink-muted'}`}>
                  {/* §364: la cantidad abajo, para que las cuatro entren a 375 px (antes, barra de scroll con flechas). */}
                  {t.label} <span className="tabular-nums text-xs">{counts[t.key]}</span>
                </button>
              ))}
            </div>

            <section aria-label="Filtros" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Field id="ap-project" label="Voluntariado">
                <select id="ap-project" className={PROFILE_FIELD} value={filters.project} onChange={(e) => setFilters({ project: e.target.value })}>
                  <option value="">Todos</option>
                  {data.projects.map((p) => (
                    <option key={p.id} value={p.id}>{p.title} ({p.current_volunteers}/{p.volunteers_needed} cupos)</option>
                  ))}
                </select>
              </Field>
              <Field id="ap-interview" label="Entrevista">
                <select id="ap-interview" className={PROFILE_FIELD} value={filters.interview}
                  onChange={(e) => setFilters({ interview: e.target.value as InterviewFilter })}>
                  <option value="any">Cualquiera</option>
                  <option value="scheduled">Con entrevista programada</option>
                  <option value="none">Sin entrevista</option>
                </select>
              </Field>
              <Field id="ap-sort" label="Ordenar">
                <select id="ap-sort" className={PROFILE_FIELD} value={filters.sort} onChange={(e) => setFilters({ sort: e.target.value as SortKey })}>
                  <option value="newest">Más nuevas primero</option>
                  <option value="oldest">Más viejas primero</option>
                  <option value="name">Por nombre</option>
                </select>
              </Field>
              <Field id="ap-q" label="Buscar">
                <input id="ap-q" type="search" className={PROFILE_FIELD} placeholder="Nombre o mail" value={filters.q}
                  onChange={(e) => setFilters({ q: e.target.value })} />
              </Field>
              <label className="flex items-center gap-2 text-[15px] sm:col-span-2 lg:col-span-4">
                <input type="checkbox" checked={filters.cvOnly} onChange={(e) => setFilters({ cvOnly: e.target.checked })} className="w-4 h-4" />
                Solo con CV
              </label>
            </section>

            {notice && <p role="status" className={`text-[15px] font-semibold ${notice.done ? 'text-people-text' : 'text-ink'}`}>{notice.text}</p>}
            {error && <p role="alert" className="text-[13px] font-medium text-critical">{error}</p>}

            {filtered.length === 0 ? (
              <div className="rounded-xl bg-surface border border-hairline p-6 text-center flex flex-col items-center gap-3">
                <p className="text-[15px] text-ink-soft">Ninguna postulación con estos filtros.</p>
                <Button variant="secondary" onClick={() => setFilters(DEFAULT_FILTERS)}>Limpiar filtros</Button>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between gap-3 px-1">
                  <label className="flex items-center gap-2 text-[13px] font-semibold text-ink-soft">
                    <input type="checkbox" checked={allSelected} onChange={toggleAll} className="w-4 h-4"
                      aria-label={`Elegir las ${choosable.length} que se ven con estos filtros`} />
                    Elegir todas
                  </label>
                  <p className="text-[13px] text-ink-muted">
                    {shown.length < filtered.length ? `Mostrando ${shown.length} de ${filtered.length}` : plural(filtered.length, 'postulación', 'postulaciones')}
                  </p>
                </div>
                <div className="flex flex-col gap-2">
                  {shown.map((e) => (
                    <Row key={e.id} e={e} checked={selected.has(e.id)} onToggle={() => toggle(e.id)} busy={busy}
                      showStatus={filters.status === 'all'} interviewHref={detail(e)} project={projectOf(e.project_id)}
                      onDecide={(status) => void decideOne(e, status)} onError={setError} onChanged={() => load(true)} />
                  ))}
                </div>
                {shown.length < filtered.length && (
                  <Button variant="secondary" onClick={() => setVisible((v) => v + PAGE)} className="self-center">Mostrar más</Button>
                )}
              </>
            )}
          </>
        )}
      </div>

      {chosen.length > 0 && (
        <section aria-label="Elegidas"
          className="fixed bottom-[calc(64px+env(safe-area-inset-bottom,0px))] md:bottom-4 inset-x-4 md:right-auto md:left-[calc(50%+36px)] lg:left-[calc(50%+122px)] md:-translate-x-1/2 md:w-[640px] z-30 rounded-2xl bg-surface border border-hairline shadow-lg p-3 flex flex-wrap items-center gap-2">
          <p className="text-[15px] font-bold flex-1 min-w-[120px]">{plural(chosen.length, 'elegida', 'elegidas')}</p>
          <Button variant="primary" disabled={busy} onClick={() => void decideSelected('approved')}>Aprobar {chosen.length}</Button>
          <Button variant="danger" disabled={busy} onClick={() => void decideSelected('rejected')}>Rechazar {chosen.length}</Button>
          <Button variant="text" disabled={busy} onClick={() => setSelected(new Set())}>Quitar selección</Button>
        </section>
      )}
    </div>
  );
}

function Field({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-[13px] font-semibold text-ink-soft">{label}</label>
      {children}
    </div>
  );
}

function Row({ e, checked, onToggle, busy, showStatus, interviewHref, project, onDecide, onError, onChanged }: {
  e: NgoEnrollment; checked: boolean; onToggle: () => void; busy: boolean; showStatus: boolean; interviewHref: string;
  project?: ManagedProject; onDecide: (status: 'approved' | 'rejected') => void; onError: (msg: string) => void;
  onChanged: () => Promise<void>;
}) {
  const name = e.volunteer_name;
  const live = e.status === 'pending' || e.status === 'approved';
  const open = live && !e.is_mine;
  // Una rechazada también: así se arregla un rechazo por error.
  const canApprove = !e.is_mine && (e.status === 'pending' || e.status === 'rejected');
  const cancelled = project?.status === 'cancelled';
  // Por qué no entra; una aprobada ya tiene su lugar.
  const full = canApprove && project ? noRoom(e, project) : '';
  const viewCv = async () => {
    try { await openCv(e.user_id); } catch (err) { onError(userMessage(err, NETWORK_ERROR)); }
  };
  return (
    <article aria-label={name} className={`rounded-xl bg-surface border p-3 flex gap-3 ${checked ? 'border-ink' : 'border-hairline'}`}>
      <input type="checkbox" checked={checked} disabled={e.is_mine} onChange={onToggle} aria-label={`Elegir a ${name}`} className="w-4 h-4 mt-3 flex-shrink-0" />
      <Avatar src={e.volunteer_avatar} name={name} size={40} />
      <div className="flex-1 min-w-0 flex flex-col gap-0.5">
        <p className="text-[15px] font-semibold flex flex-wrap items-center gap-x-2">
          <Link to={`/volunteer/${e.user_id}`} className="hover:underline truncate">{name}</Link>
          {showStatus && <span className="text-xs font-semibold text-ink-soft">{STATUS_LABEL[e.status]}</span>}
        </p>
        <p className="text-[13px] text-ink-soft truncate">{e.project_title} · {timeAgo(e.created_at)}</p>
        {e.message && <p className="text-[13px] text-ink-soft line-clamp-2 break-words">{e.message}</p>}
        <EnrollmentPhone phone={e.phone} name={name} />
        {open && project && !cancelled && <RoleControls e={e} project={project} full={full} disabled={busy} onError={onError} onChanged={onChanged} />}
        {e.status === 'rejected' && full && !cancelled && <p className="text-xs font-semibold text-ink-soft">{full}</p>}
        {live && e.is_mine && <p className="text-xs font-semibold text-ink-soft">{OWN_APPLICATION}</p>}
        {canApprove && cancelled && (
          <p className="text-xs font-semibold text-ink-soft">Este voluntariado está cancelado. Para aceptar gente, hay que volver a activarlo.</p>
        )}
        {e.interview?.status === 'scheduled' && (
          <p className="text-xs font-semibold text-ink-soft">Entrevista: {interviewWhen(e.interview)}</p>
        )}
        <div className="flex flex-wrap gap-1.5 mt-1.5">
          {canApprove && !cancelled && (
            <Button variant="primary" disabled={busy || full !== ''} onClick={() => onDecide('approved')} aria-label={`Aprobar a ${name}`} className="!h-9 !px-3 !text-[13px]">
              <Check size={16} strokeWidth={2.25} aria-hidden="true" />Aprobar
            </Button>
          )}
          {open && (
            <Button variant="text" disabled={busy} onClick={() => onDecide('rejected')} aria-label={`Rechazar a ${name}`} className="!h-9 !px-2 !text-[13px]">
              <X size={16} strokeWidth={2} aria-hidden="true" />Rechazar
            </Button>
          )}
          {e.has_cv && (
            <Button variant="text" onClick={() => void viewCv()} aria-label={`Ver CV de ${name}`} className="!h-9 !px-2 !text-[13px]">
              <FileText size={16} strokeWidth={1.75} aria-hidden="true" />CV
            </Button>
          )}
          {!e.is_mine && hasInterviewPanel(e, cancelled) && (
            <ButtonLink variant="text" to={interviewHref} aria-label={`Entrevista con ${name}`} className="!h-9 !px-2 !text-[13px]">
              <CalendarClock size={16} strokeWidth={2} aria-hidden="true" />Entrevista
            </ButtonLink>
          )}
        </div>
      </div>
    </article>
  );
}

/** §360: el rol de una postulación abierta (pendiente o aprobada) y, si no hay lugar (`full`, de `noRoom`), "Sumar un cupo". */
function RoleControls({ e, project, full, disabled, onError, onChanged }: {
  e: NgoEnrollment; project: ManagedProject; full: string; disabled: boolean; onError: (msg: string) => void; onChanged: () => Promise<void>;
}) {
  const toast = useToast();
  const [working, setWorking] = useState(false);
  const run = async (action: () => Promise<unknown>) => {
    setWorking(true);
    onError('');
    try { await action(); await onChanged(); }
    catch (err) { onError(userMessage(err, NETWORK_ERROR)); }
    finally { setWorking(false); }
  };
  const roles = project.roles;
  const role = roles.find((r) => r.id === e.role_id);
  const canAdd = !roles.length || !!role;   // con roles, el cupo se le suma a uno
  const addSlot = async () => {
    await api.projects.addSlot(project.id, role?.id);
    toast(`Sumaste un cupo${role ? ` a ${role.name}` : ''} en "${project.title}"`);
  };
  const off = disabled || working;
  const selectId = `ap-rol-${e.id}`;

  return (
    <div className="flex flex-col gap-1 mt-1">
      {roles.length > 0 && (
        <div className="flex items-center gap-2">
          <label htmlFor={selectId} className="text-xs font-semibold text-ink-soft flex-shrink-0">Rol</label>
          <select id={selectId} value={e.role_id ?? ''} disabled={off} className={`${PROFILE_FIELD} !h-9 !text-[13px] min-w-0 flex-1 sm:flex-none sm:w-64`}
            onChange={(ev) => void run(() => api.enrollments.setRole(e.id, ev.target.value || null))}>
            <option value="">Donde haga falta</option>
            {roles.map((r) => <option key={r.id} value={r.id}>{r.name} · {r.filled}/{r.slots}</option>)}
          </select>
        </div>
      )}
      {full && (
        <div className="flex flex-wrap items-center gap-x-2">
          <p className="text-xs font-semibold text-critical">
            {full}
            {!canAdd && ': elegí un rol para sumarle un cupo'}
          </p>
          {canAdd && (
            <Button variant="text" disabled={off} onClick={() => void run(addSlot)}
              aria-label={`Sumar un cupo${role ? ` a ${role.name}` : ''} en ${project.title}`} className="!h-9 !px-2 !text-[13px]">
              <Plus size={16} strokeWidth={2} aria-hidden="true" />Sumar un cupo
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
