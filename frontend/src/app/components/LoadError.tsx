// src/app/components/LoadError.tsx
//
// Estado de error para pantallas que cargan un recurso por id (proyecto, ONG, empresa). Siempre dice qué pasó y deja una
// salida: abierta desde un link compartido no hay pantalla anterior, y "Volver" pasa a "Ir al inicio" (REVISION F7).
import { Link } from 'react-router';
import { AlertCircle, ArrowLeft, RefreshCw } from 'lucide-react';
import { ApiError } from '../../lib/api';
import { hasPrevious, useGoBack } from '../../lib/useGoBack';

/** Qué mostrar según el error: un 404 es "no existe" y un 403 es "no tenés permiso" (reintentar no lo
 *  arregla); un 5xx o la falta de red se pueden reintentar. */
export function describeLoadError(err: unknown, notFound: string): { message: string; retry: boolean } {
  if (err instanceof ApiError) {
    if (err.status === 404) return { message: notFound, retry: false };
    return { message: err.message, retry: err.status >= 500 };
  }
  return { message: 'No pudimos conectarnos con el servidor. Revisá tu conexión.', retry: true };
}

/** Error de carga DENTRO de una pantalla (un listado, una sección de un panel), con "Reintentar". Antes
 *  esos errores se tragaban y se mostraba el estado vacío ("Sin notificaciones", "Todavía no hay
 *  patrocinios"), como si no hubiera datos (REVISION F9).
 *
 *  `role="alert"` propio, en el contenedor (antes cada pantalla lo envolvía en un `<div role="alert">` y las
 *  demás no se anunciaban). En el contenedor y no en el `<p>`: el aviso aparece y desaparece entero, y así el
 *  "Reintentar" queda dentro de la región (el lector lee "…Revisá tu conexión. Reintentar"). Quien lo use no
 *  tiene que envolverlo en otro `alert` (quedarían dos anidados). */
export function InlineError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="bg-surface rounded-2xl border border-hairline text-center py-10 px-4">
      <AlertCircle className="w-7 h-7 text-ink-muted mx-auto mb-2" strokeWidth={1.75} />
      <p className="text-[15px] text-ink-soft mb-4">{message}</p>
      <button onClick={onRetry}
        className="inline-flex items-center gap-1.5 h-10 px-4 bg-ink text-on-ink rounded-[10px] text-[15px] font-bold transition-opacity hover:opacity-90">
        <RefreshCw className="w-3.5 h-3.5" /> Reintentar
      </button>
    </div>
  );
}

interface Props {
  message: string;
  onRetry?: () => void;
  /** A dónde ir si no hay página anterior (p. ej. el link se abrió en una pestaña nueva). */
  home: string;
}

export function LoadError({ message, onRetry, home }: Props) {
  const goBack = useGoBack(home);

  // role="alert": la pantalla entera pasa de "cargando" a este error sin que cambie el foco; sin el rol, un
  // lector de pantalla no se entera de que la carga falló. Mismo criterio que InlineError (en la tarjeta).
  return (
    <div className="min-h-[60vh] flex items-center justify-center p-4">
      <div role="alert" className="bg-surface rounded-2xl border border-hairline text-center py-12 px-6 max-w-sm w-full">
        <AlertCircle className="w-8 h-8 text-ink-muted mx-auto mb-3" strokeWidth={1.75} />
        <h1 className="text-[15px] font-normal text-ink-soft mb-5">{message}</h1>
        <div className="flex items-center justify-center gap-2">
          {onRetry && (
            <button onClick={onRetry}
              className="inline-flex items-center gap-1.5 h-10 px-4 bg-ink text-on-ink rounded-[10px] text-[15px] font-bold transition-opacity hover:opacity-90">
              <RefreshCw className="w-3.5 h-3.5" /> Reintentar
            </button>
          )}
          {hasPrevious() ? (
            <button onClick={goBack}
              className="inline-flex items-center gap-1.5 h-10 px-4 bg-surface-soft hover:bg-surface-pressed text-ink rounded-[10px] text-[15px] font-bold transition-colors">
              <ArrowLeft className="w-3.5 h-3.5" /> Volver
            </button>
          ) : (
            <Link to={home}
              className="inline-flex items-center gap-1.5 h-10 px-4 bg-surface-soft hover:bg-surface-pressed text-ink rounded-[10px] text-[15px] font-bold transition-colors">
              Ir al inicio
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
