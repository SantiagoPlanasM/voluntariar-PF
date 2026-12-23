# CLAUDE.md — Sumate (antes VoluntariAR)

Proyecto final de tesis (UCC): red social de voluntariados (voluntarios, ONGs, empresas).
Respondé en español rioplatense (voseo).

## Stack
- Backend: Node ≥22 + Express 4, SQL crudo con parámetros `$1, $2...` (sin ORM). PostgreSQL 18 en desarrollo, en los tests y
  en producción (API en Render, base en Neon). Único acceso: `backend/src/db/index.js`.
- Frontend: React 18 + Vite + Tailwind 4, tests con vitest. Cliente HTTP y tipos en `frontend/src/lib/api.ts`.
- Docker: `docker compose up --build` levanta base, API y sitio en http://localhost:8080, con datos de prueba y sin claves;
  `docker compose up -d db`, solo la base (para `npm run dev` y los tests). El CI arma y prueba esas imágenes. Render todavía compila por su cuenta.
- DB en español, API y frontend en inglés; el puente es `fmt()`/`fmtNgo()`.
- La marca es **Sumate**; el repo, la base, los servicios de Render y los identificadores internos siguen con `voluntariar`.

## Antes de tocar código
- Reglas numeradas (el código las cita como "regla N"): @docs/AI_RULES.md
- Los `docs/*_CONTEXT.md` (proyecto, backend, API, base y frontend) son de consulta: buscá la parte que necesitás, no los
  leas enteros. Índice: `docs/README.md`.
- Si un documento contradice al código, vale el código: corregí el documento en el mismo cambio.
- "§N" es una sección de la bitácora (índice en `docs/PROJECT_ANALYSIS.md`). Abrila solo si necesitás el porqué de algo.
- Si un pedido choca con una regla, avisá antes de seguir.

## Verificación
- Mientras trabajás, los tests de lo que tocás. Al terminar, la suite completa del lado que cambió.
- **Backend:** `npm test`, con la base levantada (`docker compose up -d db`). Un `before()` que falla deja los tests como
  **cancelled**, no `fail`: mirá ese número y el código de salida.
  - Solo los unitarios, que no usan la base: `node --test "test/unit/*.test.js"`.
  - Si tocaste fechas, también con `TZ=America/Argentina/Cordoba`. Todas las combinaciones las corre el CI en cada pull request.
- **Frontend:** `npm test`, **solo** (a la par del backend varios pasan los 5 s), y `npm run typecheck`. Nunca `npx tsc`: ese
  paquete de npm no es TypeScript.
- **End to end** (`e2e/`, Playwright): lo corre el CI, que además deja capturas de las pantallas en el pull request. En local,
  si tocaste un recorrido o un texto que usa: `docs/calidad/COMO_CORRER_PRUEBAS.md`. Cada prueba crea sus datos; sin
  esperas fijas ni reintentos.
- **Lo visual** se mira en Chrome headless contra una API local, a 375 px y en escritorio, claro y oscuro. Lo que necesita un
  celular real queda como NO verificado.
- **`npm audit` en 0** en los tres paquetes (`backend`, `frontend`, `e2e`): con un aviso, el CI falla y no se despliega. Si aparece uno, avisá.
- Scripts del CI: `node --test ".github/scripts/*.test.js"` (con comillas).

## Cómo trabajamos
- Un arreglo empieza por un test que falla por el motivo correcto ("el módulo no existe" no alcanza).
- Mutation testing solo en plata, cupos, permisos y concurrencia, o si te lo pido.
- `docs/*_CONTEXT.md`: en el mismo cambio, si cambió un endpoint, una tabla, una pantalla o una variable de entorno. Estado
  actual, sin historia ni conteos.
- Bitácora: una sección corta (hasta 10 líneas) solo si hubo una decisión, un error que enseña algo o algo sin verificar que
  haya que retomar. Lo demás va en el mensaje del commit.
- Los comentarios del código explican el porqué de hoy, no la historia.
- Commits chicos, uno por tarea, sin línea `Co-Authored-By` ni ninguna atribución a Claude. Commit, push, pull request
  y merge, solo si te lo pido.
- `main` está protegida: una rama por tarea y un pull request, que se mergea con "Todo en verde" aprobado. Mergear despliega.

## Honestidad
- Decí qué verificaste y qué no. Los números salen de una corrida real.
- `backend/.env` tiene claves reales de Resend y Cloudinary: en las pruebas no mandes mails ni subas archivos.
- El repo es público: nada de claves, datos personales ni cómo explotar una falla que siga en producción.

## Trampas (no reintroducir)
- Express 4 no atrapa los errores de un handler `async`: todo va adentro del `try`, también las validaciones (lo controla
  `test/unit/async-handlers.test.js`).
- Fechas con hora: `toMillis()` en el backend, `parseBackendDate` en el frontend. Sin hora (`YYYY-MM-DD`): `formatDateOnly`,
  nunca `new Date(fecha)` (es UTC: en Córdoba da el día anterior).
- Notificaciones: siempre `notify()` de `lib/notify.js`, después del COMMIT; nunca un `INSERT INTO notifications` suelto.
- Búsquedas de texto: `ILIKE`, no `LIKE`.
- La subida multipart no fija `Content-Type` (`req()` fuerza JSON y rompería el upload).
- `migrate.js`: toda consulta a `information_schema` filtra por `table_schema = current_schema()`.
- Estilos (los controlan tests): texto de color con `text-people-text`/`text-brand-text`; sobre `bg-ink`/`bg-critical`,
  `text-on-ink`; toda raíz de pantalla con `mx-auto` lleva `w-full`; botones de ícono, `w-11 h-11 flex-shrink-0`.
- Varios archivos son CRLF (`git ls-files --eol`): no los conviertas. `sed -i` de Git Bash los pasa a LF.

## No tocar sin avisarme
`render.yaml`, `backend/.npmrc` y cualquier archivo de versión de Node (`.nvmrc`, `.node-version`) si se agrega.

## Pendientes y producción
El estado de producción y lo que falta están en `docs/PLAN_FEBRERO.md`. No "arregles" algo que figura ahí sin preguntar (regla 16).
