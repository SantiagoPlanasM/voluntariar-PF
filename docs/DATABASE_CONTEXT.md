# DATABASE_CONTEXT.md — Esquema de la base

> La única fuente del esquema es `backend/scripts/migrate.js`, que es idempotente (`CREATE TABLE IF NOT EXISTS` y
> `addColumnIfNotExists`, regla 12; la única restricción que cambia es la de `donaciones.user_id`, sección 3). PostgreSQL 18
> en desarrollo, en los tests y en producción. Describe el estado actual;
> la versión larga del 30/10/2026, con la historia de cada columna, está en `archivo/contexto-2026-10-30/`.

## 0. Tipos

| En `migrate.js` | Definición |
|---|---|
| `UUID_PK` | `TEXT PRIMARY KEY DEFAULT gen_random_uuid()` |
| `NOW` | `TIMESTAMPTZ DEFAULT NOW()`; llega como `Date` |

- Las tablas con entidad propia usan `id TEXT` (UUID). Las altas lo generan con `crypto.randomUUID()` y releen por id (regla 23).
  - Usan el default las que no lo necesitan: los perfiles (`voluntarios`, `ngos`, `empresas`), `notifications`, `requisitos`, `ratings`, los roles y categorías que se crean al publicar, y `enrollments`, que se relee por su UNIQUE de persona y voluntariado.
- Las tablas N:M tienen PK compuesta.
- Cuatro tienen otra PK: los dos tokens de un solo uso y `mp_oauth_states`, el hash del código; `ngo_cuentas_mp`, el `ngo_id`.
- `created_at` no identifica una fila (regla 23), y para ordenar lleva un desempate: dos filas de una misma transacción tienen la misma fecha.

## 1. Tablas

| Grupo | Tablas |
|---|---|
| Usuarios y perfiles | `users`, `voluntarios`, `ngos`, `empresas`, `ngo_miembros` (equipo de la ONG), `empresa_voluntarios` (empleados de la empresa), `ngo_validaciones`, `empleados` (fichas sin cuenta, sin API ni uso) |
| Catálogos | `categorias`, `habilidades`, `roles`, `faqs` |
| Voluntariados | `projects`, `requisitos`, `kpis`, `project_categorias`, `project_roles`, `project_destinos` (a qué se destina el dinero) |
| Participación | `enrollments`, `reuniones` (entrevistas), `comments`, `ratings` |
| Social | `ngo_follows`, `project_follows`, `volunteer_follows`, `messages`, `notifications`, `push_subscriptions`, `posts`, `post_media`, `post_likes` |
| Dinero | `donaciones`, `ngo_cuentas_mp`, `mp_oauth_states` |
| Patrocinio | `empresa_voluntariados`, `patrocinio_puntos`, `patrocinio_mensajes`, `patrocinio_cambios` (historial), `patrocinio_aceptaciones`, `patrocinio_retiros` |
| Perfil N:M | `ngo_categorias`, `empresa_categorias`, `voluntario_habilidades` |
| Seguridad | `account_deletion_tokens`, `password_reset_tokens` |

## 2. Columnas

Notación: `FK→tabla` con su `ON DELETE` (CASCADE si no se dice otra cosa). Todas tienen `created_at`, salvo `ngo_categorias`, `empresa_categorias`, `project_categorias`, `project_roles`, `voluntario_habilidades` y `patrocinio_retiros`; las marcadas con `upd` tienen también `updated_at`.

### Usuarios y perfiles
- **`users`** (upd): id · name NOT NULL · email NOT NULL UNIQUE · password (hash bcrypt) · role (`volunteer`/`ngo`/`company`, default `volunteer`) · avatar · avatar_provider_id · bio · location · google_sub (UNIQUE, NULL sin Google; §314) · sesiones_desde (BIGINT, ms; los tokens emitidos antes no valen; NULL = nunca se cerraron; §358).
  - `avatar` es **la foto de la persona**: la usan el chat, Momentos y comentarios. La escriben `PUT /api/auth/me` y `/me/photo`.
  - `avatar_provider_id`: id de Cloudinary de esa foto si se subió acá, para borrarla cuando deja de usarse (`lib/avatar.js`). NULL si es una URL o si se subió antes de que existiera la columna (2026-12-23). Nunca sale en la API.
- **`voluntarios`** (upd): id · user_id UNIQUE FK→users · nombre · apellido · descripcion · ubicacion · foto_perfil · banner · cv_url · followers.
  - **`cv_url` guarda el `public_id` de un PDF privado de Cloudinary, no una URL.** Ninguna respuesta lo expone.
  - `foto_perfil` es una copia del registro que nada actualiza; la foto real es `users.avatar`.
