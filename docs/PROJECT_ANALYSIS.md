# PROJECT_ANALYSIS.md — Bitácora

> Una sección corta (hasta 10 líneas) cuando hubo una decisión, un error que enseña algo o algo sin verificar que haya que
> retomar. Lo demás va en el mensaje del commit. Las secciones se citan como "§N" en todo el repo: no renumerar. Las
> §1–§366, una por cambio, están archivadas sin cambios en [`archivo/bitacora/`](archivo/bitacora/). Para encontrar una:
> `grep -n "^## 123[.–]" docs/archivo/bitacora/*.md`. Índice de toda la documentación: [`README.md`](README.md).

## Índice de lo archivado

| Secciones | Archivo | Etapa |
|---|---|---|
| §1–§33 | [`001-033-analisis-y-roadmap`](archivo/bitacora/001-033-analisis-y-roadmap.md) | Análisis inicial (§1–§12: fortalezas, bugs, prioridades) y funcionalidades del roadmap: KPIs, habilidades, chat, emails, recomendaciones, empresas, patrocinio, chatbot, seguimiento |
| §34–§50 | [`034-050-infraestructura-y-momentos`](archivo/bitacora/034-050-infraestructura-y-momentos.md) | Transacciones, `test:pg`, fechas en Postgres, Node 22, `npm audit`, Momentos con fotos |
| §51–§105 | [`051-105-revision-1`](archivo/bitacora/051-105-revision-1.md) | Arreglos de la revisión de código (`archivo/REVISION.md`: B, F, T, D) y decisiones del usuario |
| §106–§161 | [`106-161-revision-2`](archivo/bitacora/106-161-revision-2.md) | Segunda pasada (S1–S10, A1–A7) y verificación en producción |
| §162–§182 | [`162-182-plan-de-cierre`](archivo/bitacora/162-182-plan-de-cierre.md) | Plan de cierre (`archivo/PLAN_FALTANTE.md`): foto, CV, donaciones con Mercado Pago, borrar la cuenta, privacidad |
| §183–§214 | [`183-214-tp-calidad`](archivo/bitacora/183-214-tp-calidad.md) | TP de Calidad: CI, SonarCloud, deploy con smoke y E2E, k6, defectos, métricas, informe |
| §215–§238 | [`215-238-marketplace-y-sonar`](archivo/bitacora/215-238-marketplace-y-sonar.md) | Marketplace de Mercado Pago (cada ONG cobra en su cuenta), SonarCloud en 0, validaciones |
| §239–§260 | [`239-260-rediseno-y-mapas`](archivo/bitacora/239-260-rediseno-y-mapas.md) | Rediseño (DESIGN 1.1), sesión exploratoria y contraste, mapas, administrar un voluntariado, puesta al día |
| §261–§299 | [`261-299-cierre`](archivo/bitacora/261-299-cierre.md) | Entrevistas (§261–§262), patrocinio como acuerdo (§263–§267), calendario y certificado (§268–§271), contraseñas (§272–§278), recomendaciones (§280), foto, carga horaria, embudo y transparencia (§282–§286), Sonar y recomendador (§287–§288), Cloudinary (§289), teléfono (§291), equipo de la ONG (§293–§296), encuadre (§297), refactors del frontend (§298–§299) |
| §300–§366 | [`300-366-plan-de-febrero`](archivo/bitacora/300-366-plan-de-febrero.md) | Documentación compactada (§300), equipo de la ONG (§301–§307), base en Neon (§310), devoluciones y desvinculación de Mercado Pago (§311, §313), Google y Calendar (§314–§316), validación de ONG (§317–§318), postulaciones y Panel de la ONG (§319–§322), acuerdo de patrocinio por versiones (§324–§329), revisión contra `DESIGN.md` (§330–§348), Cloudinary por carpetas (§351), empleados de la empresa (§355, §361), sesiones y admin (§356, §358), destino del dinero (§359), cupos por rol (§360), PWA y nombre Sumate (§365–§366) |

