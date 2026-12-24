# API_CONTEXT.md — API REST de Sumate

> Base: `http://localhost:3001/api` (local) · `https://voluntariar-api-lxq7.onrender.com/api` (prod; `VITE_API_URL`).
> JSON siempre. Errores: `{ "error": "mensaje en español" }` con su código. "Auth" = `Authorization: Bearer <jwt>`;
> "opcional" = funciona sin token y personaliza con uno válido. Describe el estado actual; la versión larga del 30/10/2026, con la
> historia de cada endpoint, está en `archivo/contexto-2026-10-30/API_CONTEXT.md`.

**Convenciones comunes**
- **Altas:** id con `crypto.randomUUID()`, insertar y releer por id (regla 23).
- **Respuestas:** pasan por las listas blancas `fmt`/`fmtNgo`/`fmtEmpresa` (regla 8).
- **Cuerpo:** solo JSON, de hasta 100 KB (**413**); los archivos van por multipart, con su propio límite.
- **Carácter nulo** (U+0000, `%00`): Postgres no lo acepta. En la dirección o en el JSON de cualquier ruta, y en los campos de `POST /api/posts` → **400** "Hay un carácter que no se puede guardar. Borralo y probá de nuevo." (`middleware/nullChar.js`). Medio emoji (un sustituto UTF-16 suelto) en el JSON, lo mismo.
- **Textos libres:** `checkText` (`lib/inputs.js`). Si no es texto → 400 "<Campo> tiene que ser un texto"; si se pasa del largo → 400 "<Campo> puede tener hasta N caracteres".
- **Números:** en el body, un número o un texto de número (`toNumber`, `lib/inputs.js`); otra cosa (`true`, `[5]`, un objeto) → 400 con el texto del campo. Un `limit` o un `offset` que no es un entero válido vale lo de siempre (`clampInt`).
- **Límites de frecuencia:** en memoria y por proceso (`lib/rateLimit.js`); responden **429** con `Retry-After`. Valen también para pedidos simultáneos: cada intento se cuenta antes de mirar la base y, donde solo cuentan los fallidos, se descuenta si salió bien. Los que son por IP usan `lib/clientIp.js`.
- **Fotos:** JPEG, PNG o WebP de hasta 8.000.000 bytes, validadas por la cabecera real.
- **CORS:** solo desde los orígenes de `CORS_ORIGINS` (fuera de producción, cualquiera). El permiso previo (`OPTIONS`) vale 2 horas (`maxAge`): el navegador lo pide una vez por dirección.
- **Orden de rutas:** en `projects.js`, toda ruta sin parámetro (como `/recommended`) va antes de `/:id`.

## Índice

| Método | Ruta | Auth | Quién |
|---|---|---|---|
| GET | `/health`, `/api/categorias`, `/api/roles`, `/api/habilidades`, `/api/stats` | No | — |
| POST | `/api/auth/register`, `/api/auth/login` | No | — |
| POST | `/api/auth/google`, `/api/auth/google/register` | No (ID token de Google) | — |
| GET, PUT | `/api/auth/me` | Sí | cualquiera |
| PUT | `/api/auth/me/photo`, `/api/auth/me/password` | Sí | cualquiera |
| POST | `/api/auth/me/delete-request` | Sí | cualquiera |
| POST | `/api/auth/delete-account`, `/forgot-password`, `/reset-password` | No (código del email) | — |
| GET | `/api/projects`, `/api/projects/:id` | Opcional | — |
| GET | `/api/projects/recommended` | Sí | volunteer |
| POST | `/api/projects` | Sí | ngo |
| PUT, DELETE | `/api/projects/:id` · PUT `/:id/photo` | Sí | ngo dueña |
| POST | `/api/projects/:id/slots` ("Sumar un cupo") | Sí | ngo dueña o coordinación |
| POST | `/api/projects/:id/comments`, `/:id/ratings` | Sí | cualquiera (ratings: con inscripción aprobada) |
| GET | `/api/projects/:id/kpis` | No | — |
| POST · PUT, DELETE | `/api/projects/:id/kpis` · `/:id/kpis/:kpiId` | Sí | ngo dueña |
| POST | `/api/enrollments` | Sí | volunteer |
| GET | `/api/enrollments/my` | Sí | cualquiera |
| GET | `/api/enrollments/project/:projectId` | Sí | ngo dueña o coordinación |
| GET | `/api/enrollments/pending-count` | Sí | ngo |
| GET · POST | `/api/enrollments/ngo[?ngo_id=]` · `/api/enrollments/bulk` | Sí | ngo dueña o coordinación |
| PATCH | `/api/enrollments/:id`, `/:id/horas`, `/:id/role` · POST, PATCH `/:id/entrevista` | Sí | ngo dueña o coordinación |
| DELETE | `/api/enrollments/:id` | Sí | el voluntario |
| GET | `/api/ngos`, `/api/ngos/:id`, `/api/ngos/:id/projects` | No | — |
| GET, PUT | `/api/ngos/me` | Sí | ngo |
| GET | `/api/ngos/:id/dashboard` | Sí | ngo dueña |
| GET · PATCH | `/api/ngos/me/patrocinios` · `/me/patrocinios/:empresaId/:projectId` | Sí | ngo |
| GET, DELETE | `/api/ngos/me/mercadopago` (+ POST `/connect`, `/callback`) | Sí | ngo |
| GET, POST · GET | `/api/ngos/me/validacion` · `/me/validacion/documento/:tipo` | Sí | ngo |
| GET · GET · POST | `/api/admin/validaciones` · `/:id/documento/:tipo` · `/:id/aprobar`, `/:id/rechazar` | Sí | mail en `ADMIN_EMAILS` y sesión iniciada con Google |
| GET | `/api/empresas`, `/api/empresas/:id` | No | — |
| GET, PUT · GET | `/api/empresas/me` · `/me/dashboard` | Sí | company |
| GET, POST · DELETE | `/api/empresas/me/patrocinios` · `/me/patrocinios/:projectId` | Sí | company |
| GET | `/api/patrocinios/:empresaId/:projectId`, `…/historial` | Sí | una de las partes |
| POST | `…/cambios`, `…/aceptar`, `…/rechazar`, `…/mensajes` | Sí | una de las partes |
| GET, POST · PATCH, DELETE | `/api/equipo/miembros` · `/miembros/:id` | Sí | ngo |
| GET · POST · DELETE | `/api/equipo/mias` · `/mias/:ngoId/aceptar` · `/mias/:ngoId` | Sí | volunteer |
| GET, POST · PATCH, DELETE | `/api/empleados` · `/:id` | Sí | company |
| GET · POST · DELETE | `/api/empleados/mias` · `/mias/:empresaId/aceptar` · `/mias/:empresaId` | Sí | volunteer |
| GET | `/api/equipo/:ngoId/panel` | Sí | miembro activo |
| GET, PUT | `/api/voluntarios/me/habilidades` | Sí | volunteer |
| PUT, DELETE | `/api/voluntarios/me/cv` | Sí | volunteer |
| GET | `/api/voluntarios/:userId/cv` | Sí | el dueño, o su ONG/coordinación con postulación pendiente o aprobada |
| GET | `/api/voluntarios/:userId` | No | — |
| POST, DELETE | `/api/follows/ngo/:ngoId`, `/project/:projectId`, `/volunteer/:userId` | Sí | volunteer |
| GET | `/api/follows/ngo`, `/project`, `/volunteer/following`, `/volunteer/followers`, `/feed` | Sí | volunteer |
| GET | `/api/follows/ngo/:ngoId/status`, `/project/:projectId/status`, `/volunteer/:userId/status` | Opcional (sin sesión, `{ following: false }`) | — |
| GET | `/api/follows/volunteer/:userId/followers`, `/volunteer/:userId/following` | No | — |
| GET · POST | `/api/posts/eligible-projects` · `/api/posts` | Sí | volunteer, ngo (y su equipo) |
| GET | `/api/posts`, `/api/posts/:id` | Opcional | — |
| POST, DELETE · DELETE | `/api/posts/:id/like` · `/api/posts/:id` | Sí | cualquiera · autor u ONG dueña |
| GET, POST | `/api/faqs` · `/api/faqs/ask` | Opcional | — |
| GET, POST · PATCH | `/api/messages/conversations`, `/thread/:userId`, `/api/messages` · `/thread/:userId/read` | Sí | cualquiera |
| WS | `/ws?token=<jwt>` | JWT | cualquiera |
| GET · PATCH | `/api/notifications` · `/:id/read`, `/read-all` | Sí | el dueño |
| GET · POST, DELETE | `/api/push/key` · `/api/push/subscriptions` | No · Sí | — · el dueño |
| POST | `/api/donaciones` | Sí | volunteer, company |
| POST | `/api/donaciones/webhook` | Firma de Mercado Pago | — |
| GET | `/api/donaciones/:id` | Sí | quien donó |

---

## Auth (`routes/auth.js` y `routes/authPassword.js`)

**Sesiones cerradas** (`lib/sessions.js`, §358): `users.sesiones_desde` marca desde cuándo valen los tokens de la cuenta (el token lleva `iat_ms`). Uno anterior da 401 "Tu sesión se cerró. Volvé a ingresar." en todo endpoint con sesión (sin token, "Iniciá sesión para seguir."; con uno vencido o inválido, "Tu sesión venció. Volvé a ingresar."); con `optionalAuth`, cuenta como sin sesión; en el WebSocket, cierre `4001`. Se cierran al vincular Google a una cuenta con contraseña, al cambiar la contraseña, al recuperarla y al borrar la cuenta (sin cuenta no hay sesión). También queda afuera quien estaba entrando con la contraseña de antes: su token vale desde que la leyó, y `closeSessions` vuelve a poner la hora con la nueva ya guardada.

**Validaciones comunes** (`lib/authCommon.js`, iguales en `AuthModal.tsx`):
- `validateName`: letras y espacios, de 2 a 50.
- `validateEmail`: hasta 254 caracteres, con un regex lineal.
- `validatePassword`: mínimo 8 caracteres, con una mayúscula y un número, y hasta **72 bytes UTF-8** (la ñ ocupa 2 y un emoji 4) → 400 "Máximo 72 caracteres (los acentos, la ñ y los emojis cuentan como más de uno)".

### `POST /register`
- **Body:** `{ name, email, password, role?, apellido? }`.
  - `role` es `volunteer` (por defecto), `ngo` o `company`; otro valor → 400 "Rol inválido".
  - `apellido` es opcional (hasta 50, misma regla que el nombre). Si falta, se toma del nombre completo. Solo se guarda en `voluntarios`.
- Crea `users` y el perfil del rol **en una transacción**.
- **Respuesta 201:** `{ message, token, user }`. `user` es el mismo que en `GET /me`, acá y en todo lo que devuelve la cuenta (ingreso, Google, `PUT /me`, foto): la app se queda con el último que recibe.
- **Errores:** 400 validación · 409 "Ya existe una cuenta con ese email" (también si llegan dos a la vez, por el UNIQUE) · 429 pasados 20 registros por IP por hora (cuentan todos los intentos).

