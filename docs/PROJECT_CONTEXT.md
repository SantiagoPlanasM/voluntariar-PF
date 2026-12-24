# PROJECT_CONTEXT.md — Sumate

> Panorama para quien llega por primera vez. Cada capa se detalla en `BACKEND_CONTEXT.md`, `API_CONTEXT.md`,
> `DATABASE_CONTEXT.md` y `FRONTEND_CONTEXT.md`; las reglas de trabajo están en `AI_RULES.md`; el estado de producción y lo
> que falta, en `PLAN_FEBRERO.md`.

## Qué es

**Sumate** es una red social de voluntariado, proyecto final de la Universidad Católica de Córdoba. Conecta tres roles (`users.role`, fijo desde el registro):

| Rol | Qué hace |
|---|---|
| `volunteer` | Explora (lista, mapa, "Para vos"), se postula (con teléfono opcional), ve sus participaciones, horas y certificados, comenta y califica, sigue ONG, proyectos y voluntarios, sube su CV privado, dona, chatea. Puede ser **miembro del equipo** de una o varias ONG y figurar como **empleado** de una empresa |
| `ngo` | Publica y edita voluntariados (foto con encuadre, cupos por rol, requisitos, lugar en el mapa, a qué se destina el dinero), aprueba o rechaza postulaciones (de a una o en lote), agenda entrevistas, carga horas, ve KPIs y el embudo, publica Momentos, vincula Mercado Pago, negocia patrocinios, muestra datos de transparencia, pide su validación (CUIT y documentos) e invita a su equipo (coordinación o comunicación) |
| `company` | Propone y negocia patrocinios con las ONG (acuerdo por puntos y versiones), tiene un panel de impacto, suma a sus empleados y figura como patrocinadora en público |

El **admin** no es un rol: son los mails de `ADMIN_EMAILS` que entraron con Google. Decide las validaciones de ONG.

Cualquier visitante puede explorar sin cuenta (`optionalAuth`).

## Arquitectura

Monorepo con tres paquetes npm (`backend/`, `frontend/` y `e2e/`, las pruebas desde un navegador), `render.yaml` para Render y `compose.yaml` para levantar todo con Docker.

```
React 18 SPA (Vite, React Router 7, Tailwind 4) ── lib/api.ts (fetch + JWT) ──► Express 4 (Node ≥22)
                                               ◄── WebSocket (chat y avisos) ─  ws, mismo JWT
Express ── src/db/index.js (pg) ──► PostgreSQL 18 (Docker en una PC y en el CI, Neon en producción)
        ── servicios externos ──► Cloudinary (archivos), Resend (correo), Mercado Pago (pagos), Google (ingreso), Web Push
```

- **Backend:** rutas en `/api/auth`, `/projects` (y la foto en `projectPhoto.js`), `/enrollments`, `/ngos` (y `/ngos/me/mercadopago`, `/ngos/me/validacion`), `/admin`, `/empresas`, `/empleados`, `/voluntarios`, `/follows`, `/messages`, `/posts`, `/notifications`, `/push`, `/faqs`, `/donaciones`, `/patrocinios`, `/equipo`. Bibliotecas en `src/lib/` (ver `BACKEND_CONTEXT.md`).
- **Base:** todo el esquema está en `backend/scripts/migrate.js` (idempotente). `seed.js` carga datos de demo con ids legibles (`user-vol-1`, `ngo-1`).
- **Frontend:** un layout único, `app/layout/AppShell.tsx` (barra inferior en el celular, lateral en escritorio), usado por `Root` (`/`), `NGOLayout` (`/ngo/*`) y `CompanyLayout` (`/company/*`), estos dos con `RequireRole`. Pantallas en `app/components/`, kit en `app/ui/`, lógica pura en `app/volunteering/` y `app/team/`, PWA en `src/pwa/`. Estado global: solo `AuthContext` y `ChatContext`.

## Stack

