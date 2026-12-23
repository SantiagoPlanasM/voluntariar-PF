// Una foto de afuera (de un voluntariado o de una publicación). Sin foto, o si no carga (la borraron de su sitio, no hay
// conexión), queda el mismo lugar con el fondo `surface-soft` y el logo, no el ícono de imagen rota del navegador.
// Las caras y los logos de las organizaciones van con `Avatar`, que pone las iniciales.
import { useState, type ImgHTMLAttributes } from 'react';
import { LogoMark } from './Logo';

interface Props extends Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'> {
  src?: string | null;
  /** Lado, en píxeles, del logo que queda en lugar de la foto. */
  logo?: number;
}

export function Photo({ src, alt = '', className = '', logo = 28, ...rest }: Props) {
  // Se guarda cuál falló: la misma no se vuelve a pedir, y si cambia (el carrusel) se prueba la nueva.
  const [failed, setFailed] = useState<string | null>(null);
  if (src && src !== failed) {
    return <img {...rest} src={src} alt={alt} onError={() => setFailed(src)} className={`object-cover bg-surface-soft ${className}`} />;
  }
  const name = src ? alt : '';
  return (
    <span role={name ? 'img' : undefined} aria-label={name || undefined}
      className={`flex items-center justify-center bg-surface-soft ${className}`}>
      <span className="opacity-30"><LogoMark size={logo} /></span>
    </span>
  );
}
