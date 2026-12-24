# BACKEND_CONTEXT.md — Arquitectura del backend

> Arquitectura, bibliotecas, flujos internos y convenciones. Cada endpoint está en `API_CONTEXT.md`; las tablas, en
> `DATABASE_CONTEXT.md`. Describe el estado actual; la versión larga del 30/10/2026, con la historia, está en `archivo/contexto-2026-10-30/`.

## 1. Estructura

Express monolítico sin capas de servicio: cada handler valida, consulta y formatea. La lógica reutilizable o pura va a `src/lib/`.

```
backend/
├── src/
│   ├── index.js          # cabeceras de seguridad, cors, json, carácter nulo, rutas, /health (con ?db=1 prueba la base), /api/stats, catálogos (/api/categorias, /roles, /habilidades), 404, errorHandler, listen
│   ├── db/index.js       # único acceso a la base (PostgreSQL): consultas y transacciones
│   ├── middleware/auth.js# requireAuth, optionalAuth, requireRole, signToken
│   ├── middleware/nullChar.js # rejectNullChar: 400 si llega un carácter nulo o medio emoji. Una vez para toda la API; un formulario con archivos que guarda un campo lo repite detrás de multer
│   ├── ws/index.js       # WebSocket (chat y aviso de notificaciones), en el mismo puerto; se autentica con el JWT
│   ├── routes/           # ver la tabla
│   └── lib/              # ver la tabla
└── scripts/
    ├── migrate.js        # DDL completo + datos base (categorías, roles, habilidades, FAQs); idempotente
    ├── seed.js           # demo idempotente; se niega con NODE_ENV=production
    └── vincular-mp-manual.js # vincula a mano una ONG con un vendedor de prueba de Mercado Pago (--solo-ver)
```

| Ruta (`src/routes/`) | Monta en | Contenido |
|---|---|---|
| `auth.js` | `/api/auth` | Registro, login, `me`, foto de perfil, borrar la cuenta; monta `authGoogle.js` y `authPassword.js` |
| `authGoogle.js` | `/api/auth/google` | Entrar y registrarse con Google |
| `authPassword.js` | `/api/auth` | Cambiar la contraseña, "¿Olvidaste tu contraseña?" y el aviso por correo |
| `projects.js` | `/api/projects` | CRUD, búsqueda, comentarios, calificaciones, KPIs, recomendaciones, estado. Exporta `fmt`, `validateProject`, `RATINGS_SELECT`, `SKILL_TO_ROLE` |
| `projectPhoto.js` | `/api/projects` | `PUT /:id/photo` (foto del voluntariado; el encuadre va en el alta y la edición) |
| `enrollments.js` | `/api/enrollments` | Postulación, aprobación con cupos, horas, entrevistas |
| `ngos.js` | `/api/ngos` | Perfil, panel, embudo, patrocinios del lado ONG. Exporta `fmtNgo` |
| `mercadopago.js` | `/api/ngos/me/mercadopago` | Vincular, ver y desvincular la cuenta de la ONG (OAuth) |
| `ngoValidacion.js` | `/api/ngos/me/validacion` | La ONG pide su validación: CUIT, personería y dos PDF privados |
| `admin.js` | `/api/admin` | Panel de administración: ver, aprobar y rechazar validaciones |
| `empresas.js` | `/api/empresas` | Perfil, patrocinios del lado empresa, panel de impacto |
| `patrocinios.js` | `/api/patrocinios` | Acuerdo negociado: puntos, versiones, aceptación, charla |
| `ngoTeam.js` | `/api/equipo` | Invitar, aceptar, salir, cambiar rol, panel del miembro |
| `companyEmployees.js` | `/api/empleados` | Empleados de la empresa: invitar con cargo, aceptar, salir; la empresa ve las horas de los activos |
| `voluntarios.js` | `/api/voluntarios` | Habilidades, perfil público, CV privado |
| `follows.js` | `/api/follows` | Seguir ONG, proyectos y voluntarios; inicio personalizado |
| `posts.js` | `/api/posts` | Momentos: hasta 5 fotos, "me gusta", moderación |
| `messages.js` | `/api/messages` | Chat 1 a 1 (REST; la entrega es por WebSocket) |
| `donaciones.js` | `/api/donaciones` | Preferencia, vuelta, aviso (webhook) y conciliación |
| `push.js` | `/api/push` | Clave pública y dispositivos con notificaciones push |
| `notifications.js`, `faqs.js` | `/api/notifications`, `/api/faqs` | Avisos en la app; asistente por palabras clave |