## 367. Menos instrucciones, bitácora corta y errores sin atrapar en la API

- **Decidido con el usuario (22/12):** `CLAUDE.md`, sin conteos, sin pendientes y sin lo que ya dice `AI_RULES.md`; la bitácora, con esta forma; `PLAN_FEBRERO.md`, solo lo pendiente; mutation testing, para plata, cupos, permisos y concurrencia; Postgres local, cuando el cambio lo toca (el CI corre todo igual). Por qué: con los modelos de hoy, lo repetido, lo viejo y lo contradictorio confunde, y pedir verificaciones de más alarga sin mejorar ([memoria](https://code.claude.com/docs/en/memory), [prompts](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-5)).
- **API:** lo que falla fuera del `try` de un handler `async`, o un `error` sin escuchar en un WebSocket o en una conexión de Postgres, termina el proceso. Quedó cubierto, y `test/unit/async-handlers.test.js` controla las rutas nuevas.
- **`overrides` de `parse5` en el frontend:** `jsdom` 25 pide la 7, que tiene un aviso en `npm audit`. `jsdom` 27 ya usa la 8, pero rompe 18 tests que buscan por nombre accesible. Se saca al actualizar `jsdom`.
- **⚠️ NO verificado:** nada en el navegador (no cambió ninguna pantalla).

## 368. Pruebas en etapas y pull requests (pipeline, paso 1 de 4)

- **Decidido con el usuario y su compañero (22/12), en este orden:** 1) etapas, pull requests y `main` protegida; 2) Docker y solo Postgres; 3) end to end en un navegador; 4) sitio de prueba y aprobación antes de producción. Por qué: los errores llegaban primero a `main` (4 de las últimas 40 corridas), y con SQLite se prueba y se explica un motor que la web no usa.
- **El pull request es obligatorio; la aprobación de otra persona, no:** con dos personas, y una que commitea poco, trabaría todo. La rama tiene que estar al día con `main`: dos cambios que andan por separado se pueden romper juntos.
- **`main` exige un solo control, "Todo en verde"**, así la protección no se toca cada vez que cambia un trabajo. Corre siempre y mira el resultado de todos, porque para GitHub un trabajo salteado cuenta como aprobado. Comprobado con un test roto a propósito (run 51170861912): se corta en 30 s y el control queda en rojo.
- **Costo:** ninguno a la vista. La primera corrida en etapas tardó 232 s; la última sin etapas, 233.

## 369. Docker: la misma imagen para probar y para publicar (pipeline, paso 2 de 4)

- **La imagen de la API** lleva Node, las librerías y el código, y corre en modo producción. Es la que se va a publicar en el paso 4; hasta entonces, Render compila por su cuenta.
- **La del sitio es solo para las pruebas y `compose.yaml`.** En Render sigue como sitio estático: un servicio con imagen, en el plan gratis, se duerme a los 15 minutos sin visitas y tarda cerca de un minuto en despertar.
- **Sin claves adentro:** `.dockerignore` dice qué entra, no qué queda afuera, así un archivo nuevo no se cuela. El CI pone un `.env` de mentira y controla que no esté; sin el `.dockerignore`, ese control lo encuentra.
- **El smoke mira dos cosas más, también en producción:** que la API acepte al sitio (CORS) y que el sitio apunte a esa API. Comprobado con las dos mal puestas a propósito.
- **Para el paso 4 (documentación de Render, sin probar):** el deploy hook acepta la imagen por digest (`imgURL`), pero un deploy posterior sin ese dato usa la que diga la configuración del servicio. Para volver atrás, la imagen vieja tiene que seguir en `ghcr.io`.
- **Un pull request entra como un solo commit:** en GitHub quedó habilitado nada más "Squash and merge".

## 370. Una sola base: PostgreSQL en todos lados (pipeline, paso 2 de 4)