| Capa | Tecnologías |
|---|---|
| Backend | Express 4.19, `jsonwebtoken` 9, `bcryptjs` 2.4, `pg` 8, `multer` 2 (subidas), `ws` 8 (chat y avisos), `web-push` 4 (notificaciones push), `google-auth-library` 11.3.1 (login con Google, versión fija), `cors`, `dotenv`. Sin devDependencies: tests con `node:test`, recarga con `node --watch-path=./src` |
| Frontend | React 18.3, React Router 7, Vite 6, Tailwind 4.1, `lucide-react`, `leaflet` (mapas con OpenStreetMap). TypeScript 7 con `strict` (`npm run typecheck`; Vite no chequea tipos). Vitest 5 + Testing Library 16 |
| Infra | Render (API y sitio estático gratis) y Postgres 18 en Neon (gratis, no vence). CI y deploy en GitHub Actions; SonarCloud. Docker: el CI arma las dos imágenes, las prueba juntas, también desde un navegador (`e2e/`, Playwright), y guarda la de la API en ghcr.io; Render todavía no la usa |

**No se usa** (regla 18): ORM, migraciones versionadas, Redux/Zustand, React Query, linter.

## Convenciones

- **DB en español, API y frontend en inglés.** El puente son `fmt()` / `fmtNgo()` / `fmtEmpresa()`, listas blancas: un campo nuevo que no se agregue ahí no llega al frontend.
- **IDs:** `TEXT` con UUID. Las altas lo generan con `crypto.randomUUID()` y releen por id; las que no lo necesitan usan el default de la base (`DATABASE_CONTEXT.md` §0).
- **SQL:** parámetros `$1, $2...` siempre; nunca un valor pegado en el texto de la consulta.
- **Errores:** `{ error: "mensaje en español" }` con su código HTTP; nunca stack traces. Si la pantalla tiene que reconocer cuál es, van con `code` (`{ error, code }`). El cliente los relanza como `ApiError` con `status` y `code`.
- **Esquema:** solo aditivo (`CREATE TABLE IF NOT EXISTS`, `addColumnIfNotExists`).

## Sesión y permisos

- `POST /api/auth/register`, `/login` y `/google` devuelven `{ token, user }` (`/google`, con un mail sin cuenta, pide antes el rol). JWT de 7 días (`JWT_EXPIRES_IN`), sin refresh. Cerrar sesión borra el token del navegador (`localStorage`, `v_token`). Cambiar o recuperar la contraseña, o vincular Google a una cuenta con contraseña, **cierra las sesiones anteriores** (`users.sesiones_desde`, `src/lib/sessions.js`). El secreto sale solo de `src/lib/jwtSecret.js`.
- Al cargar, `AuthContext` revalida con `GET /api/auth/me` y cierra la sesión solo ante 401 o 404 (no ante un 502 de Render dormido).
- `middleware/auth.js`: `requireAuth`, `optionalAuth`, `requireRole(rol)`. La propiedad de cada recurso se verifica en el endpoint (`WHERE ... AND ngo_id = $n`).
- **Equipo de la ONG:** `src/lib/ngoAccess.js` decide qué puede hacer sobre una ONG su cuenta o un miembro (`ngo_miembros`, roles coordinación y comunicación). Editar voluntariados, Mercado Pago y patrocinios es solo de la cuenta de la ONG.
- **Admin:** `requireAdmin` (`src/lib/ngoValidation.js`) pide un mail de `ADMIN_EMAILS` y una sesión iniciada con Google.
- Las guardas de la UI (`RequireRole`) son cosméticas: la autorización real está en el backend (regla 15).

## Riesgos y deuda conocidos

- **Sin paginación real:** los listados usan un `limit` alto (Explorar pide 500).
- **Escala horizontal:** las conexiones del chat y el limitador de intentos viven en memoria.
- **Validaciones duplicadas** en los dos lados (regex de auth, palabras prohibidas). Un test exige que `backend/src/lib/badWords.js` y `frontend/src/lib/badWords.ts` sean iguales.
- En `projects.js`, las rutas de los KPIs se registran después de `module.exports`. Andan igual: es el mismo objeto.
- **Render gratis:** la API se duerme a los 15 minutos. La base está en Neon: se suspende sin uso y se despierta sola.
