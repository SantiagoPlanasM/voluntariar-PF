// src/app/components/MomentsGrid.tsx
//
// Grilla de miniaturas de Momentos para la galería de un proyecto o el perfil de una persona (filtros
// `project_id` / `user_id`). Al tocar una miniatura se abre la publicación completa (PostCard) en un modal,
// con me gusta y borrar según `can_delete`. Paginación y recarga con las mismas reglas que MomentsFeed:
// offset = lo que devolvió el servidor, deduplicar por id, recargar si cambia el id del usuario.
import { useCallback, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { api, type Post } from '../../lib/api';
import { useAuth } from '../../lib/AuthContext';
import { PostCard } from './PostCard';
import { Modal } from './Modal';
import { Button } from '../ui/Button';
import { Photo } from '../ui/Photo';

interface Props {
  filters: { project_id?: string; user_id?: string };
  pageSize?: number;
}

export function MomentsGrid({ filters, pageSize = 9 }: Props) {
  const { user } = useAuth();
  const projectId = filters.project_id;
  const userId = filters.user_id;
  const viewerId = user?.id ?? null;

  const [posts, setPosts] = useState<Post[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [hasMore, setHasMore] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  const [open, setOpen] = useState<Post | null>(null);
  const offset = useRef(0);
  const generation = useRef(0);
  const moreInFlight = useRef(false);

  const params = useCallback(() => {
    const p: { project_id?: string; user_id?: string } = {};
    if (projectId) p.project_id = projectId;
    if (userId) p.user_id = userId;
    return p;
  }, [projectId, userId]);

  const loadFirst = useCallback(async () => {
    const mine = ++generation.current;
    moreInFlight.current = false;
    setStatus('loading');
    setMoreFailed(false);
    setOpen(null);
    try {
      const res = await api.posts.list({ ...params(), limit: pageSize, offset: 0 });
      if (mine !== generation.current) return;
      setPosts(res.posts);
      offset.current = res.posts.length;
      setHasMore(res.has_more);
      setStatus('ready');
    } catch {
      if (mine === generation.current) setStatus('error');
    }
  }, [params, pageSize]);

  useEffect(() => {
    loadFirst();
    return () => { generation.current++; };
  }, [loadFirst, viewerId]);

  async function loadMore() {
    if (moreInFlight.current) return;
    moreInFlight.current = true;
    const mine = generation.current;
    setMoreFailed(false);
    try {
      const res = await api.posts.list({ ...params(), limit: pageSize, offset: offset.current });
      if (mine !== generation.current) return;
      offset.current += res.posts.length;
      setPosts((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        return [...prev, ...res.posts.filter((p) => !seen.has(p.id))];
      });
      setHasMore(res.has_more);
    } catch {
      if (mine === generation.current) setMoreFailed(true);
    } finally {
      if (mine === generation.current) moreInFlight.current = false;
    }
  }

  function handleDeleted(id: string) {
    setOpen(null);
    if (!posts.some((p) => p.id === id)) return;
    setPosts((prev) => prev.filter((p) => p.id !== id));
    offset.current = Math.max(0, offset.current - 1);
  }

  if (status === 'loading') {
    return (
      <div role="status" aria-label="Cargando momentos" className="grid grid-cols-3 gap-1.5">
        {[1, 2, 3].map((i) => <div key={i} aria-hidden="true" className="aspect-square rounded-lg skeleton" />)}
      </div>
    );
  }
  if (status === 'error') {
    return (
      <div className="text-[15px] flex flex-col items-start gap-1">
        <p role="alert" className="text-critical">No pudimos cargar los momentos.</p>
        <Button variant="secondary" onClick={loadFirst}>Reintentar</Button>
      </div>
    );
  }
  if (posts.length === 0) return <p className="text-[15px] text-ink-muted">Todavía no hay momentos.</p>;

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-1.5">
        {posts.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => setOpen(p)}
            aria-label={`Ver momento de ${p.author.name}`}
            className="relative aspect-square rounded-lg overflow-hidden bg-surface-soft hover:opacity-90 transition-opacity"
          >
            {p.photos[0] && <Photo src={p.photos[0].thumb_url} loading="lazy" className="w-full h-full" logo={40} />}
            {p.photos.length > 1 && (
              <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded-full bg-[var(--photo-chip-dark)] text-white text-xs font-semibold">
                {`${p.photos.length} fotos`}
              </span>
            )}
          </button>
        ))}
      </div>

      {moreFailed && <p role="alert" className="text-[15px] text-critical">No pudimos cargar más momentos.</p>}
      {hasMore && (
        <Button variant="secondary" block onClick={loadMore}>Ver más</Button>
      )}

      {open && (
        <Modal onClose={() => setOpen(null)} label="Momento" closeOnOverlay={false}
          overlayClassName="fixed inset-0 z-[60] flex items-center justify-center bg-[var(--scrim)] p-4"
          className="w-full max-w-lg max-h-[92dvh] flex flex-col gap-2"
        >
            {/* Arriba de la tarjeta y no encima: tapaba los tres puntos. */}
            <button
              type="button"
              onClick={() => setOpen(null)}
              aria-label="Cerrar"
              className="self-end w-11 h-11 flex-shrink-0 rounded-full bg-[var(--photo-chip-dark)] text-white flex items-center justify-center"
            >
              <X size={20} strokeWidth={1.75} aria-hidden="true" />
            </button>
            <div className="min-h-0 overflow-y-auto rounded-2xl">
              <PostCard post={open} onDeleted={handleDeleted} />
            </div>
        </Modal>
      )}
    </div>
  );
}
