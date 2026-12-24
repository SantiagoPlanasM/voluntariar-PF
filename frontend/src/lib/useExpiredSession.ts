// src/lib/useExpiredSession.ts — una pantalla que solo existe con la sesión iniciada (el Panel, el perfil propio) y la sesión que ya no
// vale: venció, o se cerró en otra pestaña.
import { useNavigate } from 'react-router';
import { ApiError } from './api';
import { useAuth } from './AuthContext';

/** Si el error es ese (401), cierra la sesión, va a la portada con el ingreso abierto y devuelve `true`. Sin cerrarla, la portada ve
 *  una sesión y vuelve a la pantalla de donde vino, una y otra vez. */
export function useExpiredSession(): (error: unknown) => boolean {
  const { logout, openAuthModal } = useAuth();
  const navigate = useNavigate();
  return (error) => {
    if (!(error instanceof ApiError && error.status === 401)) return false;
    logout();
    navigate('/');
    openAuthModal('Tu sesión se cerró. Volvé a ingresar.', 'login');
    return true;
  };
}