### `POST /login`
- **Body:** `{ email, password }` → **200** `{ message, token, user }`.
- **Errores:** 400 si faltan datos · 401 "Email o contraseña incorrectos", igual exista o no el email y con el mismo trabajo (compara contra un hash fijo).
- **Límite:** cuentan solo los 401: 10 por email+IP y 50 por IP cada 15 minutos → 429. Un login correcto limpia el contador.
- El tope de 72 bytes solo se aplica al registrarse.

### `GET /me`
- **200:** `{ user, profile, is_admin }`. `is_admin`: el mail actual está en `ADMIN_EMAILS` y la sesión empezó con Google (token con `via: 'google'`) (solo muestra el panel; cada endpoint de admin lo vuelve a controlar).
  - `user`: `id, name, email, role, avatar, bio, location, created_at`.
  - `profile`: la fila del rol, con una lista blanca de columnas en español. El voluntario lleva `has_cv` en vez de `cv_url`. Es `null` si no hay fila.
- **Errores:** 401 (también si la cuenta ya no existe).

### `PUT /me`
- **Body:** `{ name?, bio? (≤ 500), location? (≤ 150), avatar? (≤ 1000) }`, parcial. Solo toca `users`.
- Si `avatar` reemplaza una foto subida, el archivo anterior se borra de Cloudinary, y el logo de la ONG o de la empresa que lo mostraba pasa a ser la foto nueva.
- **200:** `{ user }` · 400 · 404.

### `PUT /me/photo`
- Multipart, con un archivo en el campo `photo`. El cliente no fija `Content-Type`.
- Guarda la miniatura de 480 px en `users.avatar`. Si es ONG o empresa, también en su `foto_perfil` (`logo`), en la misma transacción.
- **200:** `{ user }`.
- **Errores, en orden:** 401 · 429 (10 por hora) · 503 sin Cloudinary · 400 tipo, "Elegí una foto" o "El archivo no es una imagen válida (JPEG, PNG o WebP)" · 413 · 404 sin perfil · 502 si falla Cloudinary · 500 si falla la base (y se borra lo subido).
- Después borra de Cloudinary la foto subida que se reemplaza, por el id guardado al subirla y nunca por la URL. Si no se puede, solo queda en el log.

### `PUT /me/password`
- **Body:** `{ current_password, new_password }`.
- **Errores:**
  - 400 "La contraseña actual no es correcta": es 400 y no 401, para que el frontend no cierre la sesión.
  - 400 si la nueva no cumple las reglas, o "La nueva contraseña tiene que ser distinta de la actual".
  - 429 tras 5 intentos fallidos en 15 minutos por usuario.
- **200:** `{ message: "Contraseña actualizada", token }`. Cierra las demás sesiones (§358): esta sigue con el `token` nuevo, que conserva `via: 'google'` si la sesión era de Google. Después avisa por mail ("Tu contraseña de Sumate cambió").

### Borrar la cuenta
- **`POST /me/delete-request`** (con sesión): manda el link `APP_URL/cuenta/borrar?token=…`, que vence en 1 hora y es de un solo uso. Se guarda solo el sha256 y un pedido nuevo invalida el anterior.
  - **200:** `{ sent: true }`.
  - **Errores:** 429 (más de 3 por hora) · 503 sin Resend · 502 si falla el mail. En los dos últimos casos no queda ningún link.
- **`POST /delete-account`** (sin sesión): body `{ token }`.
  - En una transacción toma sus postulaciones, corrige los contadores (seguidores y `cupos_ocupados`, un lugar por cada aprobada) y borra el usuario. El resto cae en cascada, también las postulaciones y sus entrevistas, menos sus donaciones, que quedan sin la persona (`user_id` NULL). Bloquea en el mismo orden que una decisión de la ONG (la postulación, el voluntariado y después la entrevista), también cuando la que se borra es la ONG: si coinciden, una espera a la otra. Lo mismo un pago que se acredita o se revierte, y lo que se haga en un acuerdo de patrocinio. Dos borrados van de a uno (`takeTurn`).
  - En la misma transacción se van los avisos de otra gente que la nombran, los que llevan su id en `data` (`user_id` o `follower_id`): se postuló, entró o salió del equipo o de la empresa, empezó a seguir a alguien. El de una baja (`enrollment_cancelled`) queda, porque dice que hay un lugar libre: "Una persona se dio de baja", sin el id.
  - Después del COMMIT avisa a quienes contaban con esa cuenta, según lo que quedó en esa transacción (si un aviso falla, la respuesta no cambia):
    - **Una persona:** a la dueña de la ONG, por cada voluntariado `active` donde estaba aprobada (`enrollment_cancelled`, con `data: { project_id }`). No dice quién era. Por una pendiente, nada.
    - **Una ONG:** a las personas aprobadas y pendientes de sus voluntariados `active` (`project_cancelled` con `data: {}`, porque el voluntariado ya no existe) y un mail a las aprobadas, de a uno y sin que la respuesta los espere.
  - Corta su WebSocket y borra en Cloudinary el CV, su foto de perfil, los Momentos y, si es ONG, las fotos de sus voluntariados y los documentos de su validación.
  - **200:** `{ deleted: true }`.
  - **Errores:** 400 "El link no es válido o ya se usó…" · 400 "El link venció…" · 500 sin borrar nada (el link sirve para reintentar).

### Login con Google (`routes/authGoogle.js`)
- Las dos rutas reciben `credential`, el ID token del botón de Google. `lib/googleAuth.js` lo verifica con `google-auth-library`: firma, emisor, vencimiento y audiencia igual a `GOOGLE_CLIENT_ID`.
- **Comunes:** 503 "El inicio de sesión con Google no está disponible" sin `GOOGLE_CLIENT_ID` · 401 "No pudimos verificar tu cuenta de Google. Probá de nuevo." · 403 "Tu mail de Google no está verificado" · 429 con más de 60 pedidos por IP en 15 minutos.
- **`POST /google`** `{ credential }`:
  - Cuenta con ese `google_sub` → 200 `{ message, token, user }` (igual que `/login`).
  - Si no, cuenta con ese mail → se vincula con compare-and-swap (`WHERE google_sub IS NULL`) y entra. Al vincularse, la contraseña anterior deja de servir y se cierran las sesiones abiertas (§358): el registro con contraseña no verifica el mail y podía haberlo hecho otra persona. Para tener contraseña otra vez: "¿Olvidaste tu contraseña?". Si ya estaba vinculada a otra cuenta de Google → 409 "Esa cuenta ya está vinculada a otra cuenta de Google".
  - Sin cuenta → 200 `{ needs_registration: true, profile: { email, name, given_name, family_name } }`. No crea nada.
- **`POST /google/register`** `{ credential, role, name, apellido? }`: las validaciones del registro (`lib/accounts.js`, compartido con `/register`).
  - **201** `{ message, token, user }`. La cuenta queda con `google_sub` y una contraseña no usable (hash de 32 bytes al azar). Si quiere una, usa "¿Olvidaste tu contraseña?".
  - **Errores:** 400 (nombre, apellido o rol) · 409 "Ya existe una cuenta con ese email" (hay que entrar con `/google`) · 409 "Esa cuenta ya está vinculada…".

### "¿Olvidaste tu contraseña?"
- **`POST /forgot-password`** `{ email }`:
  - **Siempre 200** `{ sent: true }` con un email válido, exista o no la cuenta. El código y el envío se hacen después de responder.
  - El link es `APP_URL/restablecer?token=…`: vence en 1 hora y es de un solo uso (`password_reset_tokens`).
  - **Errores:** 400 "Email inválido" · 503 sin Resend · 429 con más de 3 pedidos por email por hora o 20 por IP.
- **`POST /reset-password`** `{ token, new_password }`:
  - Valida la contraseña **antes** de gastar el código.
  - Consume el código con compare-and-swap y borra los demás del usuario: varios pedidos a la vez cambian la contraseña una sola vez.
  - **200:** `{ message: "Contraseña actualizada" }`. No inicia sesión, cierra las abiertas (§358) y avisa por mail.
  - **Errores:** 400 por link inválido, usado o vencido, o por las reglas de la contraseña.

---

## Projects (`routes/projects.js`, `routes/projectPhoto.js`)

### `GET /api/projects` — opcional
- **Query:** `search`, `type` (`fugaz`/`sostenido`; `Todos` = sin filtro), `category` (nombre), `status`, `modality`/`modalidad`, `sort` (`featured` por defecto, `rating` o `recent`), `limit` (20 por defecto, de 1 a **500**) y `offset`.
  - Sin `status`, trae todos menos `cancelled`.
  - `search` busca en título, descripción, ONG, categoría y ubicación, con `ILIKE`: no distingue mayúsculas, pero sí tildes. Repetido (llega como lista) → 400.
  - `modality=remoto` incluye las ubicaciones "remoto" y "virtual".
- El orden termina en `p.id`, así que las páginas son deterministas.
- Roles y requisitos salen en la misma consulta, con `json_agg`, y con la misma forma que en el detalle (`projects-list-shape.test.js`). Van como subconsultas y no con `JOIN`: así la base los busca solo para los de la página (`projects-pagination.test.js`).
- **200:** `{ projects }`, sin total. Cada uno pasa por `fmt`, con `ngo_name`, `ngo_logo`, `ngo_followers`, `avg_rating`, `ratings_count`, `latitude`, `longitude`, `modality` e `image_position`. No cambia con la sesión.

### `GET /api/projects/recommended` — volunteer
- **Query:** `limit` (10 por defecto, de 1 a 30).
- **9 señales** (`lib/recommender.js`, funciones puras):
  1. categoría del historial (aprobada ×2, otra postulación ×1, seguido +1);
  2. habilidades contra roles ("Busca tus habilidades: A, B", en orden alfabético);
  3. ONG seguida;
  4. cercanía o modalidad remota;
  5. últimos cupos;
  6. novedad;
  7. rating;
  8. popularidad;
  9. contactos seguidos que participan.
- **Arranque en frío** (sin historial, follows ni habilidades que coincidan): cupos ×2, novedad ×2 y rating ×3. Un proyecto sin motivos lleva "🌟 Destacado".
- **Universo y orden:** hasta 500 candidatos (activos, con cupo y sin postulación propia). Van adelante a lo sumo 2 de la misma ONG (`MAX_PER_NGO`). Toda habilidad del catálogo tiene su rol en `SKILL_TO_ROLE`, y un test lo controla.
- **200:** `{ recommendations, based_on_history, is_cold_start }`. Cada proyecto suma `recommendation_score`, `recommendation_reasons[]` y `recommendation_tags[]`.