**Errores en un handler `async`:** Express 4 no los atrapa, y uno suelto termina el proceso. Todo va adentro del `try`, también las
validaciones; lo controla `test/unit/async-handlers.test.js`. Por lo mismo, el WebSocket y las conexiones de Postgres escuchan `error`.

| Biblioteca (`src/lib/`) | Qué hace |
|---|---|
| `accountName.js` | `displayNameSql`: con qué nombre aparece una cuenta ante los demás (chat, comentarios, acuerdo, publicaciones). Una ONG o una empresa, con el de su perfil; una persona, con `users.name` |
| `accounts.js` | Alta de una cuenta (usuario y perfil de su rol), compartida por el registro con contraseña y el de Google. `ACCOUNT_COLS`: la cuenta como la ve su dueño, igual en todo lo que la devuelve (`/auth/me`, registro, ingreso, Google, foto) |
| `googleAuth.js` | `verifyCredential`: verifica el ID token de Google. Sin `GOOGLE_CLIENT_ID`, 503 |
| `ngoValidation.js` | Estados de la validación, `verifiedSql` (la insignia se calcula, no se guarda), `dropBadgeIfChanged` (se pierde al cambiar el nombre o el CUIT revisados) y `requireAdmin` |
| `roleSlots.js` | Cupos por rol: lugares, aprobadas y el bloqueo contra dos aprobaciones a la vez (§360) |
| `authCommon.js` | `validateEmail/Name/Password` (iguales a las del frontend), `tooMany` (429), `sha256`, `appUrl` |
| `jwtSecret.js` | `resolveJwtSecret`: único lugar del secreto (obligatorio en producción) |
| `ngoAccess.js` | Rol sobre una ONG: `owner` / `coordinador` / `comunicador` / `null`; `managedNgoOfEnrollment` |
| `projectNotices.js` | A quién avisarle al cancelar un voluntariado, volver a activarlo o finalizarlo, y cuando borra su cuenta la ONG o alguien aceptado: `statusNotice`, `closingNotices` y `vacatedProjects` (dentro de la transacción), `notifyPeople`, `notifyOwners` y `emailsOf` (después) |
| `recommender.js` | Puntaje de `/projects/recommended`: 9 señales puras, `scoreProject`, `rankRecommendations` |
| `projectAssoc.js` | `attachAssoc`: roles, requisitos y categoría de varios proyectos en 3 consultas |
| `inputs.js` | `checkText()`/`firstError()`: tipo, vacío y largo de textos libres. `orKeep()`: en una edición parcial, lo que no vino queda como está. `fromTable()`: el valor de una tabla (`LEGAL_TYPES`, `ROLE_TO_DB`…) para una clave que mandó la persona; nunca `TABLA[clave]` directo. `toNumber()`: el número de un dato del body; nunca `Number(valor)` directo. `moneyError()`: la regla de los montos que carga una persona (meta, costo, destinos del dinero y puntos de patrocinio) |
| `badWords.js` | `hasBadWord`: palabras completas, sin mayúsculas ni acentos; igual a `frontend/src/lib/badWords.ts` (lo controla un test) |
| `errorHandler.js` | 400/413/415/403 con mensaje fijo en español; el resto, 500 genérico |
| `dbErrors.js` | `isUniqueViolation(err)` → 409; `isForeignKeyViolation(err)`, lo que se nombra ya no está → 404; `connectionMessage(err)`, qué mostrar si no se puede usar la base |
| `deletions.js` | El orden en que se toman las filas que un borrado de cuenta también toca: `waitForDeletions` (un pago, un acuerdo) y `takeAgreements` (el borrado). `takeTurn`: los borrados van de a uno. `forgetPerson`: los avisos de otra gente que nombran a esa cuenta |
| `rateLimit.js` | Limitador en memoria (ventana deslizante): login, registro, contraseñas, donaciones, propuestas de patrocinio, postulaciones, CV, fotos, Momentos, invitaciones, comentarios y mensajes (el chat y los acuerdos). `take([tope, clave], …)` mira y cuenta en el mismo paso, antes de cualquier `await`: si no, los pedidos que llegan juntos pasan todos. `countFailures` es lo mismo para los topes que cuentan solo los fallidos |
| `clientIp.js` | `clientIp(req)`: la dirección de quien pide, para los topes por IP. En Render (variable `RENDER`, la pone Render) es `CF-Connecting-IP`; si no, `req.ip`. Nadie más usa `req.ip` (lo controla un test) |
| `time.js` | `toMillis()`: fecha (`Date` o string) → ms |
| `sessions.js` | Cerrar las sesiones de una cuenta (`users.sesiones_desde`): `currentSession`, `closeSessions`, `closeLiveChannels` |
| `notify.js` | `notify()`: el único lugar que crea avisos (sección 6) |
| `push.js` | Push a los dispositivos (VAPID, `web-push`): `sendPush`, alta y baja. `transport.send` se reemplaza en los tests |
| `logSafe.js` | Texto seguro para los logs (sin saltos de línea inyectados) |
| `storage.js` | Cloudinary por REST: imágenes y PDF privados |
| `photoUpload.js` | Lectura de una foto multipart (`photo`), compartida por perfil y voluntariado |
| `avatar.js` | Cambio de la foto de una cuenta (y del logo) y borrado de la subida que deja de usarse |
| `email.js`, `emailTemplates.js` | Resend por REST y plantillas HTML |
| `payments.js` | Mercado Pago por REST (preferencias, pagos, OAuth, firma) |
| `sellerAccounts.js` | Único acceso a `ngo_cuentas_mp`: tokens de cada ONG, renovación |
| `tokenCrypto.js` | AES-256-GCM para los tokens de Mercado Pago |