- **`ngos`** (upd): id · user_id UNIQUE FK→users · nombre NOT NULL · descripcion · foto_perfil · banner · mision · alias UNIQUE · ubicacion · founded · followers (≥ 0) · cuit · transparencia_url.
  - `cuit` se guarda normalizado (`XX-XXXXXXXX-X`, con dígito verificador válido) y `transparencia_url` es https. Son públicos (`cuit`, `transparency_url`) y **no son una verificación**.
- **`empresas`** (upd): id · user_id UNIQUE FK→users · nombre · descripcion · mision · ubicacion · foto_perfil · banner · industria · followers.
- **`ngo_miembros`** (upd): id · ngo_id FK→ngos · user_id FK→users (un voluntario) · rol (`coordinador`/`comunicador`) · estado (`invitado`/`activo`, default `invitado`) · invitado_por FK→users SET NULL · `UNIQUE(ngo_id, user_id)`.
  - El dueño no está acá: es `ngos.user_id`.
  - Solo cuentan los `activo` (`lib/ngoAccess.js`), y una persona puede estar en varias ONG.
- **`empresa_voluntarios`** (upd, §355): id · empresa_id FK→empresas · user_id FK→users (un voluntario) · cargo (opcional) · estado (`invitado`/`activo`, default `invitado`) · invitado_por FK→users SET NULL · `UNIQUE(empresa_id, user_id)`. Todavía no reserva cupos.
- **`ngo_validaciones`** (upd): id · ngo_id UNIQUE FK→ngos · cuit (normalizado) · personeria (`asociacion_civil`/`fundacion`/`cooperativa`/`mutual`/`otra`) · estatuto_id · constancia_id · estado (`en_revision`/`aprobada`/`rechazada`, default `en_revision`) · motivo · revisado_por FK→users SET NULL · revisado_at.
  - `estatuto_id` y `constancia_id` son `public_id` de PDF **privados** de Cloudinary, como `cv_url`; ninguna respuesta los expone.
  - `rechazada` sin `revisado_at` no es un rechazo (un admin siempre deja la fecha): la ONG estaba validada y cambió el nombre o el CUIT. `motivo` dice qué cambió y la API la muestra como `outdated`.
  - "Validada" no se guarda en `ngos`: la insignia se calcula con `EXISTS` sobre `estado = 'aprobada'`. Los admins no son un rol: salen de `ADMIN_EMAILS`, y solo con sesión iniciada con Google.
- **`empleados`**: id · ngo_id FK→ngos · nombre · apellido · email · foto_perfil · rol (`coordinador`/`comunicador`/`admin`/`otro`). Es el directorio viejo: sin API ni pantalla, la tabla queda en la base sin uso (no se borra para no perder datos).

### Catálogos
- **`categorias`**: id · nombre UNIQUE · descripcion · icono. **`habilidades`** y **`roles`**: id · nombre UNIQUE · descripcion.
- **`faqs`**: id · categoria · pregunta · respuesta · keywords (todas NOT NULL salvo categoria) · orden · activo (BOOLEAN).

### Voluntariados
- **`projects`** (upd): id · ngo_id FK→ngos · titulo, descripcion, ubicacion NOT NULL · descripcion_full · foto_perfil · banner · alias UNIQUE · fechas `fecha_inicio`, `fecha_fin` (TEXT `YYYY-MM-DD`) y horas `hora_inicio`, `hora_fin` (TEXT `HH:MM`, hora de Argentina; §315), todas opcionales · followers.
  - **Tipo y estado:** `tipo` (`fugaz`/`sostenido`, default `fugaz`) · `status` (`active`/`completed`/`cancelled`).
  - **Cupos:** `cupos` y `cupos_ocupados` (≥ 0). **No hay CHECK de `cupos_ocupados <= cupos`**: lo impone el código (regla 20). Con roles, `cupos` es la suma de `project_roles.cantidad` (§360).
  - `recibe_si_completo` (BOOLEAN, default false; §360): se puede postular con el voluntariado o el rol completos. En la API, `accepts_when_full`.
  - **Fondos:** `meta_financiera`, `recaudado`, `costo` (REAL ≥ 0).
  - **Duración:** `horas_semanales` (> 0, para `sostenido`) y `duracion` (para `fugaz`). Las dos se validan en la app.
  - **Lugar:** `latitud` y `longitud` (REAL) · `modalidad` (`presencial`/`remoto`/`hibrido`, default `presencial`). El frontend lee `modality` tal cual, nunca la infiere del texto.
  - **Foto:**
    - `foto_provider_id`: id de Cloudinary de la foto subida, para borrarla al reemplazarla. Nunca sale en la API.
    - `foto_posicion` (`arriba`/`centro`/`abajo`, default `centro`): en la API, `image_position` = `top`/`center`/`bottom`.