### `GET /api/projects/:id` — opcional
- **200:** `{ project }` con roles, requisitos, categoría y lo siguiente:
  - `comments`: del más nuevo al más viejo.
  - `ratings`: `{ id, project_id, user_id, rating, comment, created_at, user_name, user_avatar }`, ordenadas `created_at DESC, id`.
  - `kpis` y el promedio.
  - `my_enrollment`: con los nombres crudos (`status`, `mensaje`, `horas_realizadas`…) más `role_id` y `role_name`, o `null`.
  - `roles: [{ id, name, slots, filled }]` (§360): cada rol con sus lugares y sus aprobados. También en el alta y la edición; las listas no lo traen (tienen `roles_needed`, solo los nombres).
  - `accepts_when_full` (§360, también en las listas): si la ONG recibe postulaciones aunque esté completo.
  - `can_manage`: si quien pide es la ONG dueña.
  - `my_sponsorship: { company_id, status } | null`: la propuesta o el acuerdo de la empresa que pide. `null` para cualquier otro: una propuesta pendiente o rechazada la ven solo sus partes.
  - `accepts_donations`: si la ONG recibe donaciones (tiene Mercado Pago activo). También en los listados que traen `ngo_verified`.
  - `sponsors: [{ id, name, logo }]`: solo los acuerdos aceptados, sin puntos ni montos.
  - `money_uses: [{ concept, amount }]` (§359): a qué se destina el dinero, en el orden en que lo cargó la ONG (`project_destinos`, columnas elegidas). `amount` es un número. `[]` si no cargó nada. Solo sale acá.
- **Errores:** 404. Los cancelados se abren igual.

### `POST /api/projects` — ngo
- **Body (en inglés):** `{ title, description, full_description?, image?, image_position?, category?, location, type?, duration?, hours_per_week?, volunteers_needed, funding_goal?, cost_per_person?, modality?|modalidad?, latitude?|latitud?, longitude?|longitud?, roles_needed?: (string | { name, slots })[], accepts_when_full?: boolean, requirements?: string[], money_uses?: [{ concept, amount }], start_date?, end_date?, start_time?, end_time? }`.
- **Validación** (todo antes de crear nada → 400):
  - **Textos:** título de 3 a 80 · descripción de 10 a 1000 · `full_description` ≤ 5000 · `location` obligatoria, ≤ 150 · `duration` ≤ 100, obligatoria si es `fugaz` · `image` ≤ 1000.
  - **Tipo y modalidad:** `type` es `fugaz` (por defecto) o `sostenido`. `modality` es `presencial`, `remoto` o `hibrido`; si falta, se deduce de la ubicación.
  - **Números:** `volunteers_needed` de 1 a 100000 y `hours_per_week` de 1 a 168 (obligatorio si es `sostenido`), los dos **enteros estrictos** (`toStrictInt`). Los montos (`moneyError`) son 0 o de 0,01 a 1.000.000.000 (vacío = 0): "<Campo> tiene que ser un número mayor o igual a 0" o "<Campo> puede ser hasta 1.000.000.000".
  - **Coordenadas:** latitud de −90 a 90 y longitud de −180 a 180 (vacío = sin coordenadas); las columnas son REAL y no aceptan `1e-50`.
  - **Listas:** `roles_needed` y `requirements` son arrays, hasta 20 cada uno (rol de 2 a 40, requisito de 3 a 100), recortados y sin repetidos.
  - **Cupos por rol** (§360, `cleanRoleList`): cada rol es un texto (1 lugar) o `{ name, slots }` con `slots` entero de 1 a 100000 ("Los lugares de cada rol tienen que ser un número entero entre 1 y 100000"). Un nombre repetido cuenta una vez, con los lugares del primero. **Con roles, `cupos` es la suma de sus lugares** y `volunteers_needed` no se mira. `accepts_when_full` es `true` o `false` (por defecto `false`).
  - **A qué se destina el dinero** (§359, `parseMoneyUses`): `money_uses` es opcional (ausente o `null` = sin destinos); si viene, es una lista de hasta 10 `{ concept, amount }`. `concept` es texto de 2 a 80 caracteres (recortado); `amount` es un número, o texto de número, **de 0,01 a 1.000.000.000**. Se permiten conceptos repetidos y no se compara con la meta. Errores: "A qué se destina el dinero: tiene que ser una lista", "… máximo 10 destinos", "Cada destino del dinero tiene que tener un concepto de entre 2 y 80 caracteres", "El monto de cada destino del dinero tiene que ser un número mayor a 0", "El monto de cada destino del dinero puede ser hasta 1.000.000.000".
  - **Otros:** `category` ≤ 60; `image_position` es `top`, `center` (por defecto) o `bottom`.
  - **Cuándo** (§315), todo opcional (`null` o `''` = sin dato): `start_date`/`end_date` son fechas `AAAA-MM-DD` que existen; `start_time`/`end_time` son `HH:MM` (hora de Argentina). La fecha de fin y las horas necesitan fecha de inicio; la hora de fin, hora de inicio; el fin no es anterior al inicio; en un mismo día, la hora de fin es posterior.
  - Las respuestas de un proyecto (`fmt`) traen `start_date`, `end_date`, `start_time` y `end_time` (o `null`), y `GET /enrollments/my` también.
- **Efecto:** en una transacción, el proyecto, la categoría y los roles (que se crean en el catálogo si no existen), los requisitos y los destinos del dinero. No pasa por `hasBadWord`.
- **201:** `{ project }`, con lo que quedó guardado.
- **Errores:** 400 · 404 sin perfil de ONG.

### `PUT /api/projects/:id` — ngo dueña
- **Parcial:** un campo que no viene conserva su valor. `null` o `''` borra los opcionales; en los montos, los deja en 0.
- Valida el resultado combinado como el alta, también las fechas y horas (lo que viene + lo que ya estaba). `status` es `active`, `completed` o `cancelled`. `roles_needed`, `requirements`, `category` y `money_uses` (§359, con las reglas del alta; `null` o `[]` la vacían), si vienen, **reemplazan** a los actuales, en la misma transacción que el `UPDATE`: si la capacidad se rechaza, tampoco cambian.
- **Roles (§360):** si vienen, reemplazan a los actuales y el total pasa a ser la suma de sus lugares. Ningún rol puede quedar con menos lugares que aprobados con ese rol → 400 "No podés bajar los lugares de "X" a N: ya hay M aprobados con ese rol." (ROLLBACK de todo). Las postulaciones de un rol que se sacó no se reescriben: se leen sin rol. Con roles guardados y sin `roles_needed` en el body, mandar `volunteers_needed` da 400 ("Con roles, el cupo total es la suma…"). `accepts_when_full`, si viene, `true` o `false`.
- **Capacidad:** si `volunteers_needed` falta o es `null`, se conserva. No se puede bajar de los aprobados → 400 "No podés bajar la capacidad a N: ya hay M voluntarios aprobados.". La condición va en el propio `UPDATE` (`AND cupos_ocupados <= $n`).
- **A la vez que otro cambio:** lee la fila con `FOR UPDATE` y arma y valida todo con ella tomada. Un cupo que se suma, una aprobación, una cancelación u otra edición no se pisan.
- **Cancelar** (pasar a `cancelled` desde otro estado; pedirlo de nuevo no repite nada) cancela, en la misma transacción, sus entrevistas programadas. Después del COMMIT avisa a las personas con postulación `approved` o `pending` (`project_cancelled`, con `data: { project_id, ngo_id }` y un texto para cada caso) y manda un mail a las aprobadas, de a uno (`sendSpaced`) y sin que la respuesta los espere. Mientras está cancelado no se acepta gente ni se programan entrevistas (409).
- **Volver a activar** (de `cancelled` a `active`) avisa a las que siguen aprobadas o pendientes (`project_reactivated`), con mail a las aprobadas. Las entrevistas no vuelven.
- **Finalizar** (pasar a `completed` desde otro estado; pedirlo de nuevo, o varias veces a la vez, no repite nada) avisa a cada persona aprobada que terminó y que ya tiene su certificado: `project_completed`, con `data: { project_id, ngo_id, enrollment_id }` para llevarla a `/certificado/:enrollmentId`. Sin mail. Si se vuelve a activar y se finaliza otra vez, avisa otra vez.
- **Quién lo usa:** la edición (`CreateVoluntariado`, que manda solo lo que cambió) y el estado del panel (`{ status }` para finalizar, cancelar o volver a activar).
- **200:** `{ project }` releído.
- **Errores:** 400 · 404 si no existe o no es suyo.

### `POST /api/projects/:id/slots` — ngo dueña o coordinación (§360)
- "Sumar un cupo" desde Postulaciones. **Body:** `{ role_id? }`. +1 a `cupos` y, con `role_id`, +1 a ese rol; si el voluntariado tiene roles, `role_id` es obligatorio (el total es la suma).
- Los dos `UPDATE` son atómicos (`n = n + 1`), en una transacción, el del proyecto primero (toma su fila).
- **200:** `{ project }` con la forma de `projects` de `GET /enrollments/ngo`.
- **Errores:** 400 "Ese rol no es de este voluntariado" / "Elegí a qué rol sumarle el cupo" / "Los cupos pueden ser hasta 100000" · 404 sin permiso.

### `PUT /api/projects/:id/photo` — ngo dueña
- Multipart, campo `photo` (`lib/photoUpload.js`).
- **Orden:** sesión → 429 (20 por hora por ONG) → 503 sin Cloudinary → 400 "Elegí una foto" / 413 → cabecera real (400) → propiedad (404 sin subir nada) → subida (502) → transacción (500, y borra lo subido).
- Guarda la versión ancha (1080 px) en `foto_perfil` (`image`) y el id en `foto_provider_id`, que no sale en la API. La foto anterior se borra después del COMMIT.
- **200:** `{ project }`.

### `DELETE /api/projects/:id` — ngo dueña
- Borra en cascada.
- Después borra en Cloudinary la foto y las de sus Momentos (`Promise.allSettled`). Un fallo de Cloudinary solo queda en el log.
- **200:** `{ message: 'Proyecto eliminado' }` · 404.

### `POST /api/projects/:id/comments` — cualquiera
- **Body:** `{ comment }`: texto ≤ 1000 y, recortado, de al menos 3 caracteres ("Comentario muy corto"). Pasa por `hasBadWord` (400).
- **201:** `{ comment }` con `user_name` (de una ONG o una empresa, el de su perfil), `user_avatar` e `is_participant` (1/0). En `api.ts` se tipa `AppComment`, no `Comment`.
- **Errores:** 400 · 404 si el proyecto no existe · 429 pasados 30 comentarios en 10 minutos por cuenta.

### `POST /api/projects/:id/ratings` — con inscripción aprobada
- **Body:** `{ rating, comment? }`. `rating` es un entero de 1 a 5 (acepta `"4"`); `comment` ≤ 1000 y pasa por `hasBadWord`.
- Sin inscripción aprobada → 403.
- Es un upsert atómico (`ON CONFLICT (user_id, project_id) DO UPDATE`) que conserva `id` y `created_at`.
- **200:** `{ message: 'Calificación guardada' }`.

### KPIs — ngo dueña (el GET es público)
- **`GET /:id/kpis`** → `{ kpis }`.
- **`POST /:id/kpis`** `{ nombre, descripcion?, valor?, tipo_valor?, unidad?, fecha? }` (`validateKpi`):
  - `nombre` obligatorio, ≤ 120; `descripcion` ≤ 500; `unidad` ≤ 40;
  - `tipo_valor` es `numero` (por defecto), `porcentaje` o `booleano`;
  - `valor` es un número que entre en la columna (REAL: ni `1e39` ni `1e-50`) o vacío; `fecha` es una fecha `YYYY-MM-DD` que exista.
  - **201:** `{ kpi }`.