- **Por qué se sacó SQLite:** se programaba y se probaba con un motor que la web no usa. Había fallas que solo aparecían en producción (fechas, `COUNT` como texto, mayúsculas en las búsquedas), `GET /api/projects` estaba escrito dos veces y `npm test` no podía ver una carrera.
- **Lo que cuesta:** para programar y para los tests hace falta la base levantada (`docker compose up -d db`). Los unitarios no la usan.
- **Los tests nunca van a producción:** usan la base `voluntariar_test`, que se crea sola, aunque el `.env` tenga `DATABASE_URL`. `test-database.test.js` lo controla.
- **Dos tests veían su error solo en SQLite,** donde dos altas del mismo segundo empataban (§40). Ahora le adelantan la fecha a una fila. Comprobado con el código viejo: se ponen en rojo.
- **El esquema es el mismo:** `pg_dump` de lo que crea `migrate.js` antes y después, sin diferencias.
- **Carga en producción, 10 usuarios durante 2 minutos (run 51203660942):** p95 de 102 ms, sin errores; en octubre, 419. El freno que impedía correrla después del 25/10 cuidaba la presentación del 5/11: ahora es el 31/01/2027.
- **La prueba de carga de octubre medía SQLite,** que corre adentro de la API: 3 ms de p95. Con Postgres (run 51191464084) son 94 ms hasta 50 usuarios y 49 ms con 20 usuarios durante 10 minutos, sin errores y dentro de los límites (500 y 300 ms). Con el mismo Postgres, el código de antes y el de ahora tardan lo mismo.

## 371. End to end: la app usada desde un navegador (pipeline, paso 3 de 4)

- **Por qué:** ninguna prueba abría la app. Las de pantallas simulan la API y el navegador, y ese navegador no dibuja: no ve un botón tapado ni dos partes que no se entienden.
- **Siete pruebas, cada una en compu y en celular,** contra las mismas imágenes de Docker del paso 2. Son pocas a propósito: cubren los recorridos completos, no lo que ya miran los otros niveles.
- **Carpeta aparte (`e2e/`), una sola librería (Playwright) y el Chrome ya instalado** en la PC y en el servidor del CI: no se baja otro navegador ni cambia lo que instalan la API y el sitio.
- **Sin reintentos ni esperas fijas:** una prueba que falla a veces se arregla. Para lo que llega en vivo, espera a que el servidor avise que la conexión está abierta.
- **Comprobado rompiendo la app:** sin aviso en vivo, sin chat en vivo, sin control de cupos y aceptando cualquier contraseña, fallan solo las cuatro pruebas que pasan por ahí. En el CI (run 51208712779), con el botón de inscribirse tapado por la barra del celular, las etapas 1 y 2 dan verde y la 3 frena el cambio.
- **Las capturas las mira una persona:** compararlas solas, píxel por píxel, frenaría también los cambios buscados.
- **No cubren** lo que necesita claves: Google, Mercado Pago (tiene su E2E después del deploy), subir archivos y mails. Tampoco otros navegadores ni un celular real.

## 372. Que un corte no se note: chat, avisos, sesión y errores de red

- **El chat se pone al día con el aviso `connected` del servidor, no al abrirse el socket:** la conexión se anota después de revisar la sesión, y lo que se guardaba en el medio no llegaba. Va también en la primera: cuesta repetir 2 o 3 pedidos chicos.
- **La sesión guardada vale hasta que la API diga que no:** con la API dormida, seis pantallas y la barra pedían iniciar sesión con la sesión iniciada. Los permisos los sigue dando el backend.
- **El corte de red tiene su error (`NetworkError`), que extiende `TypeError`:** las pantallas que muestran `e.message` quedaron en castellano sin tocarlas. Con la API apagada, 17 de 28 casos salían en inglés; ahora, ninguno.
- **La prueba end to end corta la conexión en vivo de una persona,** no la API: las demás corren a la vez.
- **Un test fallaba a veces, también en `main`** (8 de 40 con la PC cargada): miraba qué pestaña estaba elegida antes de que cambiara.
- **⚠️ NO verificado:** un celular real, ni una conexión que queda abierta pero muerta (haría falta un latido).

