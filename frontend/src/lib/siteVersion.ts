// src/lib/siteVersion.ts — qué versión del sitio está publicada y si es la que usa esta pestaña.
//
// Las pantallas se bajan al abrirlas y cada archivo lleva su versión en el nombre. Una pestaña que quedó abierta durante un
// deploy pide los de antes, que ya no están: para seguir tiene que recargarse.

/** El archivo principal que nombra un index.html: es otro en cada versión. */
const entryOf = (doc: Document) => doc.querySelector('script[type="module"][src]')?.getAttribute('src') ?? null;

/** El de la versión publicada; null si el sitio no contesta. */
async function publishedEntry(): Promise<string | null> {
  try {
    const res = await fetch('/', { cache: 'no-store' });
    return entryOf(new DOMParser().parseFromString(await res.text(), 'text/html'));
  } catch {
    return null;
  }
}

export const siteResponds = async () => (await publishedEntry()) !== null;

/**
 * Recarga la página si hay una versión nueva, y dice si lo hizo. Una sola vez por versión: si al volver se sigue en la vieja
 * (la guardó algo en el medio), otra recarga daría lo mismo y quedaría en bucle.
 */
export async function reloadForNewVersion(): Promise<boolean> {
  const published = await publishedEntry();
  if (!published || published === entryOf(document)) return false;
  const mark = `v_recarga ${published}`;
  try {
    if (sessionStorage.getItem(mark)) return false;
    sessionStorage.setItem(mark, '1');
  } catch {
    return false;   // sin dónde anotarlo no hay forma de saber si ya se recargó
  }
  window.location.reload();
  return true;
}
