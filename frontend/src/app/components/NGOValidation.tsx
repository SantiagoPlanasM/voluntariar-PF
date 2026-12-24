// "Validar la ONG" (/ngo/validacion) y su acceso en el Panel (§317; DESIGN.md → Validación de ONGs).
// La ONG manda CUIT, tipo de personería, estatuto y constancia (PDF privados, como el CV); el equipo de Sumate la
// revisa en /admin/validaciones. "Validada" es solo la insignia azul: sin validar puede publicar y recibir postulaciones.
// Estados: sin pedido, rechazada o desactualizada (cambió el nombre o el CUIT ya validados) → el formulario, con el porqué
// si no es la primera vez; en revisión o validada → los datos enviados.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { ArrowLeft, BadgeCheck, FileText, Loader2 } from 'lucide-react';
import { api, LegalType, NgoValidation, ValidationDoc } from '../../lib/api';
import { openSignedLink } from '../../lib/cv';
import { userMessage } from '../../lib/format';
import { LEGAL_TYPE_OPTIONS, STATUS_LABEL, checkValidationDoc, legalTypeLabel } from '../../lib/ngoValidation';
import { Button } from '../ui/Button';
import { PROFILE_FIELD } from '../ui/fieldStyles';
import { VerifiedBadge } from '../ui/VerifiedBadge';
import { InlineError } from './LoadError';
import { ShortcutCard } from './ShortcutCard';

const NETWORK_ERROR = 'No pudimos conectarnos. Revisá tu conexión y probá de nuevo.';
const REVIEW_TIME = 'Tarda hasta 5 días hábiles. Te avisamos por notificación y por email.';
const DOCS: { key: ValidationDoc; label: string; name: string }[] = [
  { key: 'statute', label: 'Estatuto (PDF)', name: 'estatuto' },
  { key: 'registration', label: 'Constancia de inscripción (PDF)', name: 'constancia' },
];

/** El estado como chip (DESIGN.md): validada en azul con la insignia; el resto, gris. */
export function ValidationChip({ status }: { status: NgoValidation['status'] }) {
  const approved = status === 'approved';
  return (
    <span className={`h-7 px-2.5 rounded-full text-xs font-semibold inline-flex items-center gap-1 flex-shrink-0 whitespace-nowrap ${approved ? 'bg-brand-soft text-brand-text' : 'bg-surface-soft text-ink-soft'}`}>
      {approved && <VerifiedBadge size={14} />}{STATUS_LABEL[status]}
    </span>
  );
}

export function NGOValidationScreen() {
  const [validation, setValidation] = useState<NgoValidation | null>(null);
  const [profileCuit, setProfileCuit] = useState<string | null>(null);
  const [loadError, setLoadError] = useState('');
  const [sentNow, setSentNow] = useState(false);

  const load = useCallback(() => {
    setLoadError('');
    setValidation(null);
    api.ngos.validation.get()
      .then(({ validation: v, profile_cuit }) => { setProfileCuit(profile_cuit); setValidation(v); })
      .catch((err) => setLoadError(userMessage(err, NETWORK_ERROR)));
  }, []);
  useEffect(load, [load]);

  const canSend = validation?.status === 'none' || validation?.status === 'rejected' || validation?.status === 'outdated';

  return (
    <div className="min-h-screen bg-canvas-soft pb-8">
      <div className="max-w-[560px] mx-auto px-4 pt-2 md:pt-8 flex flex-col gap-4">
        <header className="flex items-center gap-1 -ml-3">
          <Link to="/ngo/dashboard" aria-label="Volver" className="w-11 h-11 flex-shrink-0 flex items-center justify-center rounded-full hover:bg-surface-soft">
            <ArrowLeft size={22} strokeWidth={1.75} aria-hidden="true" />
          </Link>
          <h1 className="text-[22px] font-bold tracking-[-0.3px] flex-1">Validar la ONG</h1>
          {validation && <ValidationChip status={validation.status} />}
        </header>

        <p className="text-[15px] text-ink-soft leading-[1.45]">
          La insignia azul muestra que el equipo de Sumate revisó la documentación de tu ONG.
          {validation && validation.status !== 'approved' && ' Mientras tanto podés publicar voluntariados y recibir postulaciones; las donaciones dependen de Mercado Pago, que es un paso aparte.'}
        </p>

        {loadError ? (
          <InlineError message={loadError} onRetry={load} />
        ) : !validation ? (
          <Loader2 className="w-5 h-5 animate-spin text-ink-muted" aria-label="Cargando" />
        ) : canSend ? (
          <ValidationForm previous={validation} profileCuit={profileCuit} onSent={(v) => { setValidation(v); setSentNow(true); }} />
        ) : (
          <ValidationSummary validation={validation} sentNow={sentNow} />
        )}
      </div>
    </div>
  );
}

