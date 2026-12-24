// Panel de administración: validaciones de ONG (/admin/validaciones, §317; DESIGN.md → Validación de ONGs, "Revisión").
// Lo usan los mails de ADMIN_EMAILS, sean del rol que sean. La autorización es de la API (regla 15): si responde 403,
// la pantalla lo dice. Cada fila: la ONG, el CUIT, la personería, los dos PDF (link firmado que vence) y, si está en
// revisión, "Aprobar" (con confirmación) o "Rechazar" (con el motivo, que le llega a la ONG por notificación y email).
// La que se decide se va de "En revisión" y un aviso dice qué se hizo; en "Todas" queda con su estado.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { FileText, Loader2 } from 'lucide-react';
import { api, AdminValidation, ApiError, ValidationDoc } from '../../lib/api';
import { useAuth } from '../../lib/AuthContext';
import { openSignedLink } from '../../lib/cv';
import { useLatestRequest } from '../../lib/useLatestRequest';
import { timeAgo, userMessage } from '../../lib/format';
import { REASON_MAX, checkRejectReason, legalTypeLabel } from '../../lib/ngoValidation';
import { Button } from '../ui/Button';
import { useConfirm, useToast } from '../ui/UiProvider';
import { InlineError } from './LoadError';
import { ValidationChip } from './NGOValidation';

const NETWORK_ERROR = 'No pudimos conectarnos. Revisá tu conexión y probá de nuevo.';
/** El 403 de la API (lib/ngoValidation.js, requireAdmin) cuando el mail es de admin pero la sesión no es de Google. */
const GOOGLE_REQUIRED = 'Para administrar, entrá con Google';
const DOCS: { key: ValidationDoc; view: string }[] = [
  { key: 'statute', view: 'Ver estatuto' },
  { key: 'registration', view: 'Ver constancia' },
];

/** `decided`: se decidió acá, desde que se cargó la lista. */
type Row = AdminValidation & { decided?: boolean };

/** Al decidir, los botones se deshabilitan o se van, y el foco se pierde con ellos: lo pone en `el`. A quien ya está en otro
 *  lado no lo mueve. */
function recoverFocus(el: HTMLElement | null) {
  if (!document.activeElement || document.activeElement === document.body) el?.focus({ preventScroll: true });
}

