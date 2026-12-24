# Sumate 🌱

> Red social de voluntariado — Trabajo Final de Grado, Universidad Católica de Córdoba
> Conecta voluntarios, ONG y empresas con proyectos sociales en Córdoba, Argentina

**En producción (Render, plan gratuito):** sitio <https://voluntariar-g0u6.onrender.com> · API
<https://voluntariar-api-lxq7.onrender.com/health>. La API se duerme sin uso y tarda ~1 minuto en despertar.

---

## Índice
1. [Descripción](#descripción)
2. [Stack tecnológico](#stack-tecnológico)
3. [Arquitectura](#arquitectura)
4. [Estructura del proyecto](#estructura-del-proyecto)
5. [Correr en local](#correr-en-local)
6. [Calidad y CI/CD](#calidad-y-cicd)
7. [Deploy en Render](#deploy-en-render)
8. [Variables de entorno](#variables-de-entorno)
9. [API](#api)
10. [Base de datos](#base-de-datos)
11. [Validaciones](#validaciones)
12. [Documentación](#documentación)

---

## Descripción

Sumate es una plataforma web que permite:

- **Explorar sin cuenta:** voluntariados activos con búsqueda, filtros, categorías y mapa
- **Voluntarios:** inscribirse, seguir ONG y voluntariados, ver sus participaciones y las horas que la ONG les certifica, coordinar entrevistas, recibir recomendaciones ("Para vos") y sumarse al equipo de una ONG
- **ONG:** publicar voluntariados (fugaces o sostenidos), aceptar o rechazar postulaciones, agendar entrevistas, certificar horas, cargar KPIs de impacto y dar acceso a su equipo (coordinación y comunicación), cada miembro con su cuenta
- **Empresas:** negociar patrocinios (RSE) con la ONG, en un acuerdo por puntos que aceptan las dos partes, y ver el impacto de lo que patrocinan
- **Donaciones con Mercado Pago** (Checkout Pro, **modo prueba**): cada ONG cobra en **su propia cuenta** (marketplace); la plataforma no toca la plata ni cobra comisión
- **Momentos:** fotos de las jornadas, con "me gusta", de quien participó o de la ONG
- **Mensajes:** chat en tiempo real y un **Asistente** de preguntas frecuentes (sin IA)
- **Perfiles con foto y CV:** el CV es un PDF privado, que solo abren las ONG donde la persona se postuló, con un link que vence
- **Notificaciones** que llevan a su pantalla (también push, y la app se puede instalar en el celular), **tema claro u oscuro**, y **privacidad**: "Privacidad y términos" y "Borrar mi cuenta" en Configuración, con confirmación por email

### Roles del sistema

| Rol | Acceso |
|-----|--------|
| `volunteer` | Inicio, Explorar, inscripciones, entrevistas, Mis voluntariados, perfil con CV, Momentos (con inscripción aprobada), mensajes, donar, panel del equipo si una ONG lo sumó |
| `ngo` | Panel, crear y editar voluntariados, postulaciones, entrevistas, horas, KPIs, equipo, patrocinios, Momentos de sus proyectos, cuenta de Mercado Pago |
| `company` | Panel con el impacto de lo patrocinado, acuerdos de patrocinio, mensajes, donar |

---

## Stack tecnológico

### Frontend
| Tecnología | Uso |
|------------|-----|
| React 18 + React Router 7 | UI y navegación SPA |
| Vite 6 | Bundler y servidor de desarrollo |
| Tailwind CSS 4 | Estilos, con tokens propios y modo oscuro (`src/styles/theme.css`) |
| TypeScript 7 | Chequeo de tipos (`npm run typecheck`) |
| Vitest 5 + Testing Library | Tests de componentes y de funciones |
| Lucide React | Íconos |

### Backend
| Tecnología | Uso |
|------------|-----|
| Node.js ≥ 22.12 | Runtime (esa versión la pide Vitest 5, del frontend) |
| Express 4 | Framework HTTP, con SQL a mano y parámetros `$1, $2…` (sin ORM) |
| pg | Conexión con PostgreSQL |
| jsonwebtoken + bcryptjs | Sesión con JWT y hash de contraseñas |
| multer | Subida de archivos (fotos y CV) |
| ws | Chat y avisos en tiempo real (WebSocket) |
| google-auth-library · web-push | Iniciar sesión con Google y notificaciones push |

**Integraciones, por su API REST y sin SDK:** Mercado Pago (pagos y OAuth del marketplace), Cloudinary (fotos y CV privados) y Resend (emails).

### Base de datos
**PostgreSQL 18** en todos lados: en Docker para programar y para los tests, y en Neon en producción. Todo el código pasa por
`backend/src/db/index.js`.

---

## Arquitectura

```
┌──────────────────────────────────────┐
│ Frontend (React SPA)                 │
│ AppShell (navegación por rol)        │
│ AuthContext · ChatContext            │
│ lib/api.ts → fetch() con JWT         │
└──────────────┬───────────────────────┘
               │ HTTP/JSON y WebSocket
               ▼
┌──────────────────────────────────────┐      ┌──────────────────────┐
│ Backend (Express)                    │─────▶│ Mercado Pago (REST)  │
│ CORS → JWT → requireRole             │─────▶│ Cloudinary (REST)    │
│ /api/auth /projects /enrollments     │─────▶│ Resend (REST)        │
│ /ngos /empresas /voluntarios         │      └──────────────────────┘
│ /follows /posts /messages            │
│ /notifications /donaciones /faqs     │
│ /patrocinios /equipo /empleados      │
│ /push /admin · /ws (chat y avisos)   │
└──────────────┬───────────────────────┘
               │ SQL
               ▼
┌──────────────────────────────────────┐
│ PostgreSQL 18                        │
│ esquema en scripts/migrate.js        │
└──────────────────────────────────────┘
```

---

## Estructura del proyecto

```
voluntariar-PF/
├── compose.yaml                    ← La app entera con Docker: base, API y sitio (cada parte tiene su Dockerfile)
├── render.yaml                     ← Servicios de Render (API y sitio)
├── .github/workflows/              ← ci.yml (tests, end to end, SonarCloud), deploy.yml (deploy + smoke + E2E), load.yml (k6)
├── e2e/                            ← Pruebas end to end: la app usada desde un navegador (Playwright)
├── load/                           ← Pruebas de carga con k6 (stress, sostenido, producción)
├── docs/                           ← Documentación (índice en docs/README.md)
├── frontend/
│   └── src/
│       ├── app/
│       │   ├── layout/             ← AppShell y navConfig: la navegación de los tres roles
│       │   ├── ui/                 ← Kit propio (Button, Avatar, Meter, Sheet, …)
│       │   ├── volunteering/       ← Tarjetas y la regla de qué botón se ve (cardActions)
│       │   ├── components/         ← Pantallas
│       │   └── routes.tsx          ← Rutas
│       ├── lib/                    ← api.ts (cliente HTTP y tipos), AuthContext, ChatContext, formato de fechas, tema
│       └── styles/                 ← theme.css (tokens, modo oscuro) y fuentes
└── backend/
    ├── src/
    │   ├── index.js                ← Entrada: Express, rutas, errores y WebSocket
    │   ├── db/                     ← Acceso a PostgreSQL: consultas y transacciones
    │   ├── middleware/auth.js      ← JWT + requireRole
    │   ├── lib/                    ← payments, storage, email, inputs, tokenCrypto, rateLimit, time, …
    │   ├── routes/                 ← Un archivo por recurso (ver "API")
    │   └── ws/                     ← Chat
    ├── scripts/                    ← migrate.js, seed.js, vincular-mp-manual.js
    └── test/                       ← unit/ e integration/ (contra una base real temporal)
```

---

## Correr en local

### Con Docker: todo junto, con un comando

Solo hace falta tener [Docker Desktop](https://www.docker.com/products/docker-desktop/) abierto.

```bash
git clone https://github.com/SantiagoPlanasM/voluntariar-PF.git
cd voluntariar-PF
docker compose up --build     # → App en http://localhost:8080
```

Levanta PostgreSQL 18, la API y el sitio, con los usuarios de prueba de más abajo. La API corre la imagen que arma el CI, en
modo producción y sin claves: no manda emails, no sube archivos y no cobra donaciones.

- `docker compose down` apaga todo y conserva los datos. Con `-v`, también los borra.
- Si ya tenés algo en el puerto 5432 (otro PostgreSQL), elegí otro con la variable `DB_PORT`.
- Para programar conviene la forma de abajo, que se actualiza sola con cada cambio.

### Para programar: la base en Docker, y la API y el sitio en tu PC
- Node.js ≥ 22.12 y npm
- Docker Desktop, para la base. También sirve un PostgreSQL 18 instalado, con una base `voluntariar`: el usuario y la clave
  van en `DB_USER` y `DB_PASSWORD` del `.env`.

### Paso 1 — Clonar

```bash
git clone https://github.com/SantiagoPlanasM/voluntariar-PF.git
cd voluntariar-PF
```

### Paso 2 — Base y backend (Terminal 1)

```bash
docker compose up -d db    # PostgreSQL 18 en localhost:5432

cd backend
npm install
cp .env.example .env       # sirve como está para desarrollo
npm run db:reset           # tablas + datos base + usuarios y proyectos de prueba
npm run dev                # → API en http://localhost:3001
```

Sin las variables de Cloudinary, Mercado Pago o Resend la API arranca igual y lo dice en el log: no se pueden subir
fotos ni CV, no se puede donar y los emails se omiten.

### Paso 3 — Frontend (Terminal 2)

```bash
cd frontend
npm install
cp .env.example .env       # VITE_API_URL=http://localhost:3001/api
npm run dev                # → App en http://localhost:5173
```

### Verificar que funciona

`http://localhost:3001/health` responde `{"status":"ok","timestamp":"…","commit":null}` (en Render, `commit` es el
commit desplegado).

### Usuarios de prueba (solo local; el seed se niega a correr con `NODE_ENV=production`)

En el equipo de Sustentando, Sofía es coordinadora y Lucía tiene una invitación pendiente (Comunicación).

| Rol | Email | Contraseña |
|-----|-------|------------|
| Voluntario | maria@example.com | Password1 |
| Voluntario | juan@example.com | Password1 |
| Voluntario | lucia@example.com | Password1 |
| Voluntario | sofia@example.com | Password1 |
| ONG | admin@sustentando.org | Password1 |
| ONG | admin@greencba.org | Password1 |
| ONG | admin@bancoalimentos.org | Password1 |
| ONG | admin@techsocial.org | Password1 |
| Empresa | admin@techcorp.com | Password1 |

### Comandos útiles

```bash
# backend
npm run db:migrate   # crear o actualizar tablas e índices (también actualiza las respuestas del Asistente)
npm run db:seed      # datos de prueba (no duplica)
npm run db:reset     # las dos cosas (no borra lo que ya hay; para eso: docker compose down -v)
npm run dev          # desarrollo (reinicia al cambiar algo de src)
npm test             # tests, en una base aparte del mismo PostgreSQL (se crea sola)

# frontend
npm test             # tests (Vitest)
npm run test:coverage
npm run typecheck    # TypeScript 7 (nunca `npx tsc`: el paquete `tsc` de npm no es TypeScript)
npm run build

# e2e (con la app levantada con Docker y Google Chrome instalado)
npm test             # los recorridos, sin abrir ventanas
node capturas.js     # las pantallas principales, en capturas.html
```

---

## Calidad y CI/CD

Más de **1400 tests de backend** contra un PostgreSQL de verdad y más de **1800 de frontend**, en UTC y con la zona horaria de
Córdoba. Cobertura por encima del 90 %, SonarCloud con quality gate y 0 issues abiertas, y `npm audit` en 0
(diciembre de 2026). El informe del TP quedó congelado en el corte del CI #41.

- **CI** (`.github/workflows/ci.yml`, en cada pull request y al mergear), en etapas. Cada una arranca solo si la anterior
  terminó bien:
  1. **Unitarios:** funciones sueltas, tipos y build del frontend, y `npm audit`.
  2. **Integración:** la API contra PostgreSQL 18 y las pantallas del frontend, en UTC y con la zona horaria de Córdoba, con
     cobertura mínima del 80 %.
  3. **End to end:** arma las imágenes de Docker, levanta la app entera con `compose.yaml`, le corre el mismo smoke que a
     producción y la usa desde Chrome como una persona, en tamaño compu y celular: crear la cuenta, postularse y que la ONG
     apruebe, publicar, chatear, patrocinar. Al mergear, guarda la imagen de la API en `ghcr.io`, el registro de GitHub.
     Render todavía no la usa.
  4. **Calidad:** SonarCloud con quality gate.
- **Deploy** (`deploy.yml`): al mergear, si el CI de `main` queda en verde. Dispara Render, espera a que `/health` muestre el
  commit nuevo y corre un smoke y un E2E de donación contra Mercado Pago.
- **Carga** (`load.yml`): k6, a mano.

### Subir un cambio

`main` está protegida: no se sube directo. Un cambio entra con un pull request que tenga aprobado el control **"Todo en
verde"**; no hace falta que lo apruebe otra persona. **Mergear publica en producción.**

```bash
git switch main && git pull       # partir de lo último
git switch -c mi-cambio           # una rama por tarea
# … programar y commitear …
git push -u origin mi-cambio      # GitHub ofrece el botón "Compare & pull request"
```

- Con todo en verde, el botón es **"Squash and merge"**: la rama entra en `main` como un solo commit.
- El pull request recibe un comentario con el link a las **capturas de las pantallas** con el cambio puesto.
- Si una etapa falla, se corrige en la misma rama y se vuelve a subir: las pruebas corren solas.
- Si mientras tanto entró otro cambio en `main`, el pull request ofrece "Update branch" y prueba de nuevo.

El detalle (plan de pruebas, defectos, métricas, sesión exploratoria) está en [`docs/calidad/`](docs/calidad/), y el
informe del TP de Calidad en [`docs/calidad/informe/INFORME_TP_CALIDAD.pdf`](docs/calidad/informe/INFORME_TP_CALIDAD.pdf).
Cómo correr cada suite: [`docs/calidad/COMO_CORRER_PRUEBAS.md`](docs/calidad/COMO_CORRER_PRUEBAS.md).

---

## Deploy en Render

Render lee `render.yaml` (**New → Blueprint**) y crea la API `voluntariar-api` y el sitio `voluntariar`. La base
PostgreSQL está en **Neon** (plan gratis): su cadena directa, sin pooling, va en `DATABASE_URL` del panel de la API.
La API corre `npm run db:migrate && npm start` al arrancar.

- **El auto-deploy de Render está apagado.** Despliega `deploy.yml` con los deploy hooks de los dos servicios
  (secrets `RENDER_DEPLOY_HOOK_API` y `RENDER_DEPLOY_HOOK_WEB`), y el E2E usa sus propios secrets de la cuenta de prueba.
- **Las variables secretas** (`sync: false` en `render.yaml`) se cargan en el panel de cada servicio: `DATABASE_URL`,
  `RESEND_API_KEY`, las tres `CLOUDINARY_*` y las de Mercado Pago. También van en el panel, aunque no figuran en
  `render.yaml`, `ADMIN_EMAILS` y las de push (ver la tabla de abajo).

### ⚠️ Plan gratuito de Render

- Los servicios **se duermen tras 15 minutos** sin uso; el primer pedido tarda ~1 minuto.
- La base PostgreSQL gratuita de Render vence a los 30 días: por eso la base está en Neon, cuyo plan gratis no vence.
  Neon suspende la base sin uso y la despierta con la primera conexión (unos segundos más en ese pedido).

---

## Variables de entorno

### Backend (`backend/.env`)

| Variable | Local | Producción |
|----------|-------|------------|
| `NODE_ENV` | `development` | `production` |
| `PORT` | `3001` | Automático (Render) |
| `DATABASE_URL` | vacía: usa la base de `compose.yaml` | Cadena directa de Neon, sin pooling (§310) |
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` | opcionales, para usar otro PostgreSQL | No se usan |
| `JWT_SECRET` | el de `.env.example` | **obligatorio**, largo y seguro (sin él, la API no arranca en producción) |
| `JWT_EXPIRES_IN` | `7d` | `7d` |
| `CORS_ORIGINS` | `http://localhost:5173` | URL del sitio |
| `APP_URL` | `http://localhost:5173` | URL pública del sitio (links de los emails) |
| `RESEND_API_KEY` | vacía (los emails se omiten) | API key de Resend |
| `EMAIL_FROM` | opcional | Remitente |
| `EMAIL_REDIRECT_TO` | opcional | Modo prueba: manda todos los emails a esa casilla |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | vacías (no se suben fotos ni CV: 503) | Las tres, de la cuenta de Cloudinary |
| `CLOUDINARY_FOLDER` | opcional | Carpeta base; cada tipo va a su subcarpeta (perfiles, momentos, voluntariados, cv, validaciones) |
| `MP_ACCESS_TOKEN` | opcional | Token de la aplicación de Mercado Pago. Solo consulta los pagos de donaciones viejas: las nuevas usan el de cada ONG |
| `MP_WEBHOOK_SECRET` | opcional | Clave para validar la firma de los avisos |
| `MP_TOKEN_KEY` | vacía (no se puede donar ni vincular la cuenta de una ONG: 503) | Clave (32 bytes en base64) que cifra los tokens de las ONG. **Tiene que ser la misma en Render y en el `.env` local** |
| `MP_CLIENT_ID`, `MP_CLIENT_SECRET`, `MP_OAUTH_REDIRECT_URI` | opcionales | OAuth para que cada ONG vincule su cuenta (hecho, sin probar en vivo) |
| `GOOGLE_CLIENT_ID` | opcional (sin él, no hay login con Google) | ID de cliente de OAuth de Google (no es secreto; el mismo que `VITE_GOOGLE_CLIENT_ID`) |
| `ADMIN_EMAILS` | opcional (sin ella, no hay admin) | Mails que deciden la validación de las ONG, separados por coma. Solo cuentan si entraron con Google |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | opcionales (sin las dos, no hay push) | Firman las notificaciones push. Cambiarlas obliga a activar de nuevo |
| `VAPID_SUBJECT` | opcional | Contacto que ven los servicios de push; por defecto, `APP_URL` |

### Frontend (`frontend/.env`)

| Variable | Local | Producción |
|----------|-------|------------|
| `VITE_API_URL` | `http://localhost:3001/api` | `https://voluntariar-api-lxq7.onrender.com/api` |
| `VITE_GOOGLE_CLIENT_ID` | opcional (sin él, no hay botón de Google) | El mismo ID de cliente que `GOOGLE_CLIENT_ID` |

---

## API

Cada ruta, con su autenticación, cuerpo, respuestas y errores, está en [`docs/API_CONTEXT.md`](docs/API_CONTEXT.md)
(más de 100 rutas). Acá van los grupos:

| Prefijo | Archivo | Qué hace |
|---|---|---|
| `/api/auth` | `routes/auth.js`, `routes/authGoogle.js`, `routes/authPassword.js` | Registro, login (también con Google), perfil propio, foto, borrar la cuenta, cambiar y recuperar la contraseña |
| `/api/projects` | `routes/projects.js`, `routes/projectPhoto.js` | Voluntariados: listado y búsqueda, detalle, alta y edición, foto, comentarios, reseñas, recomendaciones, KPIs |
| `/api/enrollments` | `routes/enrollments.js` | Inscripciones: postularse, cancelar, aceptar o rechazar (ONG), entrevistas y certificar horas (ONG) |
| `/api/ngos` | `routes/ngos.js` | Perfil de ONG, panel, propuestas de patrocinio |
| `/api/ngos/me/mercadopago` | `routes/mercadopago.js` | Vincular y desvincular la cuenta de Mercado Pago de la ONG |
| `/api/ngos/me/validacion` | `routes/ngoValidacion.js` | Pedir la validación de la ONG |
| `/api/admin` | `routes/admin.js` | Aprobar o rechazar validaciones (mails de `ADMIN_EMAILS`) |
| `/api/empresas` | `routes/empresas.js` | Perfil de empresa, panel |
| `/api/patrocinios` | `routes/patrocinios.js` | Acuerdo de patrocinio: puntos de cada parte, charla y aceptación por versión |
| `/api/equipo` | `routes/ngoTeam.js` | Equipo de la ONG: invitar, aceptar, roles y panel del miembro |
| `/api/empleados` | `routes/companyEmployees.js` | Empleados de la empresa: invitar, aceptar, cargo y horas |
| `/api/voluntarios` | `routes/voluntarios.js` | Perfil de voluntario, habilidades, CV |
| `/api/follows` | `routes/follows.js` | Seguir ONG, voluntariados y voluntarios; el Inicio |
| `/api/posts` | `routes/posts.js` | Momentos: publicar fotos, "me gusta", moderación |
| `/api/messages` | `routes/messages.js` | Chat (REST); los mensajes nuevos llegan por WebSocket en `/ws` |
| `/api/notifications` | `routes/notifications.js` | Notificaciones y no leídas |
| `/api/push` | `routes/push.js` | Dispositivos con notificaciones push |
| `/api/donaciones` | `routes/donaciones.js` | Donar con Mercado Pago, la vuelta del pago y el aviso (webhook) |
| `/api/faqs` | `routes/faqs.js` | El Asistente de preguntas frecuentes |
| `/api/categorias`, `/api/roles`, `/api/habilidades`, `/api/stats` | `src/index.js` | Catálogos y cifras de la portada |
| `/health` | `src/index.js` | Estado y commit desplegado (`?db=1`: también la base) |

---

## Base de datos

Las tablas las crea `scripts/migrate.js`, que también agrega columnas e índices y actualiza los datos base sin borrar
nada. Detalle de cada tabla y columna: [`docs/DATABASE_CONTEXT.md`](docs/DATABASE_CONTEXT.md).

| Grupo | Tablas |
|---|---|
| Usuarios y perfiles | `users`, `voluntarios`, `ngos`, `empresas`, `ngo_miembros`, `empresa_voluntarios`, `ngo_validaciones`, `empleados` (sin uso), `account_deletion_tokens`, `password_reset_tokens` |
| Catálogos | `categorias`, `habilidades`, `roles`, `faqs` |
| Voluntariados | `projects`, `requisitos`, `kpis`, `project_destinos`, `enrollments`, `comments`, `ratings`, `reuniones` |
| Plata | `donaciones`, `ngo_cuentas_mp`, `mp_oauth_states` |
| Patrocinio | `empresa_voluntariados`, `patrocinio_puntos`, `patrocinio_mensajes`, `patrocinio_cambios`, `patrocinio_aceptaciones`, `patrocinio_retiros` |
| Social | `posts`, `post_media`, `post_likes`, `messages`, `notifications`, `push_subscriptions` |
| Relaciones N:M | `ngo_categorias`, `empresa_categorias`, `project_categorias`, `project_roles`, `voluntario_habilidades`, `ngo_follows`, `project_follows`, `volunteer_follows` |

---

## Validaciones

Todo lo que llega del cliente se valida **en el servidor**: primero el tipo, después los límites, y el error vuelve
como `400` con un mensaje en español. El frontend repite algunas reglas para avisar antes de enviar, pero no reemplaza
al backend. Las principales:

| Campo | Regla |
|-------|-------|
| Email | Formato `algo@dominio.xx`, hasta 254 caracteres (el tope va antes del regex) |
| Contraseña | De 8 caracteres a 72 bytes (límite de bcrypt), con una mayúscula y un número |
| Nombre y apellido | Solo letras y espacios, al menos 2 caracteres |
| Monto de una donación | Pesos enteros, de $100 a $500.000 |
| Fotos y PDF | El tipo se lee de los primeros bytes (JPEG, PNG o WebP; PDF), no del que declara el navegador. Hasta 8.000.000 bytes por foto y 5 MB por PDF (el CV y los de la validación) |
| Cupos, horas por semana, reseñas | Enteros estrictos (`"3.7"` o `"1e21"` se rechazan) |
| Horas que certifica la ONG | De 0 a 10.000, con decimales |
| Comentarios y publicaciones | Palabras no permitidas, por palabra completa y sin distinguir acentos |
| Rol, estados, montos | También con `CHECK` en la base |

Con el código de cada regla y sus tests: sección 5 del [informe del TP](docs/calidad/informe/INFORME_TP_CALIDAD.pdf).

---

## Documentación

El índice de toda la documentación, con qué es vigente y qué es histórico, está en [`docs/README.md`](docs/README.md).
Para trabajar en el código, empezar por [`CLAUDE.md`](CLAUDE.md) y [`docs/AI_RULES.md`](docs/AI_RULES.md).

---

## Licencia

Proyecto académico — Universidad Católica de Córdoba