- **`PUT /:id/kpis/:kpiId`:** **no es parcial**: pisa todo con el body y vacía lo que no viene, también `tipo_valor` (acá no tiene valor por defecto). **200:** `{ kpi }`.
- **`DELETE /:id/kpis/:kpiId`** → `{ message: "KPI eliminado" }`.
- **Errores:** 403 si el proyecto no es suyo ("Sin permiso sobre este proyecto" al crear, "Sin permiso" al editar o borrar); 404 si el KPI no es de ese proyecto.

---

## Enrollments (`routes/enrollments.js`)

**Equipo:** las rutas de la ONG preguntan a `managedNgoOfEnrollment`, que responde por el dueño o la coordinación activa. Cualquier otro voluntario recibe 404; una empresa, 403 por rol. Quien coordina y además se postuló tampoco resuelve la suya (404; en el lote, `not_found`): la resuelve otra persona de la ONG.

### `POST /api/enrollments` — volunteer
- **Body:** `{ project_id, message?, phone?, role_id? }`.
  - `message` es un texto de hasta 1000 letras.
  - `role_id` (§360) es un rol del voluntariado; ausente o `null` = "Donde haga falta". Otro → 400 "Ese rol no es de este voluntariado".
  - `phone` es opcional: dígitos, espacios, guiones, paréntesis y un `+` inicial, con 6 a 15 dígitos y hasta 25 caracteres (`parsePhone`). Si no cumple → 400 "Teléfono inválido: …".
- El proyecto tiene que estar `active` y con cupo, y el rol elegido con lugar (409 "El rol "X" está completo"). Si la ONG prendió `accepts_when_full`, no se mira ni el cupo ni el rol: la postulación queda pendiente y para aprobarla hace falta lugar. El estado se vuelve a mirar en el `INSERT`: si lo cancelan en ese momento, 404.
- Crea la postulación `pending`. Después avisa a la ONG en la app y por mail.
- **201:** `{ enrollment, message }`.
- **Errores:** 400 sin `project_id` o con un dato inválido · 404 "Proyecto no encontrado o inactivo" · 409 "El proyecto no tiene cupos disponibles" / "Ya estás inscripto en este proyecto" (también si llegan dos a la vez) · 429 pasadas 30 por hora y por cuenta (cuentan también las que terminan en 404 o 409).

### `GET /api/enrollments/my`
- **200:** `{ enrollments }` con el proyecto, el `phone` propio, `interview` y `ngo_verified` (la insignia de la ONG).

### `GET /api/enrollments/project/:projectId` — ngo dueña o coordinación
- **Query:** `status` opcional.
- **200:** `{ enrollments }`, del más nuevo al más viejo, con estos datos del voluntario: `volunteer_name`, `_email`, `_avatar` y `_bio`.
  - `has_cv` y `phone`: solo si la postulación está `pending` o `approved`.
  - `interview`.
  - `is_mine`: es de quien pregunta, así que la resuelve otra persona de la ONG. También en `/ngo`.
- **Errores:** 403 "Sin permiso sobre este proyecto".

### `GET /api/enrollments/pending-count` — ngo
- El contador de "Postulaciones" de la barra lateral. **200:** `{ pending }`: cuántas postulaciones `pending` tienen los voluntariados de la ONG de la sesión (las mismas que `pending_enrollments` de `GET /ngos/me`), sin las de los cancelados. Siempre número; una ONG sin perfil o sin pendientes da 0.
- No recibe ids: no hay nada ajeno que pedir. Otro rol → 403. La coordinación del equipo no lo usa.

### `GET /api/enrollments/ngo[?ngo_id=]` — ngo dueña o coordinación
- La pantalla de postulaciones: las de **todos** los voluntariados de la ONG. La dueña no manda `ngo_id` (sin él y sin ser dueña de una ONG → 400); un coordinador activo manda el de su ONG (`ngoAccess` → si no puede, 403). Un `ngo_id` repetido llega como lista y se ignora.
- **200:** `{ ngo: { id, name }, projects, enrollments, truncated }`.
  - `enrollments`: de la más nueva a la más vieja, con la forma de `/project/:projectId` (`fmtManaged`: `has_cv` y `phone` solo pendiente o aprobada) más `project_title`. Todos los estados, también `cancelled`.
  - `projects`: `{ id, title, status, volunteers_needed, current_volunteers, accepts_when_full, roles: [{ id, name, slots, filled }] }` de todos sus voluntariados (`managedProjects`).
  - Cada postulación trae `role_id` y `role_name` (§360; `null` si no tiene o si el rol ya no es del voluntariado). También `/project/:projectId`.
  - Tope de 2000 filas (`router.manageLimit`): si hay más, `truncated: true`.

### `POST /api/enrollments/bulk` — ngo dueña o coordinación
- **Body:** `{ ids: string[] (1 a 500, se ignoran los repetidos), status: 'approved'|'rejected' }` → 400 si no.
- Las decide **en el orden recibido** (la pantalla manda de la más vieja a la más nueva), cada una con la misma transacción que `PATCH /:id` (`applyDecision`). Al llenarse un voluntariado, las que siguen quedan como estaban.
- **200:** `{ results: [{ id, outcome }], summary }`. `outcome`: `applied` · `unchanged` (ya estaba así; sin aviso) · `full` (sin cupo, también sin lugar en su rol) · `cancelled` (el voluntariado está cancelado; solo al aprobar) · `stale` (cambió mientras tanto) · `not_found` (ajena, propia o inexistente). `summary` cuenta cada uno.
- Si ninguna es gestionable → 404, sin cambiar nada.
- Después de cada COMMIT, el aviso en la app. Los mails salen después de responder, de a uno y separados por `router.bulkEmailGapMs` (500 ms).

### `PATCH /api/enrollments/:id` — ngo dueña o coordinación
- **Body:** `{ status: 'approved'|'rejected' }`.
- **Transacción:**
  - Compare-and-swap del estado y ajuste de `cupos_ocupados`: +1 al aprobar y −1 (sin bajar de 0) al pasar de aprobada a rechazada.
  - Aprobar exige `cupos_ocupados < cupos` y `status <> 'cancelled'` en el mismo `UPDATE`. Si no se cumple, ROLLBACK y 409. En un voluntariado finalizado se puede (sirve para certificar a alguien que fue).
  - Si tiene rol (§360), después cuenta los aprobados del rol (`roleOverflow`); si se pasa, ROLLBACK y 409 "El rol "X" está completo".
  - Cancela la entrevista programada.
- Pedir el estado que ya tiene responde 200 sin cambiar nada ni volver a avisar.
- Después del COMMIT, aviso en la app y mail al voluntario.
- **200:** `{ message }` ("Inscripción aprobada" o "Inscripción rechazada").
- **Errores:** 409 "La inscripción cambió mientras la revisabas…" / "El proyecto no tiene cupos disponibles" / "Este voluntariado está cancelado. Para aceptar gente, volvé a activarlo.".

### `PATCH /api/enrollments/:id/role` — ngo dueña o coordinación (§360)
- **Body:** `{ role_id }` (`null` = "Donde haga falta"; sin el campo → 400). Solo pendientes o aprobadas (409 si no).
- Compare-and-swap sobre el estado leído. Si está aprobada y pasa a un rol, toma la fila del proyecto y cuenta: rol lleno → ROLLBACK y 409 "El rol "X" está completo".
- **200:** `{ enrollment: { id, role_id, role_name } }` · 400 rol ajeno · 404 sin permiso · 409 si cambió mientras tanto o si el voluntariado está cancelado.

### `DELETE /api/enrollments/:id` — el voluntario
- Si estaba aprobada, devuelve el cupo. Es una transacción con compare-and-swap: entre varias cancelaciones a la vez, una da 200 y las demás 404.
- Borra sus entrevistas en cascada.
- Con el voluntariado finalizado, una aprobada no se puede dar de baja (409: su participación ya quedó registrada). Una pendiente, sí.
- Si estaba aprobada o pendiente, le avisa a la dueña de la ONG (`enrollment_cancelled`, con `data: { project_id, user_id }` y un texto para cada caso). Sin mail.
- **200:** `{ message: 'Inscripción cancelada' }` · 404 · 409.

### Entrevistas — ngo dueña o coordinación
**Forma:** `interview = { id, enrollment_id, date, time, link, place, note, status }`.
- `date` es `YYYY-MM-DD` y `time` es `HH:MM`, en hora de Argentina.
- `status` es `scheduled`, `done` o `cancelled`; en la base, `programada`, `realizada` o `cancelada`.
- Las listas devuelven la programada; si no hay, la última; si nunca hubo, `null`.

**`POST /:id/entrevista`**
- **Body:** `{ date, time, link?, place?, note? }`. Errores 400, con estos mensajes literales:
  - "Elegí la fecha de la entrevista" (falta, tiene otro formato o no existe, como un mes 13);
  - "Elegí la hora de la entrevista";
  - "La entrevista tiene que ser en el futuro";
  - "Indicá un link o un lugar para la entrevista".
- El link es `https://` (≤ 500), el lugar ≤ 200 y la nota ≤ 500.
- **Otros errores:**
  - 404 si la postulación no es de la ONG.
  - 409 "Solo se puede agendar una entrevista con la postulación pendiente".
  - 409 "Esta postulación ya no está: puede que la persona la haya cancelado. Actualizá la pantalla.", si se baja o borra su cuenta en ese momento.
  - 409 "Este voluntariado está cancelado. Para programar una entrevista, volvé a activarlo."; al reprogramar, el equivalente. Cancelarla se puede.
  - 409 "Ya hay una entrevista programada para esta postulación": lo garantiza el índice único parcial.
- Avisa en la app (`interview_scheduled`) y por mail.
- **201:** `{ interview }`.

**`PATCH /:id/entrevista`**
- Actúa sobre la programada; si no hay, 404.
- `{ status: 'cancelled' }` → aviso `interview_cancelled`.
- `{ status: 'done' }` solo si ya pasó; si no, 409 "La entrevista todavía no pasó".
- Sin `status`, la reprograma con las validaciones del alta → aviso `interview_rescheduled`.
- Si cambió en el medio, 409 "La entrevista cambió mientras la editabas. Actualizá la pantalla."; si la persona se baja o borra su cuenta en ese momento, el mismo 409 que al agendarla.
- **200:** `{ interview }`.

### `PATCH /api/enrollments/:id/horas` — ngo dueña o coordinación
- **Body:** `{ horas }`: un número de 0 a 10000 que entre en la columna (REAL: no `1e-50`). Las horas **las certifica la ONG**: el voluntario no las carga.
- Si el número cambió y es mayor que cero, le avisa a la persona (`hours_logged`, con el total y `data: { project_id, ngo_id }`). Lo decide el mismo `UPDATE`: guardar lo que ya estaba, también dos veces a la vez, no avisa. Sin mail.
- **200:** `{ message, horas }`.
- **Errores:** 400 · 404 si no existe, no está aprobada o no es suya.