## 2. Acceso a la base (`src/db/index.js`)

Un `pg.Pool` contra PostgreSQL 18: `query`, `run` (devuelve `changes`), `get`, `all`, `transaction` y `pool`.

- **Conexión:** con `DATABASE_URL` (producción), cifrada (`ssl: { rejectUnauthorized: false }`). Sin ella, `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER` y `DB_PASSWORD`, que por defecto son los de la base de `compose.yaml`. Importar el módulo no conecta: conecta la primera consulta.
- `get()` agrega `LIMIT 1` si falta. Si la base corta una conexión, la consulta en curso falla y el pool abre otra: el proceso sigue.
- Una conexión, nueva o libre, se espera hasta 10 s; después la consulta falla y la ruta contesta su 500. Una consulta en curso no tiene límite.

### Transacciones

```js
const outcome = await db.transaction(async (tx) => {
  const swap = await tx.run('UPDATE enrollments SET status=$1 WHERE id=$2 AND status=$3', [nuevo, id, viejo]);
  if (swap.changes === 0) return 'stale';
  await tx.run('UPDATE projects SET cupos_ocupados = cupos_ocupados + 1 WHERE id=$1', [pid]);
  return 'applied';
});
// emails, notificaciones y llamadas externas: acá, después del COMMIT
```

- COMMIT si el callback termina; ROLLBACK y se relanza el error si lanza. Devuelve lo que devuelva el callback.
- `BEGIN/COMMIT/ROLLBACK` en un cliente del pool, `READ COMMITTED`. Las transacciones corren en paralelo: contra la doble aplicación, `UPDATE` atómico o compare-and-swap mirando `changes`.
- **El adaptador lanza un error** si se usa `db.*` dentro del callback, si se anida `db.transaction` o si se usa `tx` después de terminar.
- **Orden de las filas:** una transacción que toca lo mismo que el borrado de una cuenta lo toma en su orden (cuenta, postulaciones, ONG, voluntariado y lo que cuelga de ellos); al revés, cada una puede quedar esperando a la otra. Un `INSERT` también toma las filas a las que apuntan sus claves foráneas.
- **Convención:** nada de I/O externo adentro; no envolver `tx.*` en `.catch(() => {})` (una consulta fallida aborta toda la transacción).