/** Los datos de un pedido en revisión o aprobado, con los PDF para ver. */
function ValidationSummary({ validation, sentNow }: { validation: Extract<NgoValidation, { cuit: string }>; sentNow: boolean }) {
  const [error, setError] = useState('');
  const [opening, setOpening] = useState<ValidationDoc | null>(null);
  const view = async (doc: ValidationDoc) => {
    setError('');
    setOpening(doc);
    try { await openSignedLink(() => api.ngos.validation.document(doc)); }
    catch (err) { setError(userMessage(err, NETWORK_ERROR)); }
    finally { setOpening(null); }
  };
  return (
    <section aria-label="Tu pedido" className="rounded-xl bg-surface border border-hairline p-4 flex flex-col gap-3">
      {sentNow && <p role="status" className="text-[15px] font-semibold text-people-text">Recibimos la documentación.</p>}
      {validation.status === 'approved'
        ? <p className="text-[15px]">Tu ONG está validada: aparece con la insignia azul en su perfil y en sus voluntariados.</p>
        : <p className="text-[15px]">Estamos revisando la documentación. {REVIEW_TIME}</p>}
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[15px]">
        <dt className="text-ink-muted">CUIT</dt><dd>{validation.cuit}</dd>
        <dt className="text-ink-muted">Personería</dt><dd>{legalTypeLabel(validation.legal_type)}</dd>
      </dl>
      <div className="flex flex-wrap gap-2">
        {DOCS.map((d) => (
          <Button key={d.key} variant="secondary" onClick={() => void view(d.key)} disabled={opening !== null}>
            <FileText size={16} strokeWidth={1.75} aria-hidden="true" />Ver {d.name}
          </Button>
        ))}
      </div>
      {error && <p role="alert" className="text-[13px] font-medium text-critical">{error}</p>}
    </section>
  );
}

/** Por qué hay que mandarla de nuevo; en el medio va el motivo (`reason`). */
const RESEND: Partial<Record<NgoValidation['status'], { label: string; title: string; todo: string }>> = {
  rejected: { label: 'Motivo del rechazo', title: 'No pudimos validarla por este motivo:', todo: 'Corregilo y volvé a enviar los dos PDF.' },
  outdated: {
    label: 'Por qué ya no tiene la insignia', title: 'La ONG ya no tiene la insignia azul:',
    todo: 'La insignia vale para los datos que revisamos. Para recuperarla, volvé a enviar los dos PDF.',
  },
};

type Field = 'cuit' | 'legal_type' | ValidationDoc;
type FieldErrors = Partial<Record<Field, string | null>>;
const LABEL = 'text-[13px] font-semibold text-ink-soft';

/** El mensaje de un campo, abajo; el campo lo nombra con `aria-describedby`. */
function FieldError({ field, message }: { field: Field; message?: string | null }) {
  return message ? <p id={`val-${field}-error`} role="alert" className="text-[13px] font-medium text-critical">{message}</p> : null;
}

