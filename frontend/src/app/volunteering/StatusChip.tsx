// "Finalizado" o "Cancelado" sobre la foto (DESIGN.md → Tarjeta de voluntariado). Oscura en los dos temas, para que no se
// confunda con las pastillas de categoría y de tipo. Uno activo no lleva nada.
import { PROJECT_STATUS_LABEL } from './status';

export function StatusChip({ status, className = '' }: { status: string; className?: string }) {
  const label = PROJECT_STATUS_LABEL[status];
  if (!label) return null;
  return (
    <span className={`h-7 px-2.5 rounded-full bg-[var(--photo-chip-dark)] text-white text-xs font-semibold inline-flex items-center flex-shrink-0 ${className}`}>
      {label}
    </span>
  );
}
