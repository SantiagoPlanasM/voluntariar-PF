// src/pwa/OfflineCopy.tsx — a quién se le guarda la app en el dispositivo.
//
// El service worker la baja entera, con todas sus pantallas, para que abra sin conexión y siga andando mientras una versión
// nueva espera. Eso le sirve a quien tiene cuenta o la instaló; a una visita le haría bajar los paneles que no va a usar.
import { useEffect } from 'react';
import { useAuth } from '../lib/AuthContext';
import { isInstalled } from './install';
import { registerSw } from './registerSw';

export function OfflineCopy({ navigate }: { navigate: (path: string) => void }) {
  const { user } = useAuth();
  const wanted = user !== null || isInstalled();
  useEffect(() => { if (wanted) void registerSw(navigate); }, [wanted]);
  return null;
}
