// Logo de Sumate (DESIGN.md → Logo): una "S" de trazo grueso, blanca, sobre un cuadrado `brand`
// con el radio de las organizaciones (28 %). Reemplaza al corazón, que queda solo para "me gusta".
// El mismo trazo está en public/favicon.svg y en scripts/make-icons.mjs (los íconos de la app instalada).
// `print-color-adjust`: el navegador no imprime los fondos, y la "S" blanca quedaría sobre el papel.

export function LogoMark({ size = 28 }: { size?: number }) {
  return (
    <span
      aria-hidden="true"
      className="inline-flex items-center justify-center bg-brand flex-shrink-0 [print-color-adjust:exact]"
      style={{ width: size, height: size, borderRadius: '28%' }}
    >
      <svg viewBox="0 0 24 24" width={size * 0.74} height={size * 0.74} fill="none" stroke="#fff" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round">
        <path d="M17 8.2C17 5.8 14.8 4.5 12 4.5S7 5.9 7 8.2C7 10.6 9 11.4 12 12S17 13.4 17 15.8C17 18.1 14.8 19.5 12 19.5S7 18.2 7 15.8" />
      </svg>
    </span>
  );
}

export function Logo({ size = 28, withWord = true }: { size?: number; withWord?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2">
      <LogoMark size={size} />
      {withWord && <span className="text-[18px] font-extrabold tracking-[-0.4px] text-ink">Sumate</span>}
    </span>
  );
}
