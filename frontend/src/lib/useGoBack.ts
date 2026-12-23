// src/lib/useGoBack.ts
//
// Los botones "Volver". Si se entró por un link (compartido, de un mail o de una notificación) no hay pantalla anterior, y
// volver no hacía nada: en ese caso llevan a `home`.
import { useNavigate } from 'react-router';

/** React Router guarda en `history.state` cuántas pantallas hay antes de esta. */
export const hasPrevious = () => ((window.history.state as { idx?: number } | null)?.idx ?? 0) > 0;

export function useGoBack(home = '/') {
  const navigate = useNavigate();
  return () => { if (hasPrevious()) navigate(-1); else navigate(home); };
}
