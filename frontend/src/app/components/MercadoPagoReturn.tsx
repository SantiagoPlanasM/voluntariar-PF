// src/app/components/MercadoPagoReturn.tsx
//
// /ngo/mercadopago/vuelta (Marketplace, PROJECT_ANALYSIS.md §218): adonde vuelve la ONG desde Mercado Pago con
// `?code=…&state=…`. Los manda al backend con su sesión (POST /ngos/me/mercadopago/callback), que comprueba el state y
// cambia el code por los tokens. El code sirve UNA vez: un ref evita el segundo pedido del efecto en StrictMode.
// Sin code o sin state (por ejemplo, la ONG no autorizó) no se llama al backend.
import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import { CheckCircle, XCircle } from 'lucide-react';
import { api, ApiError } from '../../lib/api';
import { ButtonLink } from '../ui/Button';

export function MercadoPagoReturn() {
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  const code = params.get('code');
  const state = params.get('state');
  const valid = Boolean(code && state);
  const [status, setStatus] = useState<'loading' | 'done' | 'error'>(valid ? 'loading' : 'error');
  const [error, setError] = useState(
    valid ? '' : params.get('error') ? 'No autorizó la vinculación en Mercado Pago.' : 'El link de vuelta no es válido.');
  const sent = useRef(false);

  useEffect(() => {
    if (!code || !state || sent.current) return;
    sent.current = true;
    api.ngos.mercadopago.callback(code, state)
      .then(() => setStatus('done'))
      .catch((err) => {
        setError(err instanceof ApiError ? err.message : 'No pudimos conectarnos con el servidor. Revisá tu conexión.');
        setStatus('error');
      });
  }, [code, state]);

  let content: React.ReactNode;
  if (status === 'loading') {
    content = <p role="status" className="text-[15px] text-ink-soft">Vinculando tu cuenta…</p>;
  } else if (status === 'done') {
    content = (
      <>
        <CheckCircle className="w-10 h-10 mx-auto" strokeWidth={1.75} aria-hidden="true" />
        <h1 className="text-lg font-bold tracking-[-0.2px]">Tu cuenta de Mercado Pago quedó vinculada</h1>
        <p className="text-[15px] text-ink-soft">Tus proyectos ya pueden recibir donaciones, y la plata te llega a esa cuenta.</p>
        <ButtonLink variant="primary" to="/ngo/profile" className="self-center">Ir a mi perfil</ButtonLink>
      </>
    );
  } else {
    content = (
      <>
        <XCircle className="w-10 h-10 text-critical mx-auto" strokeWidth={1.75} aria-hidden="true" />
        <h1 className="text-lg font-bold tracking-[-0.2px]">No se pudo vincular la cuenta</h1>
        <p className="text-[15px] text-ink-soft">{error}</p>
        <ButtonLink to="/ngo/profile#mercadopago" className="self-center">Volver a intentar</ButtonLink>
      </>
    );
  }
  return (
    <div className="min-h-screen bg-canvas-soft">
      <div className="w-full max-w-md mx-auto px-4 py-16">
        <div className="bg-surface rounded-xl border border-hairline p-6 text-center flex flex-col gap-3">{content}</div>
      </div>
    </div>
  );
}