- **`requisitos`**: id · project_id FK · descripcion NOT NULL · cantidad (> 0, default 1) · tipo (default `general`).
- **`kpis`**: id · project_id FK · nombre NOT NULL · descripcion · valor REAL · tipo_valor (`numero`/`porcentaje`/`texto`/`booleano`; la API ya no acepta `texto`) · unidad · fecha.
- **`project_roles`**: (project_id, rol_id) · cantidad (> 0): los lugares del rol (§360). Los aprobados con el rol no tienen contador: se cuentan (`lib/roleSlots.js`), y nunca pasan de `cantidad`. **`project_categorias`**: (project_id, categoria_id).
- **`project_destinos`** (§359): id · project_id FK→projects CASCADE · concepto NOT NULL · monto REAL NOT NULL (> 0) · orden INTEGER (default 0, desde 0 en el orden de carga). La lista se reemplaza entera al crear o editar el voluntariado; en la API es `money_uses: [{ concept, amount }]`.

### Participación
- **`enrollments`** (upd): id · user_id FK→users · project_id FK→projects · status (`pending`/`approved`/`rejected`/`cancelled`) · mensaje (en la API, `message`) · horas_realizadas (≥ 0) · telefono · `UNIQUE(user_id, project_id)`.
  - `telefono` es opcional y sale como `phone`. La ONG lo ve solo con la postulación `pending` o `approved`.
  - `rol_id` FK→roles SET NULL (§360): el rol que eligió o le asignó la ONG; `null` = "Donde haga falta". Cuenta solo si el rol sigue en `project_roles` del voluntariado.
- **`reuniones`** (entrevistas, upd): id · enrollment_id FK→enrollments · user_id, project_id FK (los llena el backend desde la postulación) · fecha (`YYYY-MM-DD`) · horario (`HH:MM`) · link · lugar · nota · estado (`programada`/`realizada`/`cancelada`) · empleado_id FK→empleados SET NULL (sin uso).
  - Índice único parcial: una sola `programada` por postulación.
- **`comments`**: id · project_id FK · user_id FK · comment NOT NULL.
- **`ratings`**: id · project_id FK · user_id FK · rating (1–5) · comment · `UNIQUE(user_id, project_id)`. El `INSERT … ON CONFLICT (user_id, project_id) DO UPDATE` de la API depende de ese UNIQUE: no sacarlo.

### Social
- **`ngo_follows`** (user_id, ngo_id), **`project_follows`** (user_id, project_id) y **`volunteer_follows`** (follower_id, following_id, con CHECK de que sean distintos).
- **`messages`**: id · sender_id FK · receiver_id FK · body NOT NULL · read (BOOLEAN) · client_id (el id que el cliente le puso a ese envío; NULL si no mandó). El único `idx_messages_client` sobre `(sender_id, client_id)` es lo que impide que un reintento quede repetido.
- **`notifications`**: id · user_id FK · type · title · body · read (BOOLEAN) · data (JSONB; se guarda con `JSON.stringify` y se lee como objeto).
- **`push_subscriptions`** (§365): id · user_id FK (CASCADE) · endpoint UNIQUE · p256dh · auth. Un dispositivo con push por fila. Se borran al desactivar, al cerrar las sesiones de la cuenta (§358) y cuando el servicio de push responde 404/410.
- **`posts`** (Momentos): id · user_id FK · project_id FK · caption (≤ 500 por la API).
  - Pueden publicar quien tiene la inscripción aprobada, la ONG dueña y su equipo activo (coordinación y comunicación). El límite de 10 por hora se impone en la ruta.
- **`post_media`**: id · post_id FK · url (base de Cloudinary, sin transformaciones) · provider_id (nunca sale en la API) · position · width · height.
- **`post_likes`**: PK (post_id, user_id); la API usa `ON CONFLICT DO NOTHING`.