/** Un PDF: el botón que abre el selector (el control del navegador queda escondido, como en "Mi CV") y el nombre del elegido. */
function PdfField({ doc, file, error, onPick }:
  { doc: typeof DOCS[number]; file: File | null; error?: string | null; onPick: (file: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const id = `val-${doc.key}`;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={`${id}-file`} className={LABEL}>{doc.label}</label>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Button id={id} variant="secondary" onClick={() => input.current?.click()}
          className={`!h-11 ${error ? 'border-[1.5px] border-critical' : ''}`}
          aria-describedby={[file && `${id}-name`, error && `${id}-error`].filter(Boolean).join(' ') || undefined}>
          {file ? 'Cambiar' : 'Elegir'} {doc.name}
        </Button>
        {file && <span id={`${id}-name`} className="min-w-0 max-w-full break-words text-[13px]">{file.name}</span>}
      </div>
      <input ref={input} id={`${id}-file`} type="file" accept="application/pdf" className="hidden"
        onChange={(e) => {
          const picked = e.target.files?.[0];
          e.target.value = '';   // que elegir el mismo archivo otra vez vuelva a disparar el cambio
          if (picked) onPick(picked);
        }} />
      <FieldError field={doc.key} message={error} />
    </div>
  );
}

/** El formulario: la primera vez, o para mandarla de nuevo (con el porqué y los datos de antes). El CUIT tiene que ser el del
 *  perfil: si tiene, viene escrito. */
function ValidationForm({ previous, profileCuit, onSent }:
  { previous: NgoValidation; profileCuit: string | null; onSent: (v: NgoValidation) => void }) {
  const before = previous.status === 'none' ? null : previous;
  const resend = RESEND[previous.status];
  const [cuit, setCuit] = useState(profileCuit ?? before?.cuit ?? '');
  const [legalType, setLegalType] = useState<LegalType | ''>(before?.legal_type ?? '');
  const [files, setFiles] = useState<Record<ValidationDoc, File | null>>({ statute: null, registration: null });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [error, setError] = useState('');   // lo que respondió el servidor
  const [sending, setSending] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sending) return;
    const found: Record<Field, string | null> = {   // en el orden de la pantalla
      cuit: cuit.trim() ? null : 'Escribí el CUIT de la ONG',
      legal_type: legalType ? null : 'Elegí el tipo de personería',
      statute: checkValidationDoc('statute', files.statute),
      registration: checkValidationDoc('registration', files.registration),
    };
    setErrors(found);
    setError('');
    const first = Object.entries(found).find(([, message]) => message);
    if (first) { document.getElementById(`val-${first[0]}`)?.focus(); return; }
    setSending(true);
    try {
      const form = new FormData();
      form.append('cuit', cuit.trim());
      form.append('legal_type', legalType);
      form.append('statute', files.statute as File);
      form.append('registration', files.registration as File);
      const { validation } = await api.ngos.validation.submit(form);
      onSent(validation);
    } catch (err) {
      setError(userMessage(err, NETWORK_ERROR));
      setSending(false);
    }
  };

  const changed = (field: Field) => { setErrors((s) => ({ ...s, [field]: null })); setError(''); };
  /** El CUIT y la personería: con un error, el borde y el mensaje de abajo como descripción. */
  const marked = (field: 'cuit' | 'legal_type') => ({
    id: `val-${field}`,
    className: `${PROFILE_FIELD} ${errors[field] ? '!border-critical' : ''}`,
    'aria-invalid': Boolean(errors[field]),
    'aria-describedby': errors[field] ? `val-${field}-error` : undefined,
  });
  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      {resend && (
        <section aria-label={resend.label} className="rounded-xl bg-surface border border-hairline p-4">
          <p className="text-[15px] font-semibold">{resend.title}</p>
          <p className="text-[15px] text-ink-soft mt-1 whitespace-pre-line break-words">{before?.reason}</p>
          <p className="text-[13px] text-ink-muted mt-2">{resend.todo}</p>
        </section>
      )}
      <ol aria-label="Pasos" className="flex flex-col gap-3">
        <li className="rounded-xl bg-surface border border-hairline p-4 flex flex-col gap-3">
          <h2 className="text-[15px] font-bold">Datos de la organización</h2>
          <div className="flex flex-col gap-1">
            <label htmlFor="val-cuit" className={LABEL}>CUIT</label>
            <input {...marked('cuit')} inputMode="numeric" placeholder="30-12345678-9" value={cuit}
              onChange={(e) => { setCuit(e.target.value); changed('cuit'); }} />
            <FieldError field="cuit" message={errors.cuit} />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="val-legal_type" className={LABEL}>Tipo de personería</label>
            <select {...marked('legal_type')} value={legalType}
              onChange={(e) => { setLegalType(e.target.value as LegalType | ''); changed('legal_type'); }}>
              <option value="">Elegí una</option>
              {LEGAL_TYPE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            <FieldError field="legal_type" message={errors.legal_type} />
          </div>
        </li>
        <li className="rounded-xl bg-surface border border-hairline p-4 flex flex-col gap-3">
          <h2 className="text-[15px] font-bold">Documentación</h2>
          <p className="text-[13px] text-ink-muted">PDF de hasta 5 MB cada uno. Solo los ve el equipo de Sumate.</p>
          {DOCS.map((d) => (
            <PdfField key={d.key} doc={d} file={files[d.key]} error={errors[d.key]}
              onPick={(file) => { setFiles((s) => ({ ...s, [d.key]: file })); changed(d.key); }} />
          ))}
        </li>
        <li className="rounded-xl bg-surface border border-hairline p-4 flex flex-col gap-1">
          <h2 className="text-[15px] font-bold">Revisión del equipo de Sumate</h2>
          <p className="text-[13px] text-ink-muted">{REVIEW_TIME}</p>
        </li>
      </ol>
      {error && <p role="alert" className="text-[13px] font-medium text-critical">{error}</p>}
      <Button type="submit" busy={sending} busyLabel="Enviando…" block>
        {resend ? 'Volver a enviar' : 'Enviar para revisión'}
      </Button>
    </form>
  );
}

const CARD_DETAIL: Record<NgoValidation['status'], string> = {
  none: 'Pedí la insignia azul de ONG validada',
  pending: STATUS_LABEL.pending,
  approved: STATUS_LABEL.approved,
  rejected: 'Rechazada: revisá el motivo y volvé a enviarla',
  outdated: 'Cambió un dato: volvé a enviar la documentación',
};

/** El acceso del Panel (NGOShortcuts): lleva a /ngo/validacion y resume el estado; si la carga falla, queda sin él. */
export function NGOValidationCard() {
  const [status, setStatus] = useState<NgoValidation['status'] | null>(null);
  useEffect(() => {
    let alive = true;
    api.ngos.validation.get().then(({ validation }) => { if (alive) setStatus(validation.status); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  return <ShortcutCard to="/ngo/validacion" icon={BadgeCheck} title="Validación" detail={status ? CARD_DETAIL[status] : undefined} />;
}