### Cómo llegan los tipos

| Dato | Llega como | Qué hacer |
|---|---|---|
| `SUM` / `COUNT` / `AVG` y BIGINT | **string** | `Number(x) \|\| 0` |
| Fechas (`TIMESTAMPTZ`) | **`Date`** | `toMillis()`; nunca métodos de string |
| BOOLEAN | boolean | en el SQL, comparar con `true`/`false`, nunca `1`/`0` |
| JSON y JSONB | objeto o array | usarlo directo, sin `JSON.parse` |

### Tests

`npm test` corre contra un Postgres de verdad: por defecto, el de `compose.yaml` (se cambia con `TEST_PG_HOST`, `_PORT`, `_DB`, `_USER` y `_PASSWORD`). Usa otra base, `voluntariar_test`, que se crea sola. Cada archivo crea su schema `test_<pid>_<rand>` y lo borra; nunca toca la base de desarrollo e ignora `DATABASE_URL`. Los de `test/unit/` no usan ninguna base.

## 3. Autenticación y permisos

| Función (`middleware/auth.js`) | Comportamiento |
|---|---|
| `requireAuth` | Exige `Authorization: Bearer <token>`; si no verifica, 401. Si la cuenta ya no existe o el token es de antes de `users.sesiones_desde` (`currentSession` de `lib/sessions.js`, una consulta por pedido), 401 "Tu sesión se cerró…". Deja el payload en `req.user` (`{ id, email, role, name, iat_ms, via? }`), con el `name` de hoy y no el del token |
| `optionalAuth` | Igual, pero nunca bloquea (endpoints públicos que personalizan si hay sesión); una sesión cerrada cuenta como sin sesión |
| `signToken(user, { via, at })` | Firma el JWT (`JWT_EXPIRES_IN`, 7 días por defecto; el secreto sale de `jwtSecret.js`) con `iat_ms` (§358) y `via: 'google'` si la sesión empezó con Google (lo exige el admin, §356). `at`: desde cuándo vale; el ingreso manda cuándo leyó la contraseña |
| `requireRole(...roles)` | Después de `requireAuth`: 401 sin usuario, 403 con otro rol |

**Propiedad del recurso:** se resuelve en la consulta. Si no es de la ONG de la sesión, no hay fila y se responde 404, que no revela si existe:

```js
const ngo = await db.get('SELECT id FROM ngos WHERE user_id=$1', [req.user.id]);
const recurso = await db.get('SELECT ... WHERE id=$1 AND ngo_id=$2', [req.params.id, ngo?.id]);
```

**Equipo de la ONG:** donde puede actuar un miembro (postulaciones, CV, entrevistas, horas, Momentos), el endpoint pregunta a `ngoAccess` en vez de buscar la ONG por `user_id`:
- la coordinación gestiona postulaciones, CV, entrevistas y horas;
- la coordinación y la comunicación publican Momentos;
- editar voluntariados, Mercado Pago y patrocinios sigue exigiendo la cuenta de la ONG.

## 4. Respuestas: `fmt()` y nombres de campos

La base está en español y la API en inglés. `projects.js::fmt`, `ngos.js::fmtNgo` y `empresas.js::fmtEmpresa` son **listas blancas**: un campo que no nombran no sale por la API. `fmt` además parsea `roles_json`/`requisitos_json` y deja pasar los extras del feed (`ratings`, `recent_comments`, `comments_count`, `my_enrollment_status`, `follow_source`, `follow_label`). Los demás routers importan `fmt` y `fmtNgo`, nunca los copian. `test/integration/public-columns.test.js` controla lo que sale y lo que falta.