### Dinero
- **`donaciones`**: id · user_id FK→users SET NULL (NULL = quien donó borró su cuenta) · project_id FK SET NULL · ngo_id FK SET NULL · monto (> 0, REAL: pesos enteros) · fecha · estado (`pendiente`/`completada`/`fallida`/`reembolsada`; `reembolsada` = devolución o contracargo perdido del pago que la acreditó, y ya no suma a `projects.recaudado`).
  - **Columnas de Mercado Pago:**
    - `external_id`: la preferencia.
    - `external_payment_id`: el pago que la acreditó. Único: un pago acredita una sola fila.
    - `donacion_original_id` FK→donaciones SET NULL: solo en la fila de un pago de más de la misma donación (la persona pagó dos veces); dice de cuál. NULL en las demás.
    - `external_status` y `moneda` (`ARS`).
    - `cobrador_mp_user_id`: la cuenta de la ONG con la que se cobró; NULL es la cuenta de la app.
  - **El default `completada` no se usa:** la donación nace `pendiente`, y solo `applyPayment` acredita un pago (compare-and-swap, o la fila de un pago de más, + `recaudado`, en una transacción). La conciliación y el aviso solo aceptan un pago leído con la misma cuenta que cobró.
- **`ngo_cuentas_mp`** (upd): ngo_id PK FK→ngos · mp_user_id UNIQUE · access_token_cifrado · refresh_token_cifrado (NULL si es manual) · expires_at (ISO) · estado (`activa`/`requiere_reconexion`) · origen (`oauth`/`manual`) · version.
  - Tokens cifrados con AES-256-GCM. Solo la toca `lib/sellerAccounts.js` y ningún endpoint la devuelve.
- **`mp_oauth_states`**: state_hash PK · ngo_id FK · expires_at (10 minutos). De un solo uso, a lo sumo uno por ONG.

### Patrocinio
- **`empresa_voluntariados`** (upd): PK (empresa_id, project_id) · aporte (≥ 0) · estado (`propuesto`/`aceptado`/`rechazado`) · mensaje · version · acepta_empresa_version · acepta_ong_version.
  - `version` sube con cada cambio de los puntos. El acuerdo se cierra cuando las dos aceptaciones coinciden con `version`.
- **`patrocinio_puntos`** (upd): id · (empresa_id, project_id) FK compuesta a `empresa_voluntariados` · lado (`empresa`/`ong`) · tipo (`dinero`/`insumos`/`voluntarios`/`difusion`/`otro`) · detalle (≤ 300) · monto (> 0; solo `dinero`, privado de las partes) · autor_id FK SET NULL · editor_id FK SET NULL (quién lo editó por última vez, §324).
- **`patrocinio_mensajes`**: id · (empresa_id, project_id) FK compuesta · lado · autor_id FK SET NULL · cuerpo (≤ 1000) · created_at, que pone el código con milisegundos para ordenar la charla.
- **`patrocinio_cambios`** (§324): id · (empresa_id, project_id) FK compuesta CASCADE · version · accion (`agrega`/`edita`/`quita`) · punto_id (sin FK: el registro de un punto borrado se queda) · lado · tipo/detalle/monto `_antes` y `_despues` (null del lado que no aplica) · autor_id FK SET NULL · created_at (con milisegundos, del código) · orden (posición en su lote, §328). Se escribe en la misma transacción que el cambio del punto.
- **`patrocinio_aceptaciones`** (§324): id · (empresa_id, project_id) FK compuesta CASCADE · lado · version · autor_id FK SET NULL · created_at. Una por lado y versión (`INSERT … WHERE NOT EXISTS`, dentro de la transacción que acepta). Los acuerdos de antes de §324 no tienen historial previo.
- **`patrocinio_retiros`**: PK (empresa_id, project_id), los dos FK CASCADE · version. Hasta qué versión llegó la última propuesta que la empresa retiró de ese voluntariado: retirar borra la fila de `empresa_voluntariados` con todo lo suyo, y la propuesta siguiente arranca en esa versión + 1.

### Perfil N:M y seguridad
- **`ngo_categorias`**, **`empresa_categorias`**: (dueño, categoria_id). **`voluntario_habilidades`**: (user_id, habilidad_id) · nivel (`basico`/`intermedio`/`avanzado`).
- **`account_deletion_tokens`** y **`password_reset_tokens`**: token_hash PK (sha256; el código en claro nunca se guarda) · user_id FK · expires_at (ISO calculado en JS; reset: 1 hora).
  - Un pedido nuevo borra los anteriores del usuario. En el reset, usar uno borra todos.

## 3. Borrado

