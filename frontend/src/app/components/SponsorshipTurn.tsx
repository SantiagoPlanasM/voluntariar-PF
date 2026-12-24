// src/app/components/SponsorshipTurn.tsx — a quién le toca aceptar en un acuerdo de patrocinio abierto.
//
// El único lugar de este texto: así las listas de la empresa, la de la ONG y el acuerdo dicen siempre lo mismo.
import type { SponsorshipPoint } from '../../lib/api';
import { acceptBlocked } from '../../lib/sponsorship';

/** `side`: la parte que mira. `accepted`: si esa parte ya aceptó la versión vigente (abierto, entonces falta la otra).
 *  Con el voluntariado cancelado o finalizado (`projectStatus`) no le toca a nadie: dice por qué. */
export function SponsorshipTurn({ side, accepted, projectStatus }: {
  side: SponsorshipPoint['side']; accepted: boolean; projectStatus?: string;
}) {
  const blocked = acceptBlocked(projectStatus);
  if (blocked) return <p className="text-[13px] text-ink-soft">{blocked}</p>;
  if (!accepted) return <p className="text-[13px] font-semibold text-ink">Te toca aceptar</p>;
  return <p className="text-[13px] text-ink-soft">{side === 'ngo' ? 'Falta que acepte la empresa' : 'Falta que acepte la ONG'}</p>;
}
