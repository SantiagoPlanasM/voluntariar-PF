// "Empleados" de la empresa (/company/empleados, §355; docs/PLAN_EQUIPOS.md paso 3). La empresa suma por email a
// cuentas de voluntario, con un cargo opcional. Hasta que la persona acepta no ve nada de su participación; después,
// sus horas certificadas y en qué voluntariados participó. Mismo molde que "Acceso del equipo" (NGOTeam).
import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router';
import { ArrowLeft, ChevronDown, Loader2, Trash2 } from 'lucide-react';
import { api, CompanyEmployee } from '../../lib/api';
import { recoverFocus } from '../../lib/focus';
import { formatNumber, userMessage } from '../../lib/format';
import { useLatestRequest } from '../../lib/useLatestRequest';
import { InlineError } from './LoadError';
import { Avatar } from '../ui/Avatar';
import { PROFILE_FIELD } from '../ui/fieldStyles';
import { useConfirm, useToast } from '../ui/UiProvider';
import { cancelInviteDialog, notRemovedText, personLabel, removeButtonLabel, removedText } from '../team/invites';

/** "12 h en 2 voluntariados" para un empleado activo; null para un invitado (la fila dice "Invitación enviada"). */
export function participationSummary(e: CompanyEmployee): string | null {
  if (e.status !== 'active') return null;
  const n = e.participations?.length ?? 0;
  if (n === 0) return 'Todavía no participó en voluntariados';
  return `${formatNumber(e.total_hours ?? 0)} h en ${n} ${n === 1 ? 'voluntariado' : 'voluntariados'}`;
}