## 373. Cancelar avisa y frena, y darse de baja

- **Cancelar un voluntariado** les avisa a las personas aceptadas (también por mail) y a las pendientes, cancela las entrevistas y corta las aceptaciones. Volver a activarlo les avisa de nuevo, pero no devuelve las entrevistas.
- **Quien ya fue aceptado puede darse de baja,** y la ONG se entera. De uno finalizado, no: la participación ya quedó registrada.
- **La postulación de alguien del equipo la resuelve otra persona de la ONG.** Quien coordina también se puede postular.
- **Orden de bloqueo, para no trabarse:** aprobar toma la postulación y después el voluntariado; editar toma el voluntariado (`FOR UPDATE`) y después sus roles y entrevistas, nunca una postulación; postularse y agendar esperan al voluntariado con `FOR KEY SHARE`.
- **30 postulaciones por hora y por cuenta:** cada una le manda un mail a la ONG.
- **⚠️ NO verificado:** un mail y un push reales, un celular y una cancelación con cientos de inscriptos: los mails salen de a uno después de responder, y si la API se reinicia en ese rato, los que falten no salen.

## 374. Sesiones, topes, cabeceras y datos de las personas

- **Una cuenta borrada deja de tener sesión en el momento** (API y chat). Si la borran mientras la ONG la acepta o la rechaza, los cupos quedan bien: se bloquea primero la cuenta, después sus postulaciones y al final los voluntariados.
- **Los topes cuentan antes de esperar nada** (`take` y `countFailures`, en `lib/rateLimit.js`): contando después, varios pedidos juntos pasaban todos.
- **Topes por dirección en Render** (`lib/clientIp.js`): se usa la que agrega Cloudflare en `CF-Connecting-IP`. Comprobado en producción: un pedido que ya la trae recibe 403. ⚠️ Falta confirmar que Render nos la pase; si no, se usa `req.ip`, como antes.
- **Política de contenido (CSP):** activa en la imagen de Docker (61 pantallas sin bloqueos, y el end to end falla si algo se bloquea). En producción va en modo aviso hasta probar ahí el botón de Google.
- **Quien invita a un equipo ve solo el mail que escribió** hasta que la persona acepta.
- **Cloudinary:** al cambiar la foto de perfil o borrar la cuenta se borra el archivo anterior, por el id guardado al subirlo. Las subidas antes de este cambio no lo tienen y quedan.
- **⚠️ NO verificado:** el botón real de Google con la política, y una foto sacada con un celular de verdad.

## 375. Pagos repetidos, acuerdos sin sorpresas y perfiles que se guardan enteros

- **Cada pago aprobado queda registrado y suma una vez:** si Mercado Pago cobra dos veces la misma donación, el segundo va en otra fila (`donacion_original_id`) y la ONG recibe "Posible pago doble". Lo asegura un índice único por pago; con repetidos viejos, `migrate.js` dice cuáles son y sigue.
- **Se acepta la versión que se está viendo:** la lista manda el número de versión, y volver a proponer después de retirar sigue la numeración (`patrocinio_retiros`). Lo mismo con el admin y los documentos de una ONG (`submitted_at`).
- **Un patrocinio se propone y se acepta solo con el voluntariado activo.**
- **Al borrar la cuenta, sus donaciones quedan sin nombre** (decisión del 22/12): lo recaudado no puede cambiar porque alguien se vaya. Es el único cambio de una restricción que ya existía: `migrate.js` lo hace una sola vez.
- **Los montos van de 0,01 a mil millones** (`moneyError`): las columnas son `REAL` y lo que no entra daba 500. Pasarlas a un tipo exacto quedó afuera (22/12).
- **⚠️ NO verificado:** que Mercado Pago deje pagar dos veces la misma preferencia; se probó qué hace la app si pasa.