---

## NGOs (`routes/ngos.js`)

**`fmtNgo`** devuelve `id, user_id, followers, founded, name, logo, cover_image, description, mission, location, category, cuit, transparency_url`, y `verified` (boolean) cuando la consulta lo pide: `GET /api/ngos`, `GET /api/ngos/:id` y `GET /api/follows/ngo` (no `/me`). No devuelve `alias`.

**Insignia (`verified` / `ngo_verified`):** validación aprobada, calculada con `verifiedSql` (`lib/ngoValidation.js`). Siempre boolean. `verified` va cuando el objeto es la ONG o su usuario: `fmtNgo` la contraparte de un chat (`GET /api/messages/conversations` y `/thread/:userId`) y el autor de una publicación (`GET /api/posts` y `/api/posts/:id`), estos dos solo si es una ONG. `ngo_verified` va cuando la ONG es de otro recurso: los proyectos de `GET /api/projects`, `/api/projects/:id`, `ngoProjects`, `GET /api/follows/project` y `/api/follows/feed`; `/api/projects/recommended`; las postulaciones de `GET /api/enrollments/my`; las participaciones de `GET /api/voluntarios/:userId`; y las notificaciones.

**`ngoProjects`** da forma a los proyectos de `/me`, `/:id`, `/:id/projects` y `/:id/dashboard`, igual que `GET /api/projects`: del más nuevo al más viejo, cada uno una vez.

### `GET /api/ngos` — público
- **200:** `{ ngos }`, de la más seguida a la menos. No lee parámetros.

### `GET /api/ngos/me` — ngo
- **200:** `{ ngo, projects, stats, pending_enrollments, funnel }`.
  - `pending_enrollments`: con `volunteer_name`, `_email`, `_avatar`, `project_title` e `interview`. Sin las de los voluntariados cancelados, acá, en `/:id/dashboard` y en el panel del equipo (tampoco en su `pending`).
  - `funnel`: `{ applications, interviewed, approved, with_hours, rejected }`. `interviewed` cuenta las postulaciones con una entrevista programada o realizada.

### `GET /api/ngos/:id` — público
- **200:** `{ ngo, projects }`, con proyectos de todos los estados · 404.

### `PUT /api/ngos/me` — ngo
- **Body:** `{ name? (2–100), description? (≤ 2000), mission? (≤ 1000), location? (≤ 150), logo?, cover_image? (≤ 1000), alias? (≤ 50), founded? (≤ 20), category? (≤ 60), cuit?, transparency_url?, accept_badge_loss? }`, parcial.
  - `category` es el nombre de una categoría: si no existe, se ignora.
  - `cuit` tiene 11 dígitos y dígito verificador de AFIP, y se guarda `XX-XXXXXXXX-X`.
  - `transparency_url` es `https://`, ≤ 500.
  - `''` o `null` los borra.
- **Efecto:** los datos y la categoría se guardan juntos, en una transacción que toma la fila: dos guardados a la vez van uno después del otro. `PUT /api/empresas/me` hace lo mismo.
- **Si está validada** (`dropBadgeIfChanged`): la insignia vale para el nombre y el CUIT que se revisaron. Otro nombre (sin contar los espacios de los bordes) o un CUIT distinto del revisado → 409 `{ error, code: 'badge_loss' }` y no guarda nada. Con `accept_badge_loss: true`, guarda y la validación pasa a `outdated`, en la misma transacción. Vaciar el CUIT, poner el revisado o cambiar cualquier otro dato (también el logo) no la saca.
- **200:** `{ ngo }`.
- **Errores:** 400 · 409 "El alias ya está en uso" o `badge_loss` · 404.

### `GET /api/ngos/:id/projects` — público
- **Query:** `status?`. **200:** `{ projects }`. Ninguna pantalla lo usa.

### `GET /api/ngos/:id/dashboard` — ngo dueña
- **200:** `{ ngo, projects, pending_enrollments, stats }`, con estas columnas explícitas: `message`, `phone`, `hours_logged`.
- No lo usa ninguna pantalla: el panel usa `/me`.
- **Errores:** 403 "Sin acceso".

---

## Validación de la ONG (`routes/ngoValidacion.js`, `routes/admin.js`, `lib/ngoValidation.js`)

Una por ONG (tabla `ngo_validaciones`). Estados en la API: `none` (sin pedido) · `pending` · `approved` · `rejected` · `outdated` (estaba validada y cambió el nombre o el CUIT, `PUT /ngos/me`; en `reason`, qué cambió). Personería: `civil_association`, `foundation`, `cooperative`, `mutual`, `other`. La forma (`fmtValidation`): `{ status, cuit, legal_type, reason, submitted_at, reviewed_at }`, o `{ status: 'none' }`. Nunca devuelve los ids de los PDF.

### `/api/ngos/me/validacion` — ngo
- **`GET /`:** `{ validation, profile_cuit }` (el CUIT del perfil, o null) · 404 sin perfil de ONG.
- **`POST /`** (multipart, regla 24): `cuit` (con dígito verificador, como `PUT /ngos/me`; si el perfil tiene uno, tiene que ser el mismo), `legal_type`, `statute` y `registration` (PDF por cabecera, ≤ 5 MB cada uno). **201:** `{ validation }` en `pending`.
  - Se puede sin pedido, rechazada u `outdated` (compare-and-swap sobre `rechazada`; los PDF viejos se borran después).
  - Ya guardado, avisa `ngo_validation_requested` (`data: { ngo_id }`; sin mail) a cada cuenta de `ADMIN_EMAILS` que alguna vez entró con Google.
  - **Errores:** 400 (dato o PDF; mensaje en castellano) · 409 en revisión o ya validada · 413 · 429 pasados 10 envíos por hora · 502 si falla Cloudinary (borra lo subido) · 503 sin Cloudinary.
- **`GET /documento/:tipo`** (`statute` | `registration`): `{ url, expires_at }`, link firmado · 404.

### `/api/admin/validaciones` — mail en `ADMIN_EMAILS` y sesión con Google (si no, 403)
- 403 `Para administrar, entrá con Google` si el mail está en la lista pero se entró con contraseña (el registro con contraseña no verifica el mail); si no, 403 `Solo para administradores`.
- **`GET /`:** `{ validations }` en revisión, de la más vieja a la más nueva; `?status=all`, todas. Cada una: la forma de arriba con `id, ngo_id, ngo_name, profile_cuit, same_cuit` (`cuit` es el que mandó; `profile_cuit`, el que tiene en el perfil; `same_cuit[] = { id, name }`, las otras ONG validadas con el mismo CUIT: no impide aprobar, y a la ONG no se le muestra).
- **`GET /:id/documento/:tipo`:** link firmado, como el de la ONG.
- **`POST /:id/aprobar`** `{ submitted_at, ngo_name }` · **`POST /:id/rechazar`** `{ submitted_at, reason }` (motivo de 10 a 500): `{ validation }`. `submitted_at` y `ngo_name` son el envío y el nombre que se vieron, como vinieron en la lista; sin ellos, 400 "Recargá la página…". Compare-and-swap sobre `en_revision` y ese envío → 409 si ya se decidió ("Esa validación ya no está en revisión") o si la ONG volvió a enviar ("La ONG volvió a enviar los documentos. Revisá los nuevos antes de decidir."). Para aprobar, además, el nombre tiene que seguir siendo ese y el CUIT del perfil, el del pedido o ninguno; si no, 409 "La ONG cambió sus datos mientras la revisabas. Actualizá la lista.". Toma primero la fila de la ONG, como `PUT /ngos/me`: un cambio de nombre y una aprobación a la vez van uno después del otro. Después, aviso `ngo_validation_approved`/`_rejected` (`data: { ngo_id }`) y email a la ONG.

## Empresas (`routes/empresas.js`)

- **`GET /api/empresas`:** `{ empresas }`, con `category`.
- **`GET /api/empresas/:id`:** el perfil público, con `sponsored_projects: [{ id, title, image, ngo_name }]` (solo los aceptados) · 404.
- **`GET /me`** (company): 404 si no tiene perfil.
- **`PUT /me`** (company): `{ name?, description?, mission?, location?, logo?, cover_image?, industry? (≤ 100), category? }`, parcial y con los mismos topes que la ONG → `{ empresa }`.
- **`GET /me/dashboard`** (company): 4 consultas fijas.
  - **200:** `{ stats: { sponsored_projects, pending_proposals, rejected_proposals }, impact: { total_hours, volunteers_reached }, projects: [{ company_id, project_id, title, image, project_status, volunteers_needed, current_volunteers, ngo_id, ngo_name, ngo_logo, sponsorship_status, my_accepted, decided_at, hours_logged, volunteers_count }] }`. `company_id` y `project_id` son la dirección del acuerdo. `my_accepted`: si la empresa ya aceptó la versión vigente.
  - Solo cuenta como patrocinado lo `aceptado`. El impacto son las horas y personas distintas de los proyectos aceptados.
  - No hay `aporte_total`, porque `aporte` siempre vale 0.
  - Todos los números pasan por `Number()`.

---

## Patrocinio

### Propuesta (`empresas.js` y `ngos.js`; tabla `empresa_voluntariados`)
- **`POST /api/empresas/me/patrocinios`** (company):
  - **Body:** `{ project_id, mensaje? (≤ 1000), points? }`.
  - `points[]` (§329, opcional, hasta 20): `{ type, detail, amount? }`, lo que la empresa propone aportar. Se validan como un `add` de `POST …/cambios` y se guardan en la misma transacción que la propuesta: son del lado `company`, van en la versión de la propuesta con su registro en `patrocinio_cambios`, en el orden en que llegaron, y esa es la versión que la empresa acepta al proponer. Sin `points`, con `null` o con `[]`, esa versión queda sin cambios.
  - La versión de una propuesta nueva es la 1, o la que sigue a la última que la empresa retiró de ese voluntariado: un número no se repite, así que con la retirada en pantalla no se puede aceptar la nueva (409).
  - Si la propuesta anterior fue rechazada, se reutiliza con un compare-and-swap: una versión nueva (una sola), con los `points` registrados en ella. Los puntos de antes quedan, de las dos partes; el tope de 20 cuenta todos los de la empresa.
  - **Errores:** 400 "points inválido" (no es una lista), "Punto inválido" (no es un objeto) y los de un punto · 404 si el voluntariado no existe · 409 si no está activo (abajo) · 409 "Hasta 20 puntos por lado" (no se crea ni cambia nada) · 409 "Ya existe una propuesta de patrocinio con este proyecto" (también si llegan dos a la vez) · 429 (20 por hora por cuenta, contadas antes de consultar nada: también las que terminan en 404 o 409; un dato mal escrito no cuenta).
  - Avisa a la ONG en la app y por mail. **201:** `{ message }`.
