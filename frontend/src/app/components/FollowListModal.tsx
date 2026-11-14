// Lista "Seguidores"/"Siguiendo" de un voluntario, en una hoja (<Sheet>). La usan el perfil propio (VolunteerProfile)
// y el público (VolunteerPublicProfile): antes cada uno tenía su copia del mismo JSX (PROJECT_ANALYSIS §105).
import { useEffect, useId, useState } from 'react';
import { Link } from 'react-router';
import { Users } from 'lucide-react';
import { VolunteerPublic } from '../../lib/api';
import { userMessage } from '../../lib/format';
import { Sheet } from '../ui/Sheet';
import { Avatar } from '../ui/Avatar';
import { InlineError } from './LoadError';

export type FollowListMode = 'followers' | 'following';

interface Props {
  mode: FollowListMode;
  /** Pide la lista al abrir. Se lee una sola vez por modo (el padre puede pasar una función nueva en cada render). */
  load: (mode: FollowListMode) => Promise<{ volunteers: VolunteerPublic[] }>;
  /** Texto de la lista vacía para cada modo ("Todavía no tenés…" en el propio, "Todavía no tiene…" en el público). */
  emptyText: Record<FollowListMode, string>;
  /** Id del usuario logueado: su fila lleva a /profile y dice "Vos". */
  meId?: string;
  onClose: () => void;
}

const followersText = (n: number) => (n === 1 ? '1 seguidor' : `${n} seguidores`);

export function FollowListModal({ mode, load, emptyText, meId, onClose }: Props) {
  const titleId = useId();
  const [list, setList] = useState<VolunteerPublic[]>([]);
  const [loading, setLoading] = useState(true);
  // Un error de carga se muestra como error con "Reintentar", no como lista vacía (REVISION S1).
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    // Si se cierra antes de que llegue la respuesta, se descarta.
    let cancelled = false;
    setLoading(true);
    setError('');
    load(mode)
      .then(r => { if (!cancelled) setList(r.volunteers); })
      .catch((e) => { if (!cancelled) setError(userMessage(e, 'No pudimos cargar la lista. Revisá tu conexión.')); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [mode, attempt]); // sin `load`: ver su comentario en Props

  return (
    <Sheet title={mode === 'followers' ? 'Seguidores' : 'Siguiendo'} titleId={titleId} onClose={onClose}>
          {loading ? (
            <div role="status" aria-label="Cargando la lista" className="flex flex-col gap-3 py-2">
              {[1, 2, 3].map(i => (
                <div key={i} aria-hidden="true" className="flex items-center gap-3">
                  <div className="w-11 h-11 flex-shrink-0 rounded-full skeleton" /><div className="flex-1 h-9 rounded skeleton" />
                </div>
              ))}
            </div>
          ) : error ? (
            <InlineError message={error} onRetry={() => setAttempt(a => a + 1)} />
          ) : list.length === 0 ? (
            <div className="text-center py-8">
              <Users className="w-8 h-8 text-ink-muted mx-auto mb-2" strokeWidth={1.75} aria-hidden="true" />
              <p className="text-[15px] text-ink-muted">{emptyText[mode]}</p>
            </div>
          ) : (
            <div className="flex flex-col -mx-2">
              {list.map(vol => (
                <Link
                  key={vol.user_id}
                  to={vol.user_id === meId ? '/profile' : `/volunteer/${vol.user_id}`}
                  onClick={onClose}
                  className="flex items-center gap-3 px-2 py-2.5 rounded-xl hover:bg-surface-soft transition-colors"
                >
                  {/* users.avatar, no la copia vieja de voluntarios.foto_perfil (F2, §163) */}
                  <Avatar src={vol.avatar} name={vol.name} />
                  <div className="min-w-0 flex-1">
                    <p className="text-[15px] font-semibold truncate">{vol.name}</p>
                    <p className="text-[13px] text-ink-muted truncate">
                      {vol.ubicacion || vol.location || 'Argentina'} · {followersText(vol.followers || 0)}
                    </p>
                  </div>
                  {vol.user_id === meId && (
                    <span className="text-xs font-bold text-ink-soft bg-surface-soft px-2 py-0.5 rounded-full">Vos</span>
                  )}
                </Link>
              ))}
            </div>
          )}
    </Sheet>
  );
}
