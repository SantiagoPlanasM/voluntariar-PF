// @vitest-environment node
// Tanda T6 de la revisión contra DESIGN.md (§330, hallazgo B10): reglas chicas que se pueden mirar en el código.
//  - El corazón es el "me gusta" y nada más: era también el ícono de Mercado Pago en el menú de la ONG y el del
//    rol ONG en el registro.
//  - "Sin textos en mayúsculas completas": el certificado tenía un rótulo con `uppercase`.
//  - Sin emojis en la interfaz (los íconos son de lucide): el paso "Revisar" de crear un voluntariado tenía dos.
import { describe, test, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const APP = fileURLToPath(new URL('..', import.meta.url));
const sources = (readdirSync(APP, { recursive: true }) as string[])
  .filter(rel => /\.tsx?$/.test(rel) && !rel.includes('.test.'))
  .map(rel => ({ rel: rel.replace(/\\/g, '/'), src: readFileSync(join(APP, rel), 'utf8') }));

const matching = (re: RegExp) => sources.filter(f => re.test(f.src)).map(f => f.rel);

describe('reglas chicas del diseño', () => {
  test('lee los archivos de la app', () => {
    expect(sources.length).toBeGreaterThan(80);
  });

  test('el corazón de lucide solo lo usa el "me gusta" de la publicación', () => {
    // `Heart` como nombre importado de lucide-react (no `HeartHandshake` ni otra palabra que lo contenga).
    expect(matching(/import\s*\{[^}]*(?<![\w])Heart(?![\w])[^}]*\}\s*from\s*'lucide-react'/)).toEqual(['components/PostCard.tsx']);
  });

  test('un solo <main>, el del armazón: una pantalla que ponga el suyo lo deja anidado', () => {
    expect(matching(/<main\b/)).toEqual(['layout/AppShell.tsx']);
  });

  test('la zona lateral de una pantalla lleva nombre: el menú ya es otra, y sin él el lector no las distingue', () => {
    const unnamed = sources.filter(f => f.rel !== 'layout/AppShell.tsx' && [...f.src.matchAll(/<aside\b[^>]*>/g)].some(([tag]) => !tag.includes('aria-label')));
    expect(unnamed.map(f => f.rel)).toEqual([]);
  });

  test('un div o un párrafo con nombre dice qué es (`role`): sin eso, el lector de pantalla se saltea el nombre', () => {
    expect(matching(/<(?:div|p)\b(?=[^>]*\baria-label=)(?![^>]*\brole=)[^>]*>/)).toEqual([]);
  });

  test('"Volver" sale de `useGoBack`: abierta desde un link compartido, una pantalla no tiene anterior', () => {
    expect(matching(/navigate\(-1\)/)).toEqual([]);
  });

  test('lo que se abre y queda flotando se cierra con `useMenu`, y no se anuncia como un menú si no se recorre con las flechas', () => {
    expect(matching(/addEventListener\('(mouse|pointer)(down|up)'|role="menu/)).toEqual([]);
  });

  test('"N seguidores" sale de `followersText`: con el singular y el punto de los miles', () => {
    expect(matching(/\}\s*seguidores|'seguidor(es)?'/)).toEqual([]);
  });

  // Un link pegado es una palabra de cien letras: si no se parte, se corta contra el borde o agranda la pantalla del celular.
  // En una columna flexible o una grilla no alcanza con `break-words`: ahí va `wrap-anywhere`.
  test('lo que escribe la gente parte las palabras largas', () => {
    const written = /<(?:p|span|s)\b([^<>]*)>[^<>{}]*\{[^{}<>]*\.(?:bio|comment|message|mensaje|body|detail|reason|note|place|full_description)\b[^{}<>]*\}/g;
    const whole = sources.filter(f => f.rel.startsWith('components/')).flatMap(f => [...f.src.matchAll(written)]
      .filter(([tag, attrs]) => !/[eE]rror\.message/.test(tag) && !/break-(words|all)|wrap-anywhere|line-clamp/.test(attrs)).map(([tag]) => `${f.rel}: ${tag}`));
    expect(whole).toEqual([]);
  });

  // Una foto que no carga muestra el ícono de imagen rota del navegador, salvo que la dibuje una de las dos piezas que la
  // reemplazan. `PostComposer` muestra las que la persona acaba de elegir de su equipo.
  test('las fotos las dibujan `Photo` y `Avatar`', () => {
    expect(matching(/<img\b/).sort()).toEqual(['components/PostComposer.tsx', 'ui/Avatar.tsx', 'ui/Photo.tsx']);
  });

  // Sin contorno propio (`outline-none`), quien usa el teclado no ve en qué campo está.
  test('un campo sin contorno muestra el foco de otra forma: él mismo o la etiqueta que lo envuelve', () => {
    const invisible = sources.filter(f => [...f.src.matchAll(/className="([^"]*(?<![\w:-])outline-none[^"]*)"/g)].some(m =>
      !/focus:(ring|border)-/.test(m[1]) && !/focus-within:ring-ink/.test(f.src.slice(Math.max(0, m.index - 700), m.index))));
    expect(invisible.map(f => f.rel)).toEqual([]);
  });

  test('ningún texto en mayúsculas completas (clase uppercase)', () => {
    expect(matching(/(?<![\w:-])uppercase(?![\w-])/)).toEqual([]);
  });

  // T7 (§339): el barrido de §330 buscó `window.confirm` y `alert()` con el prefijo y se le pasaron las llamadas
  // sin `window.` (un `confirm()` y seis `alert()`). Las preguntas van con `useConfirm` y los avisos con `useToast`.
  describe('sin diálogos del navegador', () => {
    test('nadie llama a `alert()`', () => {
      // El acento grave deja afuera el comentario de UiProvider que nombra a `alert()`.
      expect(matching(/(?<![.\w`])alert\s*\(/)).toEqual([]);
    });

    test('`window.confirm` y `window.alert` solo en el respaldo de UiProvider', () => {
      expect(matching(/window\.(confirm|alert|prompt)\s*\(/)).toEqual(['ui/UiProvider.tsx']);
    });

    test('todo archivo que llama a `confirm(...)` lo saca de `useConfirm`', () => {
      const callers = sources.filter(f => /(?<![.\w])confirm\s*\(/.test(f.src) && f.rel !== 'ui/UiProvider.tsx');
      expect(callers.length).toBeGreaterThan(5);
      expect(callers.filter(f => !/const confirm\s*=\s*useConfirm\(\)/.test(f.src)).map(f => f.rel)).toEqual([]);
    });
  });

  // Tanda T5 (hallazgos B3 y B4): "azul = dinero y marca, verde = personas". Lo que se puede mirar en el código.
  describe('azul solo dinero, verde solo personas', () => {
    test('nada usa los verdes de la paleta vieja (emerald, green, teal, lime): el verde es el token `people`', () => {
      expect(matching(/(?<![\w-])[a-z-]*-(emerald|green|teal|lime)-\d/)).toEqual([]);
    });

    test('el verde pleno (`bg-people`) solo en inscribirse, la barra de personas, el tipo Sostenido y "te aceptaron"', () => {
      expect(matching(/(?<![\w-])bg-people(?![\w-])/).sort()).toEqual([
        'components/CreateVoluntariado.tsx',   // el selector de tipo (Sostenido)
        'components/NotificationsScreen.tsx',  // el globito de "te aceptaron"
        'components/PostCard.tsx',             // "Sumarme"
        'ui/Button.tsx',                       // variante `join`
        'ui/Meter.tsx',                        // la barra de personas
        'ui/TypeBadge.tsx',                    // Sostenido
      ]);
    });

    test('el azul pleno (`bg-brand`) solo en donar, la barra de dinero, el tipo Fugaz y el logo', () => {
      expect(matching(/(?<![\w-])bg-brand(?![\w-])/).sort()).toEqual([
        'components/CreateVoluntariado.tsx',   // el selector de tipo (Fugaz)
        'ui/Button.tsx',                       // variante `donate`
        'ui/Logo.tsx',
        'ui/Meter.tsx',                        // la barra de dinero
        'ui/TypeBadge.tsx',                    // Fugaz
      ]);
    });

    test('los enlaces van en `ink`, no en azul: ninguna clase junta `text-brand-text` con `underline`', () => {
      expect(matching(/text-brand-text[^"'`\n]*underline|underline[^"'`\n]*text-brand-text/)).toEqual([]);
    });

    test('los indicadores de carga no llevan azul ni verde', () => {
      expect(matching(/animate-spin[^"'`\n]*(people|brand)|(people|brand)[^"'`\n]*animate-spin/)).toEqual([]);
    });
  });

  test('el nombre viejo (VoluntariAR) no aparece en ningún lado: la app se llama Sumate (§366)', () => {
    const root = join(APP, '..');
    const files = (readdirSync(root, { recursive: true }) as string[]).filter(rel => /\.tsx?$/.test(rel) && !rel.endsWith('designRules.test.ts'));
    const old = files.filter(rel => /VoluntariAR/.test(readFileSync(join(root, rel), 'utf8')));
    expect(old).toEqual([]);
    expect(readFileSync(join(root, '..', 'index.html'), 'utf8')).not.toMatch(/VoluntariAR/);
  });

  test('ningún emoji en la interfaz', () => {
    expect(matching(/\p{Emoji_Presentation}/u)).toEqual([]);
  });

  test('la detección de emojis ve los que había y deja pasar los signos de texto', () => {
    expect(/\p{Emoji_Presentation}/u.test('💻 Remoto')).toBe(true);
    expect(/\p{Emoji_Presentation}/u.test('🌐 Híbrido')).toBe(true);
    expect(/\p{Emoji_Presentation}/u.test('★ 4,5 · $ 8.500 — ✓ ¿Listo? 1.º')).toBe(false);
  });
});