- **Solo con el voluntariado activo:** proponer y aceptar (por `PATCH` o por `…/aceptar`) con uno cancelado o finalizado es 409 "El voluntariado está cancelado: no se puede acordar un patrocinio" ("finalizado", si es el caso) y no cambia nada. Se mira en la misma transacción, con la fila del voluntariado tomada (`requireActiveProject`). Rechazar, retirar y charlar siguen andando.
- **`DELETE /api/empresas/me/patrocinios/:projectId`:** retira la propuesta solo si está `propuesto` (si no, 404). Borra el acuerdo con sus puntos, su charla y su historial; queda solo hasta qué versión llegó (`patrocinio_retiros`).
- **`GET /api/empresas/me/patrocinios`** y **`GET /api/ngos/me/patrocinios`:** todas las propuestas, con la `version` de cada una, `my_accepted` (si quien pide ya aceptó esa versión), el `project_status` del voluntariado y los datos del otro lado. La de la ONG suma lo que ofrece la empresa: `offer_money` (el total de sus puntos de dinero, el mismo que muestra el acuerdo) y `offer_points` (cuántos puntos más).
- **`PATCH /api/ngos/me/patrocinios/:empresaId/:projectId`** `{ estado: 'aceptado'|'rechazado', version }`: decidir desde la lista. El sitio decide adentro del acuerdo (`…/aceptar` y `…/rechazar`); queda para las apps instaladas que todavía no se actualizaron.
  - `aceptado` acepta `version`, la que mostraba la lista (`acceptVersion`); rechazar no la mira. Si la empresa ya la había aceptado, se cierra ("Propuesta aceptada", aviso `sponsor_accepted` y mail). Si no, responde "Aceptaste esta versión del acuerdo; falta que la empresa la acepte" y le avisa como `…/aceptar`.
  - Usa compare-and-swap.
  - **Errores:** 400 "Recargá la página para ver el acuerdo como está ahora y volvé a aceptarlo" (aceptar sin `version`: una pantalla abierta desde antes de que la lista la mandara) · 404 si no es de un proyecto propio · 409 si ya se decidió, si el voluntariado no está activo, o "El acuerdo cambió: revisalo de nuevo" si `version` no es la vigente.

### Acuerdo negociado (`routes/patrocinios.js`)
- **Quién:** solo las dos partes. Para cualquier otro, 404 "Acuerdo no encontrado". Si se borra justo en ese momento (la empresa lo retira o una de las partes borra su cuenta), 404 "Este acuerdo ya no está: puede que la otra parte lo haya retirado o haya borrado su cuenta." o el 409 de uno cerrado.
- **Forma:** `agreement = { company_id, project_id, company_name, ngo_name, project_title, project_status, status, version, first_version, message, my_side, other_user_id, accepted: { company, ngo }, accepted_versions: { company, ngo }, accepted_at: { company, ngo }, points[], messages[] }`.
  - `points[] = { id, side, type, detail, amount, created_at, updated_at, created_by_name, edited_by_name, edited_at }`, con `type` igual a `money`, `supplies`, `volunteers`, `outreach` u `other`.
  - §324: `created_by_name` es quién lo agregó; `edited_by_name`/`edited_at`, quién y cuándo lo editó por última vez (null si nadie lo editó desde §324). Los nombres, también los del historial, son los del perfil de cada parte; null si la cuenta ya no existe.
  - `first_version`: en qué versión arrancó esta propuesta (1, o la que sigue a la última que la empresa retiró).
  - `other_user_id`: la cuenta de la otra parte, para escribirle por el chat.
  - `accepted_versions.*`: la última versión que aceptó cada parte (null si ninguna); `accepted_at.*`: cuándo aceptó la vigente (null si no la aceptó).
  - `amount` va solo en `money` (de 0,01 a 1.000.000.000) y es privado.
  - `accepted.*` cuenta solo la versión vigente.
- **`GET`** → `{ agreement }`.
- **Reglas de un punto** (las mismas en `POST …/cambios` y al proponer):
  - **400:** "Tipo de punto inválido", "El detalle es obligatorio", "El detalle no puede estar vacío", "El detalle puede tener hasta 300 caracteres", "Un punto de dinero necesita un monto mayor a 0", "El monto puede ser hasta 1.000.000.000", "Solo un punto de dinero lleva monto".
  - Solo la parte dueña cambia sus puntos. Solo con el acuerdo `propuesto`; si no, 409 "El acuerdo ya está cerrado: no se puede cambiar".
  - §324: cada cambio queda en `patrocinio_cambios` con su versión, quién, cuándo y el punto antes y después, en la misma transacción. Editar guarda quién editó.
- **`POST …/cambios`** (§327) `{ version, changes[] }` → 200 `{ agreement }`: el borrador de una parte como **una** versión. Es la única forma de cambiar los puntos de un acuerdo abierto (no hay rutas de a un punto).
  - `changes[]` (1 a 60): `{ action: "add", type, detail, amount? }`, `{ action: "edit", point_id, type?, detail?, amount? }` (parcial: lo que no viene queda; pasar de `money` a otro tipo borra el monto) o `{ action: "remove", point_id }`.
  - `version` es la versión sobre la que se armó: en una transacción, primero `version = version + 1 … AND version = $version AND estado = 'propuesto'` y después cada cambio con su registro en `patrocinio_cambios`. De dos lotes sobre la misma versión, entra uno.
  - Una edición que no cambia nada no cuenta. El tope de 20 por lado se mira después del lote (quitar uno y agregar otro entra).
  - La versión nueva no la aceptó nadie todavía: se le avisa a la otra parte (`sponsorship_changed`, con la versión), una vez por guardado y sin mail.
  - **400:** "No hay cambios para guardar" (vacío o sin cambios reales), "version inválida", "Hasta 60 cambios por vez", "Cambio inválido", "Un punto aparece dos veces en los cambios" y los de un punto. **404:** "Punto no encontrado" (del otro lado o inexistente). **409:** "El acuerdo cambió: revisalo de nuevo", cerrado, "Hasta 20 puntos por lado". **429:** el mismo tope que los mensajes (abajo). Cualquier error: no se aplica nada.
- **`POST …/aceptar`** `{ version }`:
  - **Errores:** 400 "version inválida" · 409 "El acuerdo cambió: revisalo de nuevo" · 409 si está cerrado o si el voluntariado no está activo.
  - Si cierra el acuerdo, avisa `sponsorship_closed`; si no, `sponsorship_accepted_by_other`, una sola vez por versión: aceptarla de nuevo responde igual y no repite el aviso.
- **`POST …/rechazar`:** pasa de `propuesto` a `rechazado` → aviso `sponsorship_rejected`.
- **`GET …/historial`** (§324) → `{ versions[] }`, de la más nueva a la más vieja. Solo las partes (404 para el resto), también con el acuerdo cerrado.
  - `versions[] = { version, side, author_name, created_at, changes[], accepted_by[] }`. Una versión sin cambios de puntos (una propuesta sin puntos) tiene `side`/`author_name` null y la fecha de su primera aceptación.
  - `changes[] = { action: add|edit|remove, point_id, side, before, after }`, con `before`/`after` = `{ type, detail, amount }` o null. Lleva montos: es privado.
  - `accepted_by[] = { side, author_name, accepted_at }`. Quedan registradas las aceptaciones de `…/aceptar`, del `PATCH` de la ONG y de proponer (la empresa, en la misma transacción que la propuesta).
  - Una propuesta con puntos (§329) es una versión con `side: company`, su autor y esos `add`.
  - Los acuerdos de antes de §324 no tienen el historial previo.
- **`POST …/mensajes`** `{ body (≤ 1000) }`: solo con el acuerdo `propuesto`, y no cambia la versión → aviso `sponsorship_message`, 201. 429 pasados 60 en un minuto por cuenta, contados junto con los `…/cambios`.

---

## Equipo de la ONG (`routes/ngoTeam.js`, `lib/ngoAccess.js`)

**Roles:**
- `coordinator`: postulaciones, CV, entrevistas, horas y Momentos.
- `communicator`: solo Momentos.

En la base, el rol es `coordinador`/`comunicador` y el estado `invitado`/`activo`. En la API, `role` y `status` (`invited`/`active`).

Solo cuentan los activos. Editar voluntariados, KPIs, Mercado Pago, patrocinios y el equipo es solo del dueño.

- **`GET /miembros`** (ngo) → `{ members: [{ id, email, role, status, created_at, user_id?, name?, avatar? }] }`. `id` es el de la membresía. `user_id`, `name` y `avatar` vienen solo si aceptó: de una invitación sin responder, el dueño ve nada más que el mail que escribió.
- **`POST /miembros`** `{ email, role }` (ngo): invita a una cuenta **de voluntario** que ya existe.
  - **Errores:** 400 si el email o el rol son inválidos, o si la cuenta no es de voluntario · 404 "No hay ninguna cuenta con ese email…" · 409 si ya está · 429 pasadas 20 invitaciones por hora por cuenta, contando las que fallan (no un email o un rol inválidos).
  - **201:** `{ member }`, más el aviso `team_invite` ("Rol: Coordinación/Comunicación. Aceptala o rechazala desde tu Inicio o desde Equipos en tu perfil."). No manda mail.
- **`PATCH /miembros/:id`** `{ role }` y **`DELETE /miembros/:id`** (saca a la persona o cancela la invitación): con el id de la membresía y solo en su equipo (si no, 404). A quien ya había aceptado le avisan: `team_role_changed` (si el rol es otro) y `team_removed`.
- **`GET /mias`** (volunteer) → `{ memberships: [{ ngo_id, ngo_name, ngo_logo, role, status }] }`.
- **`POST /mias/:ngoId/aceptar`:** compare-and-swap; avisa `team_joined` una sola vez. Sin invitación, 404.
- **`DELETE /mias/:ngoId`:** rechaza la invitación o sale del equipo (404 si no hay nada). Le avisa al dueño: `team_declined`, con el mail que escribió y sin decir quién es, o `team_left`, con el nombre.
- Los avisos de estos cambios van con `data: { ngo_id }` (el de `team_left`, también con `user_id`), solo por la app, y una sola vez aunque el pedido llegue dos veces.
- **`GET /:ngoId/panel`** (miembro activo) → `{ ngo: { id, name, logo }, role, projects: [{ id, title, status, image, volunteers_needed, current_volunteers, pending }] }`. La coordinación recibe además `pending_enrollments`.
  - **Errores:** 403 para el invitado, el miembro de otra ONG y el dueño.

---

## Empleados de la empresa (`routes/companyEmployees.js`)

§355 (`PLAN_EQUIPOS.md`, paso 3). La empresa suma por email a cuentas de voluntario, con un cargo opcional; la persona acepta o rechaza y puede irse cuando quiera. Una persona puede ser empleada de varias empresas. En la base, `cargo` y `estado` (`invitado`/`activo`); en la API, `position` y `status` (`invited`/`active`). Todavía no reserva cupos (paso 4).