## 376. Pantallas: tablet, 320 px, contraste, lector de pantalla y fotos que no cargan

- **La página del voluntariado va en una columna hasta 1160 px:** entre 768 y 1160 la barra lateral no dejaba lugar para dos y los textos se encimaban.
- **"Cancelado" y "Finalizado" se ven en las grillas,** y le ganan a "Vas a ir": quien estaba aceptado en uno cancelado leía que iba.
- **Un solo `<main>`, un `<h1>` por pantalla, y el título de la pestaña sale de ese `<h1>`.** axe, en 392 corridas: sin región principal, 384 → 0; links sin nombre, 40 → 0.
- **Las fotos pasan por `ui/Photo.tsx` o `ui/Avatar.tsx`:** si no cargan, queda el logo o las iniciales. **"Volver" sale de `lib/useGoBack.ts`:** abierta por un link, una pantalla no tiene anterior. Las dos cosas las controla `designRules.test.ts`.
- **La tarjeta ofrece donar solo si la ONG recibe donaciones:** los listados traen `accepts_donations`.
- **⚠️ NO verificado:** un lector de pantalla real, un celular y los mosaicos del mapa sin internet (quedan grises).

## 377. Las listas, con una base grande

Medido en local con 300 ONG, 3.000 voluntariados, 99.200 mensajes y 200.000 avisos (medianas; las respuestas, idénticas a las de antes).

- **Postulaciones de una ONG con 6.000: de 28 s a 0,2 s;** su Panel, de 4,4 s a 0,1 s. Faltaba el índice `reuniones(enrollment_id)`: por cada postulación se recorría la tabla de entrevistas entera.
- **La bandeja de mensajes la resume Postgres** (una fila por conversación): de 124 a 36 ms con 13.741 mensajes. Las personas se piden aparte: con un `JOIN` a la insignia, Postgres compila la consulta (JIT) y tarda más que en correrla.
- **El listado de voluntariados busca roles y requisitos después del `LIMIT`,** solo para la página: la portada, de 98 a 25 ms.
- **`indexes.test.js` mira el plan de la consulta que manda cada ruta,** no el tiempo, que depende de la PC.

## 378. La insignia vale para lo que se revisó

- **Decisión del dueño (22/12/2026):** una ONG validada que cambia su nombre o su CUIT pierde la insignia hasta que se vuelva a revisar. El logo no cuenta. Primero avisa el servidor (409 `badge_loss`, sin guardar nada) y la pantalla pregunta: la regla vive en un solo lugar.
- **Sin estados nuevos en la base:** `rechazada` sin `revisado_at` es "cambió un dato" (un admin siempre deja la fecha). La API lo muestra como `outdated`, y la pantalla como "Desactualizada", con qué cambió.
- **Aprobar vale para lo que se vio:** el panel manda el nombre que mostraba y, si la ONG cambió sus datos en el medio, 409. Aprobar y guardar el perfil toman primero la misma fila.
- **Una organización aparece con el nombre de su perfil en todos lados** (`displayNameSql`): chat, comentarios, acuerdos y publicaciones.
- **Un CUIT que ya tiene otra ONG validada se le muestra al administrador y no bloquea:** puede ser una sede o una cuenta repetida, y lo decide quien revisa. A la ONG no se le dice.
- **El pedido de validación les avisa a los administradores en la app:** a las cuentas de `ADMIN_EMAILS` que entraron alguna vez con Google. El registro con contraseña no verifica el mail.
- **⚠️ NO verificado:** volver a mandar los PDF contra Cloudinary de verdad (en los tests va un doble).

## 379. Quién se entera cuando alguien borra su cuenta