- **Todo es borrado físico en cascada,** sin soft-delete. Borrar un `user` elimina su perfil, sus proyectos (si es ONG, con sus postulaciones, comentarios, KPIs, etc.), sus postulaciones, mensajes, avisos, seguimientos y Momentos.
- **Excepciones con `SET NULL`:** `donaciones.user_id`, `.project_id`, `.ngo_id` y `.donacion_original_id`, `enrollments.rol_id`, `reuniones.empleado_id`, `ngo_validaciones.revisado_por`, `patrocinio_puntos.editor_id`, y los `autor_id` / `invitado_por`.
  - **Una donación no se borra con la cuenta de quien donó:** queda sin la persona, así `recaudado` se explica y una devolución posterior resta. Una base de antes de 2026-12-23 la borraba en cascada: `migrate.js` le cambia esa restricción una sola vez.
- **Archivos de Cloudinary:** la base no los borra. Lo hacen las rutas: borrar un voluntariado borra su foto y las de sus Momentos; borrar la cuenta borra el CV, su foto de perfil, los Momentos y, si es ONG, las fotos de sus voluntariados y los PDF de su validación; cambiar la foto de perfil borra la anterior. Las de perfil subidas antes de `avatar_provider_id` quedan.

## 4. Índices

- **users:** el único `idx_users_google_sub` sobre `google_sub` (los NULL no chocan).
- **projects:** `ngo_id`, `status`, `tipo`, `ubicacion`.
- **enrollments:** `user_id`, `project_id`, `status`.
- **Del contenido de un proyecto:** `comments`, `ratings`, `requisitos`, `kpis`, `project_destinos`, `reuniones` (`project_id`, `user_id`, `enrollment_id` y el único parcial `idx_reuniones_una_programada`).
- **Avisos y chat:** `notifications` (`user_id`, `read` y `(user_id, created_at DESC)`, que da la lista ya ordenada; el de `user_id` solo quedó de más); `push_subscriptions(user_id)`; `messages` (`sender_id`, `receiver_id`, `created_at` y el único `idx_messages_client` sobre `(sender_id, client_id)`).
- **Dinero:** `donaciones` (`user_id`, `project_id`, `external_id`, `donacion_original_id` y el único `idx_donaciones_pago` sobre `external_payment_id`); `mp_oauth_states(ngo_id)`.
  - Si `migrate.js` encuentra un pago en más de una fila, no puede crear `idx_donaciones_pago`: lo avisa con los ids y sigue. Se crea en la próxima corrida sin repetidos.
- **Momentos:** `posts` (`created_at`, `project_id`, `user_id`); `post_media(post_id)`; `post_likes(user_id)`.
- **Patrocinio:** `empresa_voluntariados(estado)`; `patrocinio_puntos` y `patrocinio_mensajes` sobre `(empresa_id, project_id)`; `patrocinio_cambios` y `patrocinio_aceptaciones` sobre `(empresa_id, project_id, version)`.
- **Resto:** `volunteer_follows` (`follower_id`, `following_id`); `faqs` (`activo`, `categoria`); `empleados(ngo_id)`; los dos de tokens (`user_id`).

No hay índices de texto: las búsquedas `ILIKE` sobre título y descripción recorren la tabla.

## 5. Seed (`backend/scripts/seed.js`)

- Es idempotente, con ids legibles (`user-vol-1`, `ngo-1`, `proj-1`) y contraseña `Password1` (las credenciales están en el `README.md` de la raíz). Carga voluntarios, ONG, una empresa, 12 proyectos con roles y requisitos, postulaciones, reseñas, seguimientos entre voluntarios y el equipo de Sustentando (`ngo_miembros`: Sofía, `user-vol-4`, coordinadora activa; Lucía, invitada a Comunicación). Sofía está solo para eso: los tests usan a María, Juan y Lucía como voluntarios sin acceso al equipo. No carga mensajes, Momentos, donaciones ni patrocinios.
- **No corre en producción:** con `NODE_ENV=production` sale con código 1 antes de abrir la base. Para una base local con ese `.env`: `NODE_ENV=development npm run db:seed`.

## 6. Problemas conocidos

- Sin registro de migraciones (`schema_migrations`): `migrate.js` se puede volver a correr, pero no hay forma de saber qué cambios ya se aplicaron.
- `cupos_ocupados <= cupos` no tiene CHECK.
- Sin soft-delete ni auditoría.
- Sin índices de texto (`pg_trgm`) para la búsqueda.