- **`GET /api/empleados`** (company) → `{ employees: [{ id, email, position, status, created_at, user_id?, name?, avatar?, participations?, total_hours? }] }`. `id` es el de la fila de empleado. Solo los activos traen quiénes son (`user_id`, `name`, `avatar`), `participations: [{ project_id, title, ngo_name, hours }]` (postulaciones aprobadas, con las horas que certificó la ONG) y `total_hours`; de un invitado, la empresa ve nada más que el mail que escribió.
- **`POST /api/empleados`** `{ email, position? }` (company): invita a una cuenta **de voluntario** que ya existe. `position`: texto, hasta 100; vacío queda sin cargo.
  - **Errores:** 400 "Email inválido", "El cargo tiene que ser un texto", "El cargo puede tener hasta 100 caracteres", "Solo se puede sumar como empleado una cuenta de voluntario" · 404 "No hay ninguna cuenta con ese email…" · 409 si ya está · 429 pasadas 20 invitaciones por hora por cuenta, contando las que fallan (no un dato inválido).
  - **201:** `{ employee }`, más el aviso `company_invite` (`data: { empresa_id }`). No manda mail.
- **`PATCH /api/empleados/:id`** `{ position }` y **`DELETE /api/empleados/:id`** (company; saca a la persona o cancela la invitación): con el id de la fila y solo sus empleados (si no, 404 "Esa persona no es empleada de tu empresa"). Sacar a quien ya había aceptado le avisa (`company_removed`); cancelar una invitación, no.
- **`GET /api/empleados/mias`** (volunteer) → `{ employments: [{ company_id, company_name, company_logo, position, status }] }`.
- **`POST /api/empleados/mias/:empresaId/aceptar`** (volunteer): compare-and-swap sobre el estado; la empresa recibe `company_joined` (`data: { empresa_id, user_id }`) una sola vez. Sin invitación: 404. → `{ employment }`.
- **`DELETE /api/empleados/mias/:empresaId`** (volunteer): rechaza la invitación o deja de ser empleado. → `{ removed: true }` o 404. Le avisa a la empresa: `company_declined`, con el mail que escribió y sin decir quién es, o `company_left`, con el nombre.
- Los avisos de sacar, rechazar y salir van con `data: { empresa_id }` (el de salir, también con `user_id`), solo por la app, y una sola vez aunque el pedido llegue dos veces.

## Voluntarios (`routes/voluntarios.js`)

- **`GET /me/habilidades`** → `{ habilidades: [{ id, nombre, descripcion, nivel }] }`.
- **`PUT /me/habilidades`** `{ habilidades: [{ habilidad_id, nivel? }] }`:
  - Reemplaza el conjunto en una transacción. Hasta 20; un id repetido vale con la última aparición.
  - `nivel` es `basico` (por defecto), `intermedio` o `avanzado`.
  - **Errores:** 400 · 403.
- **CV** (`cv_url` guarda un `public_id` privado que nunca sale en la API):
  - **`PUT /me/cv`:** multipart, campo `cv`, un PDF (cabecera `%PDF-`) de hasta 5 MB.
    - **200:** `{ has_cv: true }`, y borra el CV anterior.
    - **Errores:** 429 (10 por hora) · 503 · 400 "El CV tiene que ser un PDF" / "Elegí un archivo PDF" / "El archivo no es un PDF válido" · 413 · 404 · 502 · 500 · 409 si cambió mientras se subía (compare-and-swap).
  - **`DELETE /me/cv`** → `{ has_cv: false }` · 409.
  - **`GET /:userId/cv`:**
    - Pueden pedirlo el dueño, o su ONG o coordinación con una postulación `pending`/`approved`.
    - **200:** `{ url, expires_at }`. El link firmado vence a los **10 minutos**.
    - **Errores:** **404 "CV no disponible"**, igual sin permiso, sin CV o si no es voluntario · 503.
- **`GET /:userId`** (público) → `{ volunteer, habilidades, stats: { approved_enrollments, total_horas }, participaciones }`: solo cuenta lo aprobado.
  - `participaciones` son las aprobadas, con columnas crudas en español más `ngo_verified` (boolean); el endpoint mezcla nombres en inglés y en español.
  - 404 si no existe o no es voluntario.

---

## Follows y feed (`routes/follows.js`)

- **`toggleFollow`:** `ON CONFLICT DO NOTHING` o `DELETE`, en una transacción. El contador se mueve solo si cambió la fila: es idempotente bajo concurrencia. `new_follower` avisa solo un follow real.
- **ONG y proyecto:** el `POST` da 404 si no existe; el `DELETE` no lo chequea. `GET /ngo`, `/project`: los seguidos. `…/status`: opcional.
- **Voluntario:**
  - Seguirse a uno mismo → 400 "No podés seguirte a vos mismo".
  - Si no existe o no es voluntario → 404 "Voluntario no encontrado".
  - `GET /volunteer/following` y `/followers`: los propios (otro rol, 403). `/:userId/…`: públicos.
- **`GET /feed`** (volunteer): proyectos de las ONG y proyectos seguidos, con `fmt` y los extras.
  - Extras: `my_enrollment_status`, `follow_source` (`ngo_follow`/`project_follow`/`both`), `follow_label`, `ratings` (con la forma del detalle), `recent_comments` (los 3 últimos, con la forma de `comments`) y `comments_count`.
  - **Query:** `limit` (20, máx. 50) y `offset`.
  - **200:** `{ projects, total }`.

---

## Momentos (`routes/posts.js`)

**Forma:** `{ id, caption, created_at (ISO UTC), author: { id, name, avatar, role, verified? }, project: { id, title }, photos: [{ id, url, thumb_url, width, height }], likes_count, liked_by_me, can_delete }`.
- Si el autor es una cuenta ONG, `author.name` y `author.avatar` son el nombre y el logo de la ONG (sin logo, el avatar de la cuenta; §362). `author.id` sigue siendo el id del usuario.
- `url` va a 1080 px y `thumb_url` es un cuadrado de 480. El `public_id` nunca sale.
- `can_delete` lo calcula el servidor: el autor o la ONG dueña.

- **`GET /eligible-projects`** (volunteer o ngo) → `{ projects: [{ id, title }] }`.
  - Son los voluntariados con inscripción aprobada, los propios y los de las ONG donde la persona es miembro. Una empresa recibe 403.
- **`POST /`** (multipart): `project_id`, `caption?` (≤ 500, con `hasBadWord`), `photos` (de 1 a 5).
  - **Quién:** quien tiene la inscripción aprobada, la ONG dueña o un miembro activo de su equipo. Si no, 403.
  - **Orden:** sesión → 503 → formulario (413, 400) → campos → 404 → 403 → 429 (10 guardadas en la última hora, contra la base) → cabecera real → 429 (10 subidas por hora, en memoria: frena a varias juntas y cuenta también las que después se borran) → subida.
  - Si falla una subida, borra las ya subidas y responde 502. El post se guarda en una transacción después.
  - **201:** `{ post }`.
- **`GET /`** (opcional): filtros `project_id`, `user_id`, `ngo_id` (id de `ngos`; vacío, repetido o de más de 100 caracteres → 400); `limit` (12, máx. 30) y `offset`.
  - **200:** `{ posts, has_more }`, de las más nuevas a las más viejas. El cliente deduplica por id.
- **`GET /:id`** → `{ post }` · 404.
- **`POST` y `DELETE /:id/like`** → `{ liked, likes_count }`. Son idempotentes (404 si no existe).
- **`DELETE /:id`:** el autor o la ONG dueña (403 para otros, 404 si no existe). Borra en una transacción y después las fotos de Cloudinary. **200:** `{ message }`.

---

## Mensajes y WebSocket

- **`GET /conversations`** → `{ conversations: [{ user: { id, name, avatar, role }, last_message, last_at, last_from_me, unread }] }`. `user` (y `other` del hilo) sale de `fmtChatUser`, una lista blanca; si es una ONG suma `verified`. `name` (y `sender_name` de un mensaje nuevo) es el nombre del perfil si la cuenta es de una ONG o de una empresa, y el de la cuenta si es una persona (`displayNameSql`). De la más nueva a la más vieja. Lo resume la base: una fila por conversación, no los mensajes. Si dos mensajes empatan en la hora, el último es el de id más alto, como en el hilo.
- **`GET /thread/:userId`** → `{ messages: [{ id, sender_id, receiver_id, body, read, created_at }], other }`. Trae los **últimos 300** en orden cronológico, sin paginar · 404.
- **`POST /`** `{ to, body, client_id? }`:
  - `body` no vacío, ≤ 2000. No se puede uno mandar a sí mismo y el destinatario tiene que existir.
  - **Errores:** 400 "Falta el destinatario", "Destinatario inválido", "Destinatario no encontrado", etc. (`MessageInputError`, el único texto de error que se muestra) · 429 pasados 60 mensajes en un minuto por cuenta.
  - Guarda y empuja por WebSocket. **201:** `{ message }`.
  - `client_id` es un UUID que el cliente le pone a cada envío, para poder repetirlo si se perdió la respuesta. Con uno que esa persona ya usó, no se guarda ni se empuja nada: **200** con el `message` que ya estaba. Si el texto o el destinatario son otros, 400. Sin `client_id`, cada pedido es un mensaje.
- **`PATCH /thread/:userId/read`** → `{ success: true }`.
- **WebSocket** `ws://host/ws?token=<jwt>`:
  - Con un token inválido o de una sesión cerrada (§358) cierra con `4001`. Al cerrar las sesiones o borrar la cuenta también se cortan (`4001`) sus conexiones ya abiertas (`closeUserSockets`). Con la conexión ya anotada manda `{ type: 'connected' }` (lo que se guardó antes no lo manda: el cliente lo vuelve a pedir); después, `{ type: 'message', message }` por cada mensaje del chat y `{ type: 'notification', kind }` por cada notificación nueva.
  - El aviso de notificación lleva **solo el tipo** (`kind`, el `type` de la notificación): ni el texto ni los ids. El cliente vuelve a pedir `GET /api/notifications` y sus contadores.
  - **Solo recibe:** lo que manda el cliente se ignora, y se envía por REST.
  - `maxPayload` es de 64 KB (cierra con `1009`). Si falla la base al conectar, cierra con `1011` y el cliente vuelve a probar (con `4001`, no). Admite varias conexiones por usuario.
  - Las conexiones viven en un `Map` en memoria (un solo proceso).

## Notificaciones

- **`GET /api/notifications`** → `{ notifications, unread }`:
  - `notifications`: a lo sumo 50, con `id, user_id, type, title, body, read, data, created_at`.
  - Si `data` trae `ngo_id` o `project_id` (gana `ngo_id`) y esa ONG existe, suma `ngo_name` y `ngo_verified`: la ONG de la que habla y su insignia. Se resuelve al leer, con dos consultas fijas, así que vale para las notificaciones viejas y refleja la validación de hoy. Sin ONG, las dos claves no van.
  - `unread`: el total sin leer, contado en SQL.