| Concepto | Columna | Campo API |
|---|---|---|
| Proyecto | `titulo`, `descripcion`, `descripcion_full`, `foto_perfil`, `ubicacion`, `tipo` | `title`, `description`, `full_description`, `image`, `location`, `type` |
| Cupos | `cupos`, `cupos_ocupados` | `volunteers_needed`, `current_volunteers` |
| Fondos | `meta_financiera`, `recaudado`, `costo` | `funding_goal`, `current_funding`, `cost_per_person` |
| Tiempo y lugar | `horas_semanales`, `duracion`, `latitud`, `longitud`, `modalidad` | `hours_per_week`, `duration`, `latitude`, `longitude`, `modality` |
| ONG | `nombre`, `foto_perfil`, `banner`, `descripcion`, `mision`, `ubicacion` | `name`, `logo`, `cover_image`, `description`, `mission`, `location` |
| Inscripción | `mensaje` | `message` |

Un campo nuevo va a `migrate.js`, a su `fmt` y al `interface` de `api.ts` (regla 7).

**Excepción:** el **body** de `POST` y `PUT /api/projects` ya llega en inglés (`title`, `volunteers_needed`...). Verificar siempre contra `CreateVoluntariado.tsx` / `app/volunteering/projectForm.ts` (`toBody`).

## 5. Servicios externos

Los tres se usan por REST con `fetch`, sin SDK. Se llaman **por propiedad** (`storage.uploadImage`, `payments.createPreference`, `email.sendEmail`) para reemplazarlos en los tests, que nunca hablan con el servicio real.

### Cloudinary (`lib/storage.js`)
- **Firma:** parámetros ordenados por código de carácter + `api_secret`, en SHA-256. Un test la verifica contra el vector oficial.
- **Configuración:** sin `CLOUDINARY_CLOUD_NAME` / `_API_KEY` / `_API_SECRET`, las subidas responden 503 y el resto de la API anda. `CLOUDINARY_FOLDER` es opcional: es la carpeta base.
- **Carpetas por tipo (§351):** `uploadImage(buffer, kind)` con `perfiles`, `momentos` o `voluntariados`, y `uploadPdf(buffer, kind)` con `cv` o `validaciones`. Van a `<base>/<kind>` (sin base, `<kind>`), y la carpeta se manda y se firma. Lista cerrada: otro valor es `StorageError` `bad_folder` sin llamar a Cloudinary. Lo subido antes queda donde estaba: los borrados usan el `public_id` guardado, que ya incluye la carpeta.
- **Imágenes:** `uploadImage`, `deleteImage`, tipo real por la cabecera y URLs optimizadas (`thumbUrl`). `multer` con `memoryStorage`, hasta 8 MB por foto (Momentos: hasta 5).
- **CV privado (PDF):** `detectPdf` (cabecera `%PDF-`), `uploadPdf` (`type=private`, sin URL pública), `pdfDownloadUrl` (link firmado, 10 minutos) y `deletePdf`.
- Reglas de subida: AI_RULES regla 24.

### Mercado Pago (`lib/payments.js`, modo prueba)
- **Pagos:**
  - `createPreference({ donationId, title, amount, successUrl, notificationUrl, accessToken })` → `{ preferenceId, checkoutUrl }`. Un ítem en ARS; `external_reference` e idempotencia con el id de la donación; sin `marketplace_fee`.
  - `getPayment(id, { accessToken })` es la única fuente de verdad del pago.
  - Con el token de la ONG, la operación va contra su cuenta. Sin él, contra `MP_ACCESS_TOKEN`.
- **Avisos:** `verifyWebhookSignature` (con `MP_WEBHOOK_SECRET`) nunca lanza. Los avisos de prueba no validan la firma: la donación se acredita por la vuelta y la conciliación.
- **OAuth** (`MP_CLIENT_ID`, `MP_CLIENT_SECRET`, `MP_OAUTH_REDIRECT_URI`):
  - `authorizationUrl`, `exchangeCode` y `refreshAccessToken`;
  - un token con `live_mode` distinto de `false` se rechaza;
  - `getSellerUser` sirve para la carga manual.