export function AdminValidations() {
  const { user, openAuthModal } = useAuth();
  const toast = useToast();
  const [all, setAll] = useState(false);
  const [items, setItems] = useState<Row[] | null>(null);
  const [error, setError] = useState<{ message: string; forbidden: boolean } | null>(null);
  const results = useRef<HTMLElement>(null);
  const latest = useLatestRequest();

  const load = useCallback(() => {
    const req = latest.start();
    setError(null);
    setItems(null);
    api.admin.validations.list(all)
      .then(({ validations }) => { if (latest.isLatest(req)) setItems(validations); })
      .catch((err) => latest.isLatest(req) && setError(err instanceof ApiError && err.status === 403
        // §356: el admin tiene que haber entrado con Google; la API lo distingue con este mensaje.
        ? { message: err.message === GOOGLE_REQUIRED
              ? 'Para administrar, cerrá sesión y entrá con Google.'
              : 'Esta pantalla es solo para el equipo de Sumate.', forbidden: true }
        : { message: userMessage(err, NETWORK_ERROR), forbidden: false }));
  }, [all, latest]);
  useEffect(() => { if (user) load(); }, [user, load]);

  // Una que decidió otro administrador no se va de "En revisión": queda con el mensaje que lo dice.
  const shown = items?.filter((v) => all || !v.decided) ?? null;
  const gone = (items?.length ?? 0) - (shown?.length ?? 0);
  useEffect(() => { if (gone > 0) recoverFocus(results.current); }, [gone]);

  if (!user) {
    return (
      <div className="min-h-screen bg-canvas-soft flex flex-col items-center justify-center gap-3 px-6 text-center">
        <h1 className="text-[15px] font-normal text-ink-soft">Iniciá sesión para ver las validaciones.</h1>
        <button type="button" onClick={() => openAuthModal()} className="h-10 px-4 rounded-[10px] bg-ink text-on-ink text-[15px] font-bold">Iniciar sesión</button>
      </div>
    );
  }

  const replace = (v: Row) => setItems((list) => list?.map((x) => (x.id === v.id ? v : x)) ?? list);
  const decided = (v: AdminValidation, done: string) => { replace({ ...v, decided: true }); toast(done); };
  const filters = [{ key: false, label: 'En revisión' }, { key: true, label: 'Todas' }];

  return (
    <div className="min-h-screen bg-canvas-soft pb-8">
      <div className="max-w-[720px] mx-auto px-4 pt-4 md:pt-8 flex flex-col gap-4">
        <h1 className="text-[22px] font-bold tracking-[-0.3px]">Validaciones de ONG</h1>
        {error?.forbidden ? (
          <p className="text-[15px] text-ink-soft">{error.message}</p>
        ) : (
          <>
            <div role="radiogroup" aria-label="Qué validaciones ver" className="h-10 p-1 rounded-[10px] bg-surface-soft flex max-w-[320px]">
              {filters.map((f) => (
                <button key={f.label} type="button" role="radio" aria-checked={all === f.key} onClick={() => setAll(f.key)}
                  className={`flex-1 rounded-lg text-[13px] transition-colors ${all === f.key ? 'bg-surface font-bold text-ink' : 'font-semibold text-ink-soft'}`}>
                  {f.label}
                </button>
              ))}
            </div>
            <section ref={results} tabIndex={-1} aria-label="Validaciones" className="flex flex-col gap-3">
              {error ? (
                <InlineError message={error.message} onRetry={load} />
              ) : !shown ? (
                <Loader2 className="w-5 h-5 animate-spin text-ink-muted" aria-label="Cargando" />
              ) : shown.length === 0 ? (
                <p className="text-[15px] text-ink-soft">{all ? 'Todavía no hay validaciones.' : 'No hay validaciones en revisión.'}</p>
              ) : (
                shown.map((v) => <ValidationRow key={v.id} v={v} onChange={replace} onDecided={decided} />)
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}

/** Dónde queda el foco cuando termina una decisión y la tarjeta sigue ahí: en el botón, para probar de nuevo, o en la tarjeta si
 *  ya no hay nada para decidir. */
function useFocusAfterDeciding(deciding: boolean) {
  const card = useRef<HTMLElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const before = useRef(false);
  useEffect(() => {
    if (before.current && !deciding) recoverFocus(button.current?.disabled === false ? button.current : card.current);
    before.current = deciding;
  }, [deciding]);
  return { card, button };
}

function ValidationRow({ v, onChange, onDecided }:
  { v: AdminValidation; onChange: (v: AdminValidation) => void; onDecided: (v: AdminValidation, done: string) => void }) {
  const confirm = useConfirm();
  const [busy, setBusy] = useState<'open' | 'decide' | null>(null);
  const focus = useFocusAfterDeciding(busy === 'decide');
  const [error, setError] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');

  // La validación como está ahora. Si no se puede traer, la fila queda como estaba, con el mensaje del error.
  const refresh = async () => {
    try {
      const now = (await api.admin.validations.list(true)).validations.find((x) => x.id === v.id);
      if (now) onChange(now);
    } catch { /* ya hay un mensaje */ }
  };
  const run = async (kind: 'open' | 'decide', fn: () => Promise<void>) => {
    setError('');
    setBusy(kind);
    try { await fn(); }
    catch (err) {
      setError(userMessage(err, NETWORK_ERROR));
      // 409: lo que muestra la fila ya no es lo que hay (la ONG volvió a enviar o cambió sus datos, u otro admin ya decidió).
      if (err instanceof ApiError && err.status === 409) await refresh();
    }
    finally { setBusy(null); }
  };

  const approve = async () => {
    const ok = await confirm({
      title: `¿Validar ${v.ngo_name}?`,
      body: 'Va a aparecer con la insignia azul. Le avisamos por notificación y por email.',
      confirmLabel: 'Validar', cancelLabel: 'Volver',
    });
    if (!ok) return;
    await run('decide', async () => { onDecided((await api.admin.validations.approve(v)).validation, `Validaste ${v.ngo_name}`); });
  };

  const reject = async () => {
    const problem = checkRejectReason(reason);
    if (problem) { setError(problem); return; }
    await run('decide', async () => {
      const { validation } = await api.admin.validations.reject(v, reason.trim());
      setRejecting(false);
      onDecided(validation, `Rechazaste la validación de ${v.ngo_name}`);
    });
  };

  const pending = v.status === 'pending';
  // La insignia vale para un solo CUIT: con otro en el perfil, la API no deja aprobar.
  const otherCuit = pending && Boolean(v.profile_cuit) && v.profile_cuit !== v.cuit;
  return (
    <article ref={focus.card} tabIndex={-1} aria-label={v.ngo_name} className="rounded-xl bg-surface border border-hairline p-4 flex flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <Link to={`/ngo/${encodeURIComponent(v.ngo_id)}`} className="text-[15px] font-bold hover:underline">{v.ngo_name}</Link>
          <p className="text-[13px] text-ink-soft">CUIT {v.cuit} · {legalTypeLabel(v.legal_type)}</p>
          <p className="text-[13px] text-ink-muted">{v.status === 'outdated' ? 'Cambió' : 'Enviada'} {timeAgo(v.submitted_at)}</p>
        </div>
        <ValidationChip status={v.status} />
      </div>
      {otherCuit && (
        <p className="text-[13px] font-medium text-critical">
          En el perfil tiene otro CUIT: <span className="whitespace-nowrap">{v.profile_cuit}</span>. Para validarla tienen que ser el mismo.
        </p>
      )}
      {v.same_cuit.map((ngo) => (
        <p key={ngo.id} className="text-[13px] font-medium text-critical">
          Mismo CUIT que <Link to={`/ngo/${encodeURIComponent(ngo.id)}`} className="underline">{ngo.name}</Link>, que ya está validada.
        </p>
      ))}
      {v.reason && <p className="text-[13px] text-ink-soft whitespace-pre-line break-words">Motivo: {v.reason}</p>}
      <div className="flex flex-wrap gap-2">
        {DOCS.map((d) => (
          <Button key={d.key} variant="secondary" disabled={busy !== null}
            onClick={() => void run('open', () => openSignedLink(() => api.admin.validations.document(v.id, d.key)))}>
            <FileText size={16} strokeWidth={1.75} aria-hidden="true" />{d.view}
          </Button>
        ))}
        {pending && !rejecting && (
          <>
            <Button ref={focus.button} variant="primary" disabled={busy !== null || otherCuit} onClick={() => void approve()}>Aprobar</Button>
            <Button variant="text" disabled={busy !== null} onClick={() => { setError(''); setRejecting(true); }}>Rechazar</Button>
          </>
        )}
      </div>
      {pending && rejecting && (
        <div className="flex flex-col gap-2">
          <label htmlFor={`reason-${v.id}`} className="text-[13px] font-semibold text-ink-soft">Motivo del rechazo</label>
          <textarea id={`reason-${v.id}`} rows={3} maxLength={REASON_MAX} value={reason}
            onChange={(e) => { setReason(e.target.value); setError(''); }}
            className="w-full px-3.5 py-2.5 rounded-[10px] bg-surface-soft text-[15px] border-[1.5px] border-hairline focus:bg-surface focus:border-ink outline-none" />
          <p className="text-[13px] text-ink-muted text-right">{reason.length}/{REASON_MAX}</p>
          <div className="flex flex-wrap gap-2">
            <Button ref={focus.button} variant="danger" busy={busy === 'decide'} busyLabel="Rechazando…" onClick={() => void reject()}>Confirmar rechazo</Button>
            <Button variant="text" disabled={busy !== null} onClick={() => { setRejecting(false); setError(''); }}>Cancelar</Button>
          </div>
        </div>
      )}
      {error && <p role="alert" className="text-[13px] font-medium text-critical">{error}</p>}
    </article>
  );
}
