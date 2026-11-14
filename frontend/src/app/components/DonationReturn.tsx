// src/app/components/DonationReturn.tsx
//
// /donaciones/vuelta: adonde vuelve el comprador desde Mercado Pago (PLAN_FALTANTE.md, Etapa 9, §172). Le pregunta al
// backend por la donación (external_reference) con el pago (payment_id): el backend concilia con Mercado Pago (§171).
// Lo que se muestra lo decide el BACKEND; el `status` de la URL solo cambia el texto mientras sigue "pending" (para
// decir "no se completó" en vez de "confirmando" cuando Mercado Pago avisó un rechazo o que no hubo pago).
// Mientras está pendiente, vuelve a preguntar hasta 5 veces cada 3 segundos (el aviso puede tardar) y después ofrece
// "Actualizar".
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import { CheckCircle, Clock, XCircle } from 'lucide-react';
import { api, ApiError, Donation } from '../../lib/api';
import { useAuth } from '../../lib/AuthContext';
import { readReturnParams } from '../../lib/donations';
import { formatMoney } from '../../lib/format';
import { InlineError } from './LoadError';
import { Button, ButtonLink } from '../ui/Button';

const POLL_MS = 3000;
const MAX_TRIES = 5;
const NOT_PAID = new Set(['rejected', 'cancelled', 'failure', 'null']);

export function DonationReturn() {
  const { user, initializing, openAuthModal } = useAuth();
  const { search } = useLocation();
  const { donationId, paymentId, mpStatus } = readReturnParams(search);
  const [donation, setDonation] = useState<Donation | null>(null);
  const [notFound, setNotFound] = useState(!donationId);
  const [error, setError] = useState('');
  const tries = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    if (!donationId) return;
    tries.current += 1;
    setError('');
    try {
      const { donation: d } = await api.donaciones.get(donationId, paymentId ?? undefined);
      setDonation(d);
      if (d.status === 'pending' && tries.current < MAX_TRIES && !NOT_PAID.has(mpStatus ?? 'null')) {
        timer.current = setTimeout(load, POLL_MS);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) setNotFound(true);
      else setError(err instanceof ApiError ? err.message : 'No pudimos conectarnos con el servidor. Revisá tu conexión.');
    }
  }, [donationId, paymentId, mpStatus]);

  useEffect(() => {
    if (initializing || !user || !donationId) return;
    tries.current = 0;
    load();
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [initializing, user, donationId, load]);

  const refresh = () => { tries.current = MAX_TRIES - 1; load(); };   // un pedido más, sin volver a encadenar

  const box = (icon: React.ReactNode, title: string, body: React.ReactNode, actions?: React.ReactNode) => (
    <div className="bg-surface rounded-xl border border-hairline p-6 text-center flex flex-col gap-3">
      <div className="flex justify-center" aria-hidden="true">{icon}</div>
      <h1 className="text-lg font-bold tracking-[-0.2px]">{title}</h1>
      <div className="text-[15px] text-ink-soft">{body}</div>
      {actions && <div className="flex flex-wrap justify-center gap-2 pt-1">{actions}</div>}
    </div>
  );
  const toProject = donation?.project_id && (
    <ButtonLink variant="primary" to={`/project/${donation.project_id}`}>Volver al proyecto</ButtonLink>
  );

  let content: React.ReactNode = <div role="status" aria-label="Cargando" className="h-48 rounded-xl skeleton" />;
  if (initializing) {
    // se espera a saber si hay sesión
  } else if (!user) {
    content = box(<Clock className="w-10 h-10 text-ink-muted" strokeWidth={1.75} />, 'Iniciá sesión para ver tu donación',
      'Tu pago quedó registrado en Mercado Pago. Iniciá sesión con la misma cuenta para ver si se confirmó.',
      <Button onClick={() => openAuthModal('Iniciá sesión para ver tu donación')}>Iniciar sesión</Button>);
  } else if (notFound) {
    content = box(<XCircle className="w-10 h-10 text-ink-muted" strokeWidth={1.75} />, 'No encontramos esta donación',
      'Revisá que hayas iniciado sesión con la cuenta con la que donaste.',
      <ButtonLink to="/">Ir al inicio</ButtonLink>);
  } else if (error) {
    content = <InlineError message={error} onRetry={refresh} />;
  } else if (donation?.status === 'completed') {
    content = box(<CheckCircle className="w-10 h-10 text-brand-text" strokeWidth={1.75} />, '¡Gracias por tu donación!',
      <>Donaste <strong>{formatMoney(donation.amount)}</strong>{donation.project_title ? <> a <strong>{donation.project_title}</strong></> : null}. Gracias por apoyar este proyecto.</>,
      toProject);
  } else if (donation && (donation.status === 'failed' || donation.status === 'refunded' || NOT_PAID.has(mpStatus ?? 'null'))) {
    content = box(<XCircle className="w-10 h-10 text-critical" strokeWidth={1.75} />, 'El pago no se completó',
      'No se cobró nada. Podés intentarlo de nuevo desde el proyecto.', toProject);
  } else if (donation) {
    content = box(<Clock className="w-10 h-10 text-ink-muted" strokeWidth={1.75} />, 'Estamos confirmando tu pago',
      'Mercado Pago todavía no nos avisó. Suele tardar unos segundos.',
      <>
        <Button variant="secondary" onClick={refresh}>Actualizar</Button>
        {toProject}
      </>);
  }

  return (
    <div className="min-h-screen bg-canvas-soft">
      <div className="w-full max-w-md mx-auto px-4 py-16">{content}</div>
    </div>
  );
}
