// "Empresas" del voluntario (§355): las invitaciones de empresas (aceptar o rechazar) y las empresas de las que es
// empleado ("Dejar", con confirmación). Está en su perfil y en Configuración, junto a "Equipos". La mayoría no tiene
// ninguna: sin datos (o si falla la carga), no se muestra nada. El aviso de invitación lleva a /profile#empresas: el
// scroll al ancla se hace acá, una vez cargada la lista (como en TeamSection).
import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import { api, CompanyEmployment } from '../../lib/api';
import { userMessage } from '../../lib/format';
import { Avatar } from '../ui/Avatar';
import { useConfirm } from '../ui/UiProvider';

export function CompanySection({ className = '' }: { className?: string }) {
  const [items, setItems] = useState<CompanyEmployment[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const confirm = useConfirm();

  useEffect(() => {
    let alive = true;
    api.employees.mine()
      .then(({ employments }) => { if (alive) setItems(employments ?? []); })   // una respuesta sin lista: vacía
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  const { hash } = useLocation();
  const section = useRef<HTMLElement>(null);
  const scrolled = useRef(false);
  useEffect(() => {
    if (hash !== '#empresas' || items.length === 0 || scrolled.current) return;
    scrolled.current = true;
    section.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }, [hash, items]);

  const accept = async (j: CompanyEmployment) => {
    setBusy(j.company_id); setError('');
    try {
      const { employment } = await api.employees.accept(j.company_id);
      setItems((xs) => xs.map((x) => (x.company_id === j.company_id ? employment : x)));
    } catch (e) { setError(userMessage(e, 'No pudimos aceptar la invitación.')); }
    finally { setBusy(null); }
  };

  /** Rechaza una invitación o deja de ser empleado (esto último, con confirmación). */
  const leave = async (j: CompanyEmployment) => {
    if (j.status === 'active') {
      const ok = await confirm({
        title: `¿Dejar de ser empleado de ${j.company_name}?`,
        body: 'La empresa deja de ver tu participación. Para volver, te tiene que sumar de nuevo.',
        confirmLabel: 'Dejar', cancelLabel: 'Volver', danger: true,
      });
      if (!ok) return;
    }
    setBusy(j.company_id); setError('');
    try {
      await api.employees.leave(j.company_id);
      setItems((xs) => xs.filter((x) => x.company_id !== j.company_id));
    } catch (e) { setError(userMessage(e, 'No pudimos hacerlo. Probá de nuevo.')); }
    finally { setBusy(null); }
  };

  if (items.length === 0) return null;
  const invited = items.some((j) => j.status === 'invited');
  return (
    <section ref={section} id="empresas" aria-label="Empresas" className={`flex flex-col gap-2 scroll-mt-4 ${className}`}>
      <h2 className="px-1 text-xs font-semibold text-ink-soft">Empresas</h2>
      {invited && (
        <p className="px-1 text-[13px] text-ink-soft">Si aceptás, la empresa ve en qué voluntariados participás y tus horas.</p>
      )}
      {error && <p role="alert" className="px-1 text-[13px] text-critical">{error}</p>}
      <ul className="rounded-xl bg-surface border border-hairline overflow-hidden">
        {items.map((j) => (
          // Invitación: los botones bajan a su renglón y el texto no se corta (a 375 px se perdía el cargo, visto 01/12).
          <li key={j.company_id} className="px-4 py-3 border-t first:border-t-0 border-hairline flex flex-wrap items-center gap-x-3 gap-y-2">
            <Avatar src={j.company_logo ?? undefined} name={j.company_name} kind="org" size={36} />
            <div className="flex-1 min-w-0">
              <p className="text-[15px] font-semibold truncate">{j.company_name}</p>
              <p className={`text-xs text-ink-soft ${j.status === 'invited' ? '' : 'truncate'}`}>
                {j.status === 'invited'
                  ? `Te sumó como empleado${j.position ? `: ${j.position}` : ''}`
                  : (j.position ?? 'Empleado')}
              </p>
            </div>
            {j.status === 'invited' ? (
              <div className="w-full pl-12 flex gap-1.5">
                <button type="button" disabled={busy === j.company_id} onClick={() => void accept(j)} aria-label={`Aceptar invitación de ${j.company_name}`}
                  className="h-9 px-3 rounded-[10px] bg-ink text-on-ink text-[13px] font-bold disabled:opacity-50">Aceptar</button>
                <button type="button" disabled={busy === j.company_id} onClick={() => void leave(j)} aria-label={`Rechazar invitación de ${j.company_name}`}
                  className="h-9 px-3 rounded-[10px] bg-surface-soft text-ink text-[13px] font-bold disabled:opacity-50">Rechazar</button>
              </div>
            ) : (
              <button type="button" disabled={busy === j.company_id} onClick={() => void leave(j)} aria-label={`Dejar de ser empleado de ${j.company_name}`}
                className="h-9 px-3 flex-shrink-0 rounded-[10px] text-critical text-[13px] font-bold hover:bg-surface-soft disabled:opacity-50">Dejar</button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
