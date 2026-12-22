# Sumate — Backend

API REST + WebSocket de Sumate. Node ≥ 22 y Express 4, con SQL a mano y parámetros `$1, $2…` (sin ORM).
La base es **PostgreSQL 18** en desarrollo, en los tests y en producción (Neon), con un único acceso en `src/db/index.js`.

> **Este archivo no lista los endpoints a propósito.** La referencia es
> [`docs/API_CONTEXT.md`](../docs/API_CONTEXT.md) (cada ruta, con cuerpo, respuestas y errores), y la arquitectura está en
> [`docs/BACKEND_CONTEXT.md`](../docs/BACKEND_CONTEXT.md). Índice de toda la documentación:
> [`docs/README.md`](../docs/README.md).

## Correr en local

```bash
docker compose up -d db    # la base, en localhost:5432 (con Docker Desktop abierto)
cd backend
cp .env.example .env       # sirve como está para desarrollo (en producción JWT_SECRET es obligatorio)
npm install
npm run db:reset           # migraciones + datos de prueba
npm run dev                # http://localhost:3001  (WebSocket del chat en ws://localhost:3001/ws)
```

Sin las variables de Cloudinary, Mercado Pago o Resend, la API arranca igual y lo dice en el log: no se pueden subir
fotos ni CV, no se puede donar y los emails se omiten. Usuarios de prueba (contraseña `Password1`):
`maria@example.com`, `juan@example.com`, `lucia@example.com` y `sofia@example.com` (voluntarios; Sofía coordina el
equipo de Sustentando y Lucía tiene una invitación), `admin@sustentando.org` (ONG) y
`admin@techcorp.com` (empresa); la lista completa la imprime `npm run db:seed`. El seed no corre con `NODE_ENV=production`.

## Tests

```bash
npm test                              # todo; necesita la base levantada
node --test "test/unit/*.test.js"     # solo los unitarios, que no usan la base
```

Los de integración usan una base aparte, `voluntariar_test`, que se crea sola: no tocan la de desarrollo.
Comandos y cobertura: [`docs/calidad/COMO_CORRER_PRUEBAS.md`](../docs/calidad/COMO_CORRER_PRUEBAS.md).
El CI corre todo en UTC y con `TZ=America/Argentina/Cordoba`; qué correr en local está en `CLAUDE.md`, "Verificación".

## Estructura

| Carpeta | Qué hay |
|---|---|
| `src/index.js` | Arranque: Express, CORS, rutas, manejador de errores y WebSocket |
| `src/routes/` | Un archivo por recurso (la lista está en `docs/BACKEND_CONTEXT.md`) |
| `src/db/` | Acceso a PostgreSQL: consultas y transacciones |
| `src/lib/` | Pagos (Mercado Pago), archivos (Cloudinary), email (Resend), validaciones, tiempo |
| `src/middleware/` | Autenticación (JWT) y roles |
| `src/ws/` | Chat y avisos en tiempo real |
| `scripts/` | `migrate.js`, `seed.js` y utilidades (por ejemplo, vincular Mercado Pago a mano) |
| `test/` | `unit/` e `integration/` (contra una base real temporal) |

## Producción

Render, definido en `render.yaml`. El servicio corre `npm run db:migrate && npm start` al arrancar. El auto-deploy
está apagado: el workflow `deploy.yml` despliega cuando el CI está en verde y después corre el smoke y el E2E contra
Mercado Pago. Variables y detalles: [`../README.md`](../README.md) → "Deploy en Render" y "Variables de entorno".