- **Errores:** `PaymentError` con `code`: `not_configured`, `network`, `not_found`, `unauthorized`, `http`, `bad_response`, `bad_request`, `invalid_grant`, `live_token`. Nunca incluye secretos.
- **`lib/sellerAccounts.js`** (`ngo_cuentas_mp`):
  - `publicAccount`, `saveAccount` (`UNIQUE` de `mp_user_id` → `conflict`), `deleteAccount`, `acceptsDonations` (en un listado, `acceptsDonationsSql`), `findNgoByMpUser`.
  - **`getValidToken(ngoId)`:** renueva si faltan menos de 7 días para el vencimiento. Hay una renovación por ONG por proceso (`Map` de promesas) y un compare-and-swap sobre `version` entre procesos.
  - Si Mercado Pago rechaza la renovación, la cuenta queda `requiere_reconexion` y la ONG recibe el aviso `mp_reconnect_needed`. Si el error es transitorio, sigue con el token actual.
- **`lib/tokenCrypto.js`:** AES-256-GCM con `MP_TOKEN_KEY` (32 bytes en base64). Formato `v1:<iv>:<tag>:<cifrado>`, con el `ngo_id` como dato asociado.

### Resend (`lib/email.js`)
Nunca lanza: un mail que falla vuelve como `{ ok: false, error }`. Espera a Resend 10 s como máximo, porque hay pedidos que esperan el resultado (borrar la cuenta, validar una ONG). La configuración se lee en cada envío.

| Variable | Efecto |
|---|---|
| `RESEND_API_KEY` | Sin ella, los mails se omiten. Los tests la fijan en `''` |
| `EMAIL_FROM` | Remitente; por defecto `Sumate <onboarding@resend.dev>` |
| `EMAIL_REDIRECT_TO` | Modo prueba: todo va a esa casilla, con el destinatario real en el asunto. Si no parece un email, no se manda nada |

Con `onboarding@resend.dev`, Resend solo entrega a la casilla de la cuenta (403 `Testing domain restriction`). Para mandar a cada usuario hace falta un dominio verificado.

## 6. Notificaciones

Todas se crean con `notify(userId, type, title, body, data)` de `lib/notify.js`: guarda la fila y, ya guardada, manda `{ type: 'notification', kind: type }` por el WebSocket a las conexiones abiertas del destinatario (`sendToUser`). Ningún otro archivo inserta en `notifications` (lo controla `notifications-push.test.js`). Un aviso que nombra a una persona lleva su id en `data` (`user_id`): así se va si ella borra su cuenta.

- Se llama después de la operación principal y del COMMIT (regla 21), nunca dentro de `db.transaction()`.
- Si el alta falla, `notify` lo deja en el log, rechaza y no avisa. Casi todos los que llaman lo ignoran con `.catch(() => {})`: no se reintenta.
- **Push (§365):** después del WebSocket, `notify` llama a `sendPush` de `lib/push.js` sin esperarlo: título (120) y texto (300) a todos los dispositivos de la cuenta, cifrados. Un 404/410 borra el dispositivo; otro error se registra sin el `endpoint`. Los mensajes del chat no pasan por `notify`: no mandan push.
  - Variables: `VAPID_PUBLIC_KEY` y `VAPID_PRIVATE_KEY` (sin las dos, no hay push) y `VAPID_SUBJECT` (opcional; por defecto `APP_URL`). Cambiarlas obliga a cada persona a activar de nuevo.
  - `closeLiveChannels` (`lib/sessions.js`) borra los dispositivos al cerrar las sesiones de una cuenta.
- El aviso lleva solo el tipo. Como las conexiones están en memoria, sirve con un solo proceso.

## 7. Problemas conocidos

- **Rutas después de `module.exports`:** `projects.js` registra las de los KPIs después de exportar el router. Andan igual: es el mismo objeto.
- **`attachAssoc` repetido:** el mismo bloque sigue copiado en `GET /api/follows/project` y `/feed`.
- **Sin paginación real:** el `limit` por defecto es 20 y el tope 500, que es lo que pide Explorar.
- **Búsquedas sin índice:** `ILIKE` sobre título y descripción hace un recorrido completo.
- **Notificaciones silenciosas:** si fallan, solo queda en el log.