- **Se va una persona aceptada:** a la dueña de la ONG le llega un aviso por voluntariado ("quedó un lugar libre"), sin decir quién era: pidió que se borren sus datos.
- **Se va una ONG:** sus personas aceptadas y pendientes reciben el aviso de una cancelación, y las aceptadas también un mail.
- **Quiénes son se lee en la misma transacción que borra,** que toma las filas en el orden de una decisión de la ONG: borrar justo cuando se aceptaba a alguien terminaba en un interbloqueo para una de las dos.
- **Un dato que la base no puede guardar es un 400 con el motivo:** el carácter nulo se controla en un solo lugar, antes de todas las rutas (`middleware/nullChar.js`), y los números que no entran en un `REAL`, con `fitsReal`.
- **⚠️ NO verificado:** el mail real a las personas aceptadas (en los tests va un doble).

## 380. De aprobar a certificar

- **La persona se entera en la app, sin mail** (Resend tiene un tope por día): cuando la ONG le carga horas (`hours_logged`, con el total y solo si cambió) y cuando finaliza el voluntariado (`project_completed`, que lleva al certificado). Lo decide el mismo `UPDATE` o la edición con la fila tomada: dos pestañas no lo repiten.
- **Finalizar algo que todavía no pasó se puede, pero la pregunta lo dice.** No se bloquea: a veces se termina antes de lo previsto.
- **Rechazar pregunta antes** en el Panel, el detalle y Postulaciones. Un rechazo por error se arregla ahí mismo: una rechazada tiene "Aprobar".
- **El certificado dice cuándo fue la actividad.** "Emitido el" era el día en que se abría y cambiaba solo: ahora es "Impreso el".

## 381. La base, la red o un archivo que no llegan

- **Cada pantalla se baja al abrirla:** quien visita baja 139 kB y no 267 (comprimidos) y, en un celular con red lenta, ve la portada un segundo antes. Explorar y la ficha van en el archivo inicial: afuera ahorraban 15 kB más, pero el primer clic pasaba de 0,9 a 1,6 s.
- **Después de un deploy, los archivos de la versión anterior ya no existen:** si una pestaña vieja pide uno, la página se recarga sola, una vez por versión. No se usa `vite:preloadError`: también salta por una pieza de la pantalla en uso, y recargar ahí pierde lo escrito.
- **La copia para abrir sin conexión se guarda solo a quien inició sesión o instaló la app:** a una visita le bajaba de fondo todos los paneles (513 kB en vez de 167). Se guarda toda o nada: con otro deploy en el medio quedaba HTML guardado con nombre de JavaScript, y sin conexión la app abría en blanco.
- **Una base que acepta la conexión y se calla da el error a los 10 s.** `/health` sigue sin consultarla, a propósito: es el `healthCheckPath` de Render, y una caída de la base haría que reinicie la API sin parar. Para mirarla, `/health?db=1`.
- **Cada mensaje del chat lleva un id de envío** (`messages.client_id`): si la respuesta se pierde y se manda de nuevo, la API contesta con el que ya tenía.
- **⚠️ NO verificado:** un deploy de verdad con una pestaña abierta (se probó cambiando la versión del sitio en local).

## 382. Los tests no ven tu .env

- **La suite del backend fallaba en una PC con `backend/.env` y pasaba en el CI:** dotenv carga lo que falta, y `EMAIL_REDIRECT_TO` llegaba a los tests. Con las claves de Cloudinary pasaba lo mismo: uno le pedía a la cuenta de verdad que borre una imagen inventada.
- **`test/integration/helpers.js` deja vacía toda variable de `.env.example` que el test no haya puesto,** así se corre igual en cualquier PC que en el CI. Una variable nueva queda cubierta al agregarla ahí; lo controla `test-database.test.js`.
- **El log de arranque miraba la clave equivocada de Mercado Pago:** desde §217, para donar hace falta `MP_TOKEN_KEY`, no `MP_ACCESS_TOKEN`.
