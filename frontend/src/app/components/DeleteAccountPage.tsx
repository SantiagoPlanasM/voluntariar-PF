// src/app/components/DeleteAccountPage.tsx
//
// /cuenta/borrar?token=…: adonde lleva el email de confirmación (§178; backend en §177). No hace falta sesión: el link
// puede abrirse en otro dispositivo, y el código del link es lo que autoriza. Explica qué se borra y recién con
// "Sí, borrar mi cuenta" lo hace; después cierra la sesión (si había una en este navegador).
import { useState } from 'react';
import { useLocation } from 'react-router';
import { AlertTriangle, CheckCircle, XCircle } from 'lucide-react';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/AuthContext';
import { userMessage } from '../../lib/format';
import { Button, ButtonLink } from '../ui/Button';

const NETWORK_ERROR = 'No pudimos conectarnos. Revisá tu conexión y probá de nuevo.';

export function DeleteAccountPage() {
  const { logout } = useAuth();
  const token = new URLSearchParams(useLocation().search).get('token') ?? '';
  const [deleting, setDeleting] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');

  const confirm = async () => {
    setError('');
    setDeleting(true);
    try {
      await api.auth.deleteAccount(token);
      logout();
      setDone(true);
    } catch (err) {
      setError(userMessage(err, NETWORK_ERROR));
      setDeleting(false);
    }
  };

  const card = (icon: React.ReactNode, title: string, body: React.ReactNode) => (
    <div className="bg-surface rounded-xl border border-hairline p-6 flex flex-col gap-3">
      <div className="flex justify-center" aria-hidden="true">{icon}</div>
      <h1 className="text-lg font-bold tracking-[-0.2px] text-center">{title}</h1>
      <div className="text-[15px] text-ink-soft flex flex-col gap-2">{body}</div>
    </div>
  );
  const home = <ButtonLink to="/">Ir al inicio</ButtonLink>;

  let content: React.ReactNode;
  if (done) {
    content = card(<CheckCircle className="w-10 h-10" strokeWidth={1.75} />, 'Tu cuenta se borró',
      <><p className="text-center">Gracias por haber sido parte de Sumate.</p><div className="text-center">{home}</div></>);
  } else if (!token) {
    content = card(<XCircle className="w-10 h-10 text-ink-muted" strokeWidth={1.75} />, 'Este link no es válido',
      <><p className="text-center">Pedí uno nuevo desde tu perfil, con "Borrar mi cuenta".</p><div className="text-center">{home}</div></>);
  } else {
    content = card(<AlertTriangle className="w-10 h-10 text-critical" strokeWidth={1.75} />, 'Borrar tu cuenta', <>
      <p>Al confirmar se borran tu cuenta y todo lo que cuelga de ella: tu perfil, inscripciones, mensajes, notificaciones,
         Momentos, seguimientos y, si sos voluntario, tu CV.</p>
      <p><strong>Si sos una ONG</strong>, se borran también tus proyectos y, con ellos, las inscripciones de los voluntarios.</p>
      <p>De las donaciones que hiciste queda el registro del pago, sin tu cuenta, para que los números de cada proyecto cierren.{' '}
         <strong>No se puede deshacer.</strong></p>
      {error && <p role="alert" className="text-critical">{error}</p>}
      <div className="flex flex-wrap justify-center gap-2 pt-1">
        <Button onClick={confirm} busy={deleting} busyLabel="Borrando…" className="!bg-critical">Sí, borrar mi cuenta</Button>
        {home}
      </div>
    </>);
  }
  return (
    <div className="min-h-screen bg-canvas-soft">
      <div className="w-full max-w-md mx-auto px-4 py-16">{content}</div>
    </div>
  );
}