- **`GET /api/notifications/unread-count`** → `{ unread }`: solo ese número, sin la lista. Lo piden los contadores (la barra en cada cambio de pantalla y el panel de la ONG).
- **`PATCH /:id/read`** → `{ message: 'Marcada como leída' }`. Una notificación ajena o inexistente da 200 sin tocar nada.
- **`PATCH /read-all`** → `{ message: 'Todas marcadas como leídas' }`.
- **Al instante:** cada notificación que se crea le avisa a su destinatario por el WebSocket (ver arriba), si tiene una conexión abierta. Sin conexión no se pierde nada: queda guardada y se ve al pedir la lista.

### Push (`routes/push.js`, §365)
- **`GET /api/push/key`** → `{ key }`: la clave pública VAPID, o `null` si el servidor no tiene las dos claves (el frontend no ofrece la opción).
- **`POST /api/push/subscriptions`**: el cuerpo es `PushSubscription.toJSON()` (`{ endpoint, keys: { p256dh, auth } }`). **201** `{ message }`.
  - 503 sin claves en el servidor · 400 si las claves no miden 65 y 16 bytes o el `endpoint` no es de un servicio de push conocido (`PUSH_HOSTS` en `lib/push.js`: el servidor le pega a esa URL, así que sin la lista sería un SSRF).
  - Un `endpoint` repetido no se duplica: queda a nombre de quien lo manda. Hasta 10 dispositivos por cuenta; sale el más viejo.
- **`DELETE /api/push/subscriptions`** `{ endpoint }` → 200, exista o no; solo borra si es de quien lo pide.

## FAQs (`routes/faqs.js`; sin IA)

- `migrate.js` carga las FAQs y actualiza las respuestas existentes. Las respuestas nombran pantallas y botones, y `faqs-ui-names.test.js` controla que existan.
- **`GET /api/faqs?categoria=`** (`voluntario`/`ngo`/`general`) → `{ faqs: [{ id, categoria, pregunta, respuesta }] }`.
- **`POST /ask`** `{ question (3–500), categoria? (≤ 50) }`: puntúa por palabras clave en JS, solo entre las activas (`activo = true`).
  - Con coincidencia: `{ matched: true, best, alternatives }`.
  - Sin coincidencia: `{ matched: false, suggestions: [{ id, pregunta }] }`.
  - **400:** "La pregunta es muy corta" y los tipos inválidos.

## Catálogos y salud (`src/index.js`)

- **`/api/categorias`** → `{ categorias }` · **`/api/roles`** → `{ roles }` · **`/api/habilidades`** → `{ habilidades }`.
- **`/api/stats`** → `{ active_projects, volunteers, ngos }`, normalizados con `Number`.
- **`GET /health`** → `{ status: 'ok', timestamp, commit }`. `commit` es `RENDER_GIT_COMMIT`, que el deploy espera ver; en la imagen de Docker queda fijo al armarla. No consulta la base: Render reinicia la API si esto falla. Con `?db=1` sí la prueba, y si no contesta da 503 `{ status: 'error', timestamp, commit, error }`.

---

## Donaciones (`routes/donaciones.js`; Mercado Pago en modo prueba)

### `POST /api/donaciones` — volunteer o company
- **Body:** `{ project_id, amount }`. `amount` es un **entero de pesos** de 100 a 500.000, porque `monto` es REAL (`float4` en Postgres).
- **Pasos:**
  1. `sellerAccounts.getValidToken(ngo_id)`: el token de la ONG, renovado si hace falta.
  2. Inserta la donación `pendiente`, con `cobrador_mp_user_id`.
  3. Crea la preferencia con el token de la ONG, sin comisión ni `notification_url`. La vuelta es `APP_URL/donaciones/vuelta`.
  4. Guarda `external_id`. **No suma** a `recaudado`.
- **201:** `{ donation_id, checkout_url }`.
- **Errores:**
  - 400: "Falta el proyecto", "El monto tiene que ser un número entero de pesos", "El monto mínimo es de $ 100" o "El monto máximo es de $ 500.000".
  - 403 (ONG) · 404 "Proyecto no encontrado o no recibe donaciones" · 429 (10 por hora, contados antes de consultar nada: también los que terminan en 404, 409 o 503; un dato mal escrito no cuenta).
  - **409 "Esta ONG todavía no recibe donaciones"**, cuando la ONG no tiene una cuenta vinculada.
  - **503 "Esta ONG no puede recibir donaciones en este momento"**, si la cuenta requiere reconexión, falta `MP_TOKEN_KEY` o Mercado Pago responde 401 (en ese caso la donación queda `fallida`).
  - 502 si falla la preferencia (la donación queda `fallida` con `external_status='preference_error'`).

### `POST /api/donaciones/webhook` — firma de Mercado Pago
- **Webhook** `?type=payment&data.id=…`:
  - Verifica la firma (`x-signature`, `x-request-id`, `MP_WEBHOOK_SECRET`) con el id de la **query**, nunca el del cuerpo.
  - El `user_id` del cuerpo no está firmado: solo elige el token con el que consultar.
  - Llama a `applyPayment`.
- **Contracargo** `?type=topic_chargebacks_wh&data.id=…` (también `chargebacks`): misma firma; `data.id` es el id del contracargo.
  - Consulta `GET /v1/chargebacks/:id` (`payments.getChargeback`, con el token de la ONG) y llama a `applyPayment` por cada pago afectado.
  - Hay que activar el evento **Contracargos** en el panel de Webhooks de la aplicación.
- **Desvinculación** `?type=mp-connect`: misma firma, puede venir sin `data.id`. El aviso no decide nada: dispara una verificación.
  - Junta los ids de vendedor (`data.id` de la query y `user_id` del cuerpo, solo numéricos). Por cada uno que sea de una ONG vinculada, `sellerAccounts.checkRevoked` prueba su token con `GET /users/me`.
  - Si Mercado Pago responde 401, la cuenta pasa a `requiere_reconexion` (se oculta el botón de donar) y la ONG recibe `mp_reconnect_needed`. Si el token sigue andando, no cambia nada.
  - Hay que activar el evento **Vinculación de aplicaciones** en el panel de Webhooks.
- **IPN** (`?topic=…`): 200 sin procesar.
- **Respuestas:** 200 `{ received: true }` (procesado, de otro tipo o pago inexistente) · 401 "Firma inválida" · 400 sin `data.id` · **500** "No pudimos procesar el aviso", para que Mercado Pago reintente.
- **Log:** una línea `[donaciones] …`, nunca con la firma ni secretos.

### `GET /api/donaciones/:id` — quien donó
- **200:** `{ donation: { id, status (pending/completed/failed/refunded), amount, currency, project_id, project_title } }`.
- **Conciliación:** con `?payment_id=` (numérico, hasta 30 dígitos), `status` es el de ese pago. Si todavía no está registrado, llama a `applyPayment(payment_id, { expectDonationId })`, también con la donación ya completada por otro pago. Consulta con la cuenta que cobró, o con `MP_ACCESS_TOKEN` si la donación es vieja. Nunca usa el `status` de la URL de vuelta.
- **Errores:** 404 "Donación no encontrada", también si es de otra persona o si quien donó borró su cuenta (`applyPayment` la sigue acreditando y revirtiendo igual).

### `applyPayment(paymentId, { expectDonationId? })` (exportada, no es un endpoint)
1. Consulta el pago a Mercado Pago, que es la única fuente de verdad.
2. Resultados que no cambian la donación:
   - `ignored`: sin `external_reference`;
   - `mismatch`: otra donación, u otra cuenta que la que cobró;
   - `unknown_donation`.
3. Devolución o contracargo perdido → `reversed`: el pago está `refunded`, o `charged_back` con un `status_detail` distinto de `in_process` (en disputa) y `reimbursed` (ganado por la ONG).
   - En una transacción, compare-and-swap `completada` → `reembolsada` en la fila que acreditó **ese** pago, y `recaudado` baja sin quedar negativo. Los otros pagos de la misma donación siguen contando.
   - Después del COMMIT avisa a la ONG (`donation_reversed`). Un pago revertido no se vuelve a acreditar.
   - La devolución parcial (el pago sigue `approved`) no se trata.
4. No aprobado → `not_approved`: solo anota `external_status` (también si una donación pendiente tiene el pago devuelto).
5. Monto o moneda distintos → `amount_mismatch`.
6. Aprobado: en una transacción, compare-and-swap `pendiente` → `completada` y `recaudado += monto` → `credited`.
   - Si la donación ya no estaba pendiente y este pago no está registrado (la persona pagó dos veces la misma preferencia): una fila nueva de `donaciones` con `donacion_original_id`, que también suma → `credited_extra`.
   - Si ya estaba registrado, también por otro aviso a la vez → `already`. La última defensa es el índice único de `external_payment_id`.
   - Esta transacción y la de una devolución empiezan igual (`takeDonation`): toman a quien donó, la ONG y el voluntariado, como un borrado (si hay uno en curso lo esperan, y el pago queda igual, sin lo que se borró), y después la donación. Así los avisos de una misma donación pasan de a uno.
7. Después del COMMIT avisa a la ONG (`donation_received`: "Recibiste una donación" o, si otro pago de la misma donación sigue acreditado, "Posible pago doble"). Si Mercado Pago o la base fallan, **lanza**.

## Cuenta de Mercado Pago de la ONG (`routes/mercadopago.js`)

Se monta en `/api/ngos/me/mercadopago`, antes que `/api/ngos`. Pide rol ngo y nunca devuelve tokens.
- **`GET`** → `{ account: null | { mp_user_id, status: 'active'|'needs_reconnect', origin: 'oauth'|'manual', expires_at }, oauth_available }`. `oauth_available` exige `MP_CLIENT_ID`, `MP_CLIENT_SECRET`, `MP_OAUTH_REDIRECT_URI` y `MP_TOKEN_KEY`.
- **`POST /connect`** → `{ authorization_url }`. Guarda el hash de un `state` de 32 bytes, que vive 10 minutos (uno por ONG) · 503 sin configuración.
- **`POST /callback`** `{ code, state }`: lo llama `/ngo/mercadopago/vuelta`, con la sesión de la ONG.
  - Consume el `state` y después, fuera de la transacción, llama a `exchangeCode`. Guarda los tokens cifrados → `{ account }`.
  - **400:** `state` inválido, de otra ONG o vencido; `invalid_grant`; token productivo.
  - **502:** otro error de Mercado Pago · **409:** la cuenta ya está vinculada a otra ONG · **503:** sin configuración.
  - El `state` queda usado aunque falle.
- **`DELETE`** → `{ disconnected }`. Mercado Pago no permite revocar desde la app.
- **Carga manual:** `MP_MANUAL_SELLER_TOKEN=… node scripts/vincular-mp-manual.js <ngo_id>`.
  - Exige el tag `test_user` y guarda origen `manual`, sin vencimiento.
  - Con `--solo-ver`, solo muestra de quién es el token.

---

## Tablas sin API y faltantes

- **Tablas sin API:** `empleados` (las fichas viejas sin cuenta; el equipo es `ngo_miembros`). `reuniones` se usa solo para las entrevistas atadas a una postulación.
- **Faltan:**
  - borrar una reseña propia (editarla es reenviar el `POST`, que es un upsert);
  - paginar el chat más allá de 300 mensajes.