/** En cuáles participa, con las horas que certificó cada ONG: es lo que se les promete a la empresa y a la persona. */
function Participations({ employee }: { employee: CompanyEmployee }) {
  const list = employee.participations ?? [];
  if (list.length === 0) return null;
  const label = list.length === 1 ? 'Ver el voluntariado' : `Ver los ${list.length} voluntariados`;
  return (
    <details className="group">
      <summary aria-label={`${label} de ${employee.name}`}
        className="h-11 w-fit flex items-center gap-1 text-[13px] font-semibold cursor-pointer list-none [&::-webkit-details-marker]:hidden">
        {label}<ChevronDown size={16} strokeWidth={1.75} aria-hidden="true" className="flex-shrink-0 transition-transform group-open:rotate-180" />
      </summary>
      <ul className="pb-1 flex flex-col gap-1.5">
        {list.map((p) => (
          <li key={p.project_id} className="flex flex-col">
            <Link to={`/project/${p.project_id}`} className="min-h-6 flex items-center text-[13px] font-semibold wrap-anywhere">{p.title}</Link>
            <span className="text-xs text-ink-muted break-words">{p.ngo_name} · {p.hours > 0 ? `${formatNumber(p.hours)} h` : 'todavía sin horas'}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** El cargo, en la fila: se guarda con Enter o al salir del campo, si cambió; Escape vuelve al guardado. */
function PositionField({ employee, onSave }: { employee: CompanyEmployee; onSave: (value: string) => Promise<void> }) {
  const saved = employee.position ?? '';
  const [value, setValue] = useState(saved);
  const [error, setError] = useState('');
  const sending = useRef<string | null>(null);   // el que está en camino: Enter y después salir del campo es un solo pedido
  const errorId = useId();

  const save = async () => {
    const next = value.trim();
    setValue(next);
    setError('');
    if (next === (sending.current ?? saved)) return;
    sending.current = next;
    try { await onSave(next); }
    catch (err) { setError(userMessage(err, 'No pudimos cambiar el cargo.')); }
    finally { sending.current = null; }
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') void save();
    if (e.key === 'Escape') { setValue(saved); setError(''); }
  };

  return (
    <div className="flex flex-col gap-1">
      <input aria-label={`Cargo de ${personLabel(employee)}`} value={value} maxLength={100} placeholder="Sin cargo"
        aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined}
        onChange={(e) => setValue(e.target.value)} onKeyDown={onKeyDown} onBlur={() => void save()}
        className="h-9 w-full sm:w-60 px-2 rounded-lg bg-surface-soft border border-hairline text-[13px]" />
      {error && <p id={errorId} role="alert" className="text-[13px] text-critical">{error}</p>}
    </div>
  );
}

export function CompanyEmployees() {
  const [employees, setEmployees] = useState<CompanyEmployee[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [email, setEmail] = useState('');
  const [position, setPosition] = useState('');
  const [inviting, setInviting] = useState(false);
  const [error, setError] = useState('');   // el de invitar; el de sacar sale como aviso
  const [removed, setRemoved] = useState(0);
  const list = useRef<HTMLElement>(null);
  const confirm = useConfirm();
  const toast = useToast();
  const latest = useLatestRequest();
  const emailId = useId();
  const positionId = useId();

  const load = async () => {
    const req = latest.start();
    setLoading(true); setLoadError('');
    try {
      const { employees } = await api.employees.list();
      if (latest.isLatest(req)) setEmployees(employees);
    } catch (e) {
      if (latest.isLatest(req)) setLoadError(userMessage(e, 'No pudimos cargar tus empleados. Revisá tu conexión.'));
    } finally { if (latest.isLatest(req)) setLoading(false); }
  };
  useEffect(() => { void load(); }, []);
  useEffect(() => { if (removed > 0) recoverFocus(list.current); }, [removed]);

  const invite = async (ev: React.FormEvent) => {
    ev.preventDefault();
    setInviting(true); setError('');
    try {
      const { employee } = await api.employees.invite(email.trim(), position.trim() || undefined);
      setEmployees((xs) => [...xs, employee]);
      setEmail(''); setPosition('');
      toast(`Invitaste a ${personLabel(employee)}`);
    } catch (e) { setError(userMessage(e, 'No pudimos mandar la invitación.')); }
    finally { setInviting(false); }
  };

  const savePosition = async (e: CompanyEmployee, value: string) => {
    const { employee } = await api.employees.setPosition(e.id, value);
    setEmployees((xs) => xs.map((x) => (x.id === e.id ? { ...x, position: employee.position } : x)));
    toast(`Guardaste el cargo de ${personLabel(e)}`);
  };

  const remove = async (e: CompanyEmployee) => {
    const ok = await confirm(e.status === 'invited' ? cancelInviteDialog(e.email) : {
      title: `¿Sacar a ${e.name} de tus empleados?`,
      body: 'Dejás de ver su participación. Podés volver a sumarla.',
      confirmLabel: 'Sacar', cancelLabel: 'Volver', danger: true,
    });
    if (!ok) return;
    try {
      await api.employees.remove(e.id);
      setEmployees((xs) => xs.filter((x) => x.id !== e.id));
      setRemoved((n) => n + 1);
      toast(removedText(e, `Sacaste a ${e.name} de tus empleados`));
    } catch (err) { toast(userMessage(err, notRemovedText(e, `No pudimos sacar a ${e.name} de tus empleados`)), { kind: 'error' }); }
  };

  return (
    <div className="min-h-screen bg-canvas-soft pb-8">
      <div className="w-full max-w-[640px] mx-auto px-4 pt-2 md:pt-8 flex flex-col gap-5">
        <header className="flex items-center gap-1 -ml-3">
          <Link to="/company/dashboard" aria-label="Volver" className="w-11 h-11 flex-shrink-0 flex items-center justify-center rounded-full hover:bg-surface-soft">
            <ArrowLeft size={22} strokeWidth={1.75} aria-hidden="true" />
          </Link>
          <div>
            <h1 className="text-[22px] font-bold tracking-[-0.3px]">Empleados</h1>
            <p className="text-[13px] text-ink-soft">Quienes trabajan en tu empresa y hacen voluntariado, cada uno con su cuenta.</p>
          </div>
        </header>

        <form onSubmit={invite} className="rounded-xl bg-surface border border-hairline p-4 flex flex-col gap-3">
          <h2 className="text-[15px] font-bold">Sumar a alguien</h2>
          <div className="flex flex-col gap-1">
            <label htmlFor={emailId} className="text-xs font-semibold text-ink-soft">Email de la persona</label>
            <input id={emailId} type="email" required autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)}
              placeholder="nombre@ejemplo.com" className={PROFILE_FIELD} />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor={positionId} className="text-xs font-semibold text-ink-soft">Cargo (opcional)</label>
            <input id={positionId} maxLength={100} autoComplete="off" value={position} onChange={(e) => setPosition(e.target.value)}
              placeholder="Ej.: Analista de datos" className={PROFILE_FIELD} />
          </div>
          <p className="text-[12px] text-ink-muted">Tiene que tener una cuenta de voluntario. La persona acepta o rechaza desde su perfil. Si acepta, ves en qué voluntariados participa y sus horas.</p>
          {error && <p role="alert" className="text-[13px] text-critical">{error}</p>}
          <button type="submit" disabled={inviting || !email.trim()}
            className="h-11 rounded-[10px] bg-ink text-on-ink text-[15px] font-bold disabled:opacity-50">
            {inviting ? 'Invitando…' : 'Invitar'}
          </button>
        </form>

        <section ref={list} tabIndex={-1} aria-label="Tus empleados" className="flex flex-col gap-2">
          <h2 className="px-1 text-xs font-semibold text-ink-soft">Tus empleados</h2>
          {loading ? (
            <div role="status" aria-label="Cargando empleados" className="py-8 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-ink-muted" /></div>
          ) : loadError ? (
            <InlineError message={loadError} onRetry={load} />
          ) : employees.length === 0 ? (
            <p className="rounded-xl bg-surface border border-hairline p-4 text-[13px] text-ink-soft">
              Todavía no sumaste a nadie. Sumá a quienes trabajan en tu empresa para ver su voluntariado.
            </p>
          ) : (
            <ul className="rounded-xl bg-surface border border-hairline overflow-hidden">
              {employees.map((e) => {
                const summary = participationSummary(e);
                return (
                  // El cargo va en su propio renglón: en la misma fila, a 375 px dejaba 65 px para el nombre (visto 01/12).
                  <li key={e.id} className="px-4 py-3 border-t first:border-t-0 border-hairline flex flex-col gap-2">
                    <div className="flex items-center gap-3">
                      <Avatar src={e.avatar} name={personLabel(e)} size={36} />
                      <div className="flex-1 min-w-0">
                        <p className="text-[15px] font-semibold truncate">{personLabel(e)}</p>
                        {e.name && <p className="text-xs text-ink-muted truncate">{e.email}</p>}
                        <p className="text-xs font-semibold text-ink-soft">{summary ?? 'Invitación enviada'}</p>
                      </div>
                      <button type="button" onClick={() => void remove(e)} aria-label={removeButtonLabel(e, `Sacar a ${e.name}`)}
                        className="w-11 h-11 flex-shrink-0 rounded-full flex items-center justify-center text-critical hover:bg-surface-soft">
                        <Trash2 size={16} strokeWidth={1.75} aria-hidden="true" />
                      </button>
                    </div>
                    <div className="pl-12">
                      <PositionField employee={e} onSave={(v) => savePosition(e, v)} />
                      <Participations employee={e} />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
