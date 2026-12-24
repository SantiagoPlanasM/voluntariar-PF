# FRONTEND_CONTEXT.md — Frontend (React + Vite)

> Estructura, rutas, pantallas y convenciones. El diseño visual está en `DESIGN.md`; el contrato con el backend, en
> `API_CONTEXT.md`. Describe el estado actual; la versión larga del 30/10/2026, con la historia, está en `archivo/contexto-2026-10-30/`.

## 1. Arquitectura

SPA de React 18 con React Router 7 (`createBrowserRouter`, **sin** `loader`/`action`): cada pantalla carga en `useEffect` con su propio estado. No hay estado global aparte de los contextos.

```
main.tsx: StrictMode > AuthProvider > ChatProvider > UiProvider > RouterProvider (app/routes.tsx)
  Root (/)  ·  NGOLayout (/ngo/*, RequireRole ngo)  ·  CompanyLayout (/company/*, RequireRole company)
     └─ los tres renderizan app/layout/AppShell.tsx: barra inferior (celular), lateral (escritorio:
        solo íconos de 768 a 1023 px, con nombres desde 1024), barra superior corta, AuthModal y ScrollToTop
```

- **Navegación:** los ítems de cada rol salen de una sola lista, `app/layout/navConfig.ts` (`NAV[rol].tabs` y `.side`).
  `.side` admite grupos (`NavGroup`, con `children`; `isGroup`, `flatSide` da todos los destinos): hoy solo la ONG los
  tiene (Panel, Comunidad, Mi ONG). En `AppShell`, `SideGroup` los dibuja como acordeón con nombres (de a uno abierto)
  y como panel flotante (`role="group"`) con solo íconos; `useWide` lee `(min-width: 1024px)` con `matchMedia` y, sin
  él, asume nombres. `isActive(item, pathname, hash)`: un destino con `#ancla` (Mercado Pago) solo se marca con su
  ancla, y el mismo destino sin ancla (Perfil) deja de marcarse cuando hay una.
- **Contadores (`useBadges` en `AppShell`):** Mensajes (no leídos del chat), Notificaciones (`GET /notifications/unread-count`), solo para el voluntario **Perfil** con las invitaciones a equipos sin responder (`GET /equipo/mias`) y, solo para la ONG, **Postulaciones** con las que están sin responder (`GET /enrollments/pending-count`).
  - Los pedidos se repiten al cambiar de pantalla y con cada aviso o conexión del WebSocket (`notificationTick` de `ChatContext`); si fallan, no hay contador.
  - El de Postulaciones es de un ítem dentro del grupo "Panel": se ve en el ítem cuando la lista está a la vista, y en el grupo (la suma de sus hijos) cuando el acordeón está cerrado o la barra es de solo íconos. En el celular no hay contador de postulaciones (el Panel ya las lista).
  - El lector de pantalla los dice como descripción del link ("Mensajes, 3 pendientes"): el nombre sigue siendo el de la pantalla.
  - Lo que la persona hace sin cambiar de pantalla (decidir una postulación, leer un aviso, contestar una invitación) también los vuelve a pedir: en `api.ts`, esos pedidos van envueltos en `recount` (`lib/menuCounts.ts`).
- **Las pantallas se bajan al abrirlas (`app/lazyScreen.ts`):** en `routes.tsx`, `screen(() => import(…))`. En el archivo inicial van el armazón, la portada, `ExploreScreen` y `ProjectDetails`: un `import` común de otra pantalla la vuelve a meter ahí (lo controla `app/firstLoad.test.ts`). El mapa de Explorar se baja al tocar "Mapa" (`ExploreMap`).
  - Mientras llega una, queda la anterior y `RouteProgress` (`app/layout`) avisa si tarda; al entrar directo, `ScreenSkeleton`.
  - Si no llega (`ScreenError`): después de un deploy los archivos de la versión anterior ya no existen, y la página se recarga sola, una vez por versión (`lib/siteVersion.ts`). Sin conexión, el error con "Reintentar"; volver a tocarla en el menú hace lo mismo (el router no pide de nuevo un archivo que falló). Una pieza de una pantalla, como el mapa, nunca recarga sola: se perdería lo que la persona escribió.
- **PWA (§365, `src/pwa/`):** la app se instala, y abre sin conexión a quien inició sesión o la instaló. A una visita no se le guarda nada (`OfflineCopy`): bajaría la app entera, con los paneles que no va a usar.
  - `brand.ts`: `APP_NAME`, el nombre con el que se instala. `swBuild.ts`: plugin de Vite que, al compilar, escribe `manifest.webmanifest` y `sw.js` (compilado aparte, en un solo archivo) con la lista de archivos y una versión sacada del contenido.
  - `swHandlers.ts`: el service worker. Guarda todas las pantallas o ninguna: si falta un archivo (otro deploy en el medio), sigue la versión que estaba. Al abrir una, la red primero y, si falla o tarda 4 s, el `index.html` guardado. **La API nunca se guarda.** `registerSw.ts` lo registra, solo en el sitio compilado.
  - Una versión nueva espera: `PwaNotices` (`app/layout`) muestra "Hay una versión nueva · Actualizar" y "Sin conexión".
  - `install.ts`: `beforeinstallprompt` (Chrome, Edge) o instrucciones (iPhone). `push.ts`: activar, desactivar y volver a anotar el dispositivo; `AuthContext` llama a `syncPush` al iniciar o renovar la sesión y a `dropPush` al cerrarla.
  - Íconos: `node scripts/make-icons.mjs` (los dibuja a partir de la misma S del favicon).
- **Cabeceras de seguridad (`nginx.conf`, la imagen de Docker, y `render.yaml`, producción):** la política (`Content-Security-Policy`) dice de dónde puede cargar cosas la página. Algo nuevo de otro sitio (un script, una API, un `iframe`) se agrega en los dos: si no, el navegador lo bloquea (en producción está en modo aviso: lo anota en la consola). Lo controlan `lib/siteHeaders.test.ts` y el end to end, que falla si algo se bloqueó.
- **`ScrollToTop`:** una navegación nueva vuelve arriba; "atrás" y los `#ancla`, no.
- **`RequireRole`:** muestra un esqueleto ("Verificando sesión") mientras verifica. Sin sesión, va al inicio con el login abierto; con otro rol, al inicio de ese rol (`homeFor`). Es solo experiencia de uso: la autorización está en el backend.

```
frontend/src/
├── main.tsx
├── app/
│   ├── routes.tsx       # todas las rutas
│   ├── components/      # pantallas y widgets, planos (con sus *.test.tsx)
│   ├── layout/          # AppShell, navConfig
│   ├── ui/              # kit: Button, PasswordInput, Avatar, Meter, Sheet, UiProvider, ProfileHeader, TypeBadge, Logo, fieldStyles
│   ├── volunteering/    # lógica pura: cardActions, status, isRemote, imagePosition, projectForm, projectFacts; VolunteeringTile
│   └── team/            # teamRoles (nombres de los roles), invites (invitaciones sin aceptar, vistas por quien invitó),
│                        # useTeamMemberships (invitaciones y equipos del voluntario)
├── lib/                 # api.ts, AuthContext, ChatContext, format, useLatestRequest, useTheme, useGoBack, badWords, calendar,
│                        # cv, donations, imageCompress, mapTiles, sponsorship
└── styles/              # theme.css (tokens), fonts.css, globals.css
```

## 2. Rutas

| Ruta | Componente | Quién |
|---|---|---|
| `/` | `PublicFeed` | público; redirige si hay sesión |
| `/feed` | `MainFeed` (Inicio: voluntariados y publicaciones de lo que sigue) | volunteer |
| `/explore` | `ExploreScreen` | todos |
| `/project/:id` (alias `/projects/:id`) | `ProjectDetails` | público |
| `/participation` | `MyParticipation` | volunteer |
| `/certificado/:enrollmentId` | `CertificatePage` | volunteer (aprobada en un voluntariado `completed`) |
| `/notifications` (y `/ngo/notifications` con `inPanel`) | `NotificationsScreen` | con sesión |
| `/momentos` | `MomentsPage` (una ONG va a `/ngo/momentos`) | público |
| `/messages`, `/messages/:userId`, `/messages/asistente` (y los mismos en `/ngo/…`, `/company/…`) | `MessagesScreen`, `ChatThread`, `AssistantScreen` | con sesión |
| `/profile` | `VolunteerProfile` (con `TeamSection`, ancla `#equipos`, y `CompanySection`, ancla `#empresas`) | volunteer |
| `/volunteer/:id`, `/ngo/:id`, `/company/:id` | perfiles públicos | público |
| `/settings` | `SettingsScreen`: CV, Mercado Pago (link), "En este dispositivo" (`DeviceSection`: instalar la app y notificaciones push), tema, contraseña, Equipos/Acceso del equipo, Validación de la ONG, el panel de admin (con `isAdmin`; dice cuántas ONG esperan revisión, si pudo saberlo), privacidad, cerrar sesión y borrar la cuenta | con sesión |
| `/admin/validaciones` | `AdminValidations` (panel de administración) | con sesión; la API exige `ADMIN_EMAILS` y sesión con Google (403 → "solo para el equipo de Sumate", o "cerrá sesión y entrá con Google" si el mail es de admin) |
| `/equipo/:ngoId` | `TeamPanel` | miembro activo |
| `/equipo/:ngoId/project/:projectId` | `NGOProjectDetail team` (sin editar, Impacto ni estado) | coordinación |
| `/equipo/:ngoId/postulaciones` | `NGOApplications team` | coordinación |
| `/privacidad`, `/cuenta/borrar`, `/restablecer`, `/donaciones/vuelta` | `PrivacyPage`, `DeleteAccountPage`, `ResetPasswordPage`, `DonationReturn` | público; el código del link autoriza |
| `*` | `NotFoundPage` (con `LoadError`) | — |
| `/ngo`, `/ngo/dashboard` | `NGODashboard` | ngo |
| `/ngo/create`, `/ngo/dashboard/project/:projectId/editar` | `CreateVoluntariado` (alta y edición) | ngo (dueña) |
| `/ngo/dashboard/project/:projectId` | `NGOProjectDetail` | ngo |
| `/ngo/profile`, `/ngo/mercadopago/vuelta` | `NGOOwnProfile`, `MercadoPagoReturn` (= `MP_OAUTH_REDIRECT_URI`) | ngo |
| `/ngo/patrocinios`, `/ngo/patrocinios/:empresaId/:projectId`, `…/historial` | `NGOPatrocinios`, `SponsorshipAgreementScreen`, `SponsorshipHistoryScreen` | ngo |
| `/ngo/momentos`, `/ngo/equipo`, `/ngo/kpis/:projectId` | `NGOMoments`, `NGOTeam`, `NGOKPIs` | ngo |
| `/ngo/validacion` | `NGOValidationScreen` ("Validar la ONG") | ngo |
| `/ngo/postulaciones` | `NGOApplications` (todas las postulaciones) | ngo |
| `/company`, `/company/profile`, `/company/dashboard`, `/company/empleados`, `/company/patrocinios/:empresaId/:projectId`, `…/historial` | `CompanyOwnProfile`, `CompanyDashboard`, `CompanyEmployees`, `SponsorshipAgreementScreen`, `SponsorshipHistoryScreen` | company |

Al iniciar sesión, la ONG va a `/ngo/dashboard`, la empresa a `/company/profile` y el voluntario se queda donde estaba. No se recuerda "a dónde volver".

## 3. Pantallas y piezas (lo que no es obvio)

### Voluntario y público
- **`PublicFeed`:** las cifras salen de `api.stats()` con `compactNumber`; si todo da 0 o falla el pedido, la fila no se muestra. La lista pide solo los activos (`status: 'active'`): los terminados se ven en Explorar.
- **`MainFeed`:** usa `/api/follows/feed`. Con un error muestra "Reintentar", nunca el estado vacío. Cada voluntariado es un `FeedPostCard` (like, comentar, inscribirse, reseñas). La barra de escritorio, `FeedSidebar`, solo presenta: el error de las sugerencias y el de seguir le llegan por props. "Próximas actividades" son los tres primeros activos en los que la persona no está, no se postuló ni fue rechazada (se cruza con `GET /enrollments/my`; si ese pedido falla, no aparece).
- **`ExploreScreen`:** pide `limit: 500` (`EXPLORE_LIMIT`) y filtra en el navegador. Si la respuesta viene llena, avisa.
  - "Para vos" muestra hasta 6, y la lista general saca solo esas.
  - Filtros: `FilterModal` / `filterProjects()` (categoría, tipo, modalidad, costo y carga horaria de 2 o 5 h por semana; los fugaces siempre pasan). Compara con `normalizeText`. La hoja es una `Sheet`: cada opción lleva `aria-pressed`, la categoría elegida va en `bg-ink text-on-ink` (sin colores en `style`) y el botón cuenta en singular y plural ("Mostrar 1 voluntariado").
  - Con error, no dibuja el mapa.
  - Vista de mapa: la pantalla mide lo que se ve y el mapa llena lo que deja la cabecera (`flex-1 min-h-[280px]`); el relleno de abajo (76 px, 92 en escritorio) es el lugar del botón flotante "Lista", que así no tapa la tarjeta del elegido.
- **`ProjectMap`** (Leaflet + OpenStreetMap, `lib/mapTiles.ts`):
  - Un proyecto sin coordenadas va a un punto de respaldo estable, que sale del hash de su id. Los remotos no van al mapa (`isRemote`).
  - Los dos mapas encuadran todos los pines (`fitToProjects`, zoom hasta 13) y vuelven a encuadrar al filtrar.
  - Con tokens: lo que flota es `bg-surface` con borde `hairline` y `--elev-popover`. El único color fijo es la tinta de los pines (`#0F1419`): el mapa es claro en los dos temas. El fondo y la tipografía del contenedor los pone `addBaseTiles`.
  - Dice "N en el mapa" y, si hay remotos, "· N remotos". El alto lo pone quien lo usa por `className` (solo, 280 px); avisa a Leaflet si cambia de tamaño (`ResizeObserver`).
  - Piezas comunes a los dos mapas: `useLocate`, `MapControls` y `SelectedCard` (título, ONG, lugar y "Ver voluntariado"; sin textos de relleno). Cada pin lleva el título como nombre.
  - Mapa ampliado ("Mapa de voluntariados"): filtro por categoría con `aria-pressed` y "Todos"; las categorías salen de `volunteering/filterCategories.ts`, igual que en `FilterModal`.
- **`LocationPicker`:** busca con `geocodeAddress` (Nominatim; una búsqueda por segundo, sin autocompletar), toca el mapa o arrastra el pin. Guarda 6 decimales.
- **`ProjectDetails`:** los datos y la validación del comentario están en `volunteering/projectFacts.ts`.
  - Una columna, con los botones en la barra fija de abajo, hasta 1160 px; desde ahí, la caja "Cómo sumarte" a la derecha (`ProjectDetailsLayout.test.tsx`). Una ONG que mira el voluntariado de otra no tiene botones: no hay barra.
  - Después de comentar, reseñar o inscribirse vuelve a pedir el voluntariado sin pasar por el esqueleto: la página no se mueve. Si ese pedido falla, lo dice un aviso. También al ingresar desde la página: la persona puede estar ya inscripta.
  - Con fecha (§315), muestra cuándo es (`scheduleLabel`) y "Agregar a Google Calendar" / "Descargar .ics" (`projectEvent`). Con hora, evento con hora; sin hora, o varios días sin hora de fin, día completo.
  - **Reseña:** formulario propio, solo con la postulación aprobada. Se precarga con la reseña propia ("Actualizar reseña") en un `useLayoutEffect`, una vez por proyecto y sin pisar lo que se está escribiendo.
  - **Postularse:** teléfono opcional (`type="tel"`, ≤ 25). El campo es una función que devuelve JSX, para que no pierda el foco.
  - **Donar:** solo si el proyecto está `active`, quien mira no es una ONG y `accepts_donations` es verdadero. Si no, "Esta ONG todavía no recibe donaciones". Un visitante ve "Iniciá sesión para donar".
  - **A qué se destina el dinero** (§359): sección con la lista de `money_uses` (concepto y `formatMoney`), después de los roles. Si la lista está vacía, no se dibuja. Los conceptos van también a `DonateModal` (`destinations`).
  - **Empresa** (`sponsorLink`, de `lib/sponsorship.ts`): "Patrocinar este proyecto"; si ya tiene ahí una propuesta o un acuerdo (`my_sponsorship`), "Ver tu propuesta" o "Ver el acuerdo". Si se la rechazaron, puede volver a proponer. En uno que ya no está activo no se ofrece proponer: dice "Finalizado" o "Cancelado".
  - **Además:** "Patrocinado por" (`sponsors`), "Recaudado en donaciones" y `MomentsGrid`.
- **`cardActions()`** (`volunteering/`): decide los botones de una tarjeta (Inscribirme, Postulado, Vas a ir, No seleccionado, Cupos completos, Ver cómo salió, Cancelado; Donar, Meta cumplida). Un cancelado no ofrece inscribirse ni donar. Donar aparece solo si la ONG recibe donaciones (`accepts_donations`). Los nombres de estado están en `volunteering/status.ts`. `StatusChip` los pone sobre la foto ("Finalizado", "Cancelado") en `VolunteeringTile`, `FeedPostCard` y `ProjectDetails`; uno activo no lleva nada.
- **`MyParticipation`:** pestañas Próximos, Postulaciones, Seguidos y Realizados. Empieza en Próximos si hay alguno, o en Postulaciones con `?ver=postulaciones` (los avisos y el mail de una entrevista).
  - El menú "···": "Cancelar postulación" en las pendientes y, en Próximos y Postulaciones, "Darme de baja" en las aceptadas de un voluntariado activo. Los dos con `useConfirm` y `enrollments.cancel`; la ONG recibe un aviso.
  - Una postulación con entrevista programada muestra el chip "Entrevista", con fecha, lugar, link y "Agregar a Google Calendar" / "Descargar .ics" (`lib/calendar.ts`, RFC 5545).
  - Un voluntariado aprobado con fecha (§315) muestra cuándo es y los mismos dos links. Los links, en los dos casos, solo mientras no haya pasado (`interviewPassed`, `schedulePassed`).
  - Un voluntariado cancelado está solo en Postulaciones, con "Voluntariado cancelado" en lugar de "Aceptado" o "Pendiente", sin fecha ni entrevista.
  - Realizados son las aprobadas de voluntariados `completed`, con "Certificado" y "Dejá tu reseña". En el celular, el estado y esas acciones van debajo del título, que se lee entero.
- **`CertificatePage`:** "Imprimir o guardar como PDF" con `window.print()`. Muestra cuándo fue el voluntariado (si tiene fecha) y las horas verificadas por la ONG; "Impreso el" es el día en que se abre. Si no se pudo cargar, `LoadError` con "Reintentar".
  Al imprimir, `AppShell` esconde sus barras (`print:hidden`) y pasa al tema claro (`usePrintInLight`).
- **Perfiles públicos:**
  - `VolunteerPublicProfile` y `NGOPublicProfile` tienen Seguir/Siguiendo. Si falla el "¿ya lo sigo?", muestran un aviso con "Reintentar", no un "Seguir" falso.
  - `FollowListModal` muestra las listas de seguidores y seguidos, también para el perfil propio. Es una hoja (`Sheet`) con `Avatar` por persona y esqueleto mientras carga.
  - `VolunteerPublicProfile` muestra las horas verificadas y `MomentsGrid` (por id de usuario).
- **`VolunteerProfile`:** el avatar y las estadísticas son `ProfileStats` (`ui/ProfileHeader`), como en los demás perfiles. Habilidades con nivel. Si falla una carga, muestra "—" y no pisa las habilidades al guardar. "Editar perfil" guarda aparte solo lo que se cambia (`draft`): lo demás sigue a la cuenta, que la API puede contestar después, y no se manda. La foto de una persona es siempre `avatar`, nunca `foto_perfil`.
- **`ProfilePhotoPicker`:** comprime (`compressImage`), sube con `api.auth.uploadPhoto` y actualiza la sesión (`updateUser`).
- **`NotificationsScreen`:** usa `unread` del backend. Con la pantalla abierta, un aviso del servidor (`notificationTick`) trae la lista de nuevo, sin esqueleto; si ese pedido falla, queda lo que se veía. `notificationHref(n, role)` lleva a la pantalla de cada aviso: que te aceptaron, a `/participation`; que no te eligieron, entrevistas, horas cargadas (`hours_logged`) y un voluntariado cancelado, a su pestaña Postulaciones (`?ver=postulaciones`; si lo vuelven a activar, al voluntariado; si la ONG borró su cuenta, a `/explore`), uno que terminó (`project_completed`) al certificado, una postulación o una baja (`enrollment_cancelled`) al voluntariado en el panel de la ONG, donaciones recibidas o revertidas (`donation_reversed`) al voluntariado en el panel de la ONG, acuerdos a su pantalla según el rol y la validación de la ONG (`ngo_validation_approved`/`_rejected`) a `/ngo/validacion`; a los administradores, un pedido para revisar (`ngo_validation_requested`) a `/admin/validaciones`. Los cambios en un equipo o en los empleados: a quien sacaron (`team_removed`, `company_removed`), al perfil de la ONG o de la empresa; a quien le cambiaron el rol, a `/equipo/:ngoId`; si alguien rechazó o se fue, a la lista de la ONG o de la empresa.
- **`ReviewsModal`:** reseñas y formulario, en una `Sheet` titulada "Reseñas". Cada vez que se abre pide `GET /api/projects/:id`. Arriba el promedio en grande; la lista, "Reseñas de personas que participaron", con `Avatar` y "Participó en <voluntariado> · <mes y año>" (`formatMonthYear` sobre la fecha de la reseña). Estrellas con el token `star` y nombre accesible ("4 de 5").
- **`DonateModal`:** monto inicial $ 2.500, con atajos de $ 1.000 a $ 10.000 y "Otro monto". Valida con `checkDonationAmount` y redirige a `checkout_url`. Con `destinations` (§359), una línea "Tu aporte se destina a: a, b y c."; sin destinos, no hay línea.
- **`DonationReturn`:** lo que muestra lo decide el backend, que concilia el pago. Si está pendiente, vuelve a preguntar hasta 5 veces cada 3 s.
- **Cuenta:**
  - `AuthModal` (pestañas `role="tab"`, con "¿Olvidaste tu contraseña?" → `ForgotPasswordForm`) y `ResetPasswordPage` (no inicia sesión sola).
  - "Continuar con Google" (§314) en las dos pestañas, solo con `VITE_GOOGLE_CLIENT_ID`: el botón lo dibuja Google (`lib/googleSignIn.ts`). Sin cuenta → `GoogleSignupForm` (rol con `RolePicker`, compartido con el registro, y nombre con el de Google).
  - `PasswordSection`: tres campos con su `<label>` visible.
  - `CvSection`: valida con `checkCvFile` y abre el CV con `openCv`, porque el link vence. `openCv` usa `openSignedLink(getLink)` (`lib/cv.ts`), que también abre los PDF de la validación de la ONG.
  - `DeleteAccountSection` y `DeleteAccountPage`.

### ONG
- **`NGODashboard`:** tiene estas partes:
  - el aviso `MercadoPagoBanner`;
  - el embudo (`NGOFunnel`, con `Meter`);
  - "Postulaciones sin responder": Aprobar, Rechazar (pregunta antes), "Entrevista" (lleva a `…/project/<id>?postulacion=<enrollmentId>`) y el teléfono (`EnrollmentPhone`, link `tel:`);
  - la campanita en el celular;
  - la tabla de voluntariados, con `table-fixed` ("Recaudado" no se corta en el celular). El título ocupa hasta dos renglones (tres en el celular) y, debajo, categoría, tipo y "Finalizado" o "Cancelado" bajan de renglón si no entran.

  Hasta 1400 px de ancho. Desde 1280 px (`useMediaQuery`, `lib/useMediaQuery.ts`) va en dos columnas: a la izquierda los
  voluntariados y el embudo; a la derecha (`<aside aria-label="Pendientes y accesos">`, 380 px) las postulaciones sin
  responder y `NGOShortcuts stacked`. Más angosto o sin `matchMedia`, una columna: accesos, embudo, postulaciones y
  voluntariados. Cada pieza se dibuja una sola vez. En las postulaciones, los botones bajan de línea si no entran.
  Con la sesión vencida, la cierra y vuelve a la portada (`useExpiredSession`).

  Después de aceptar o rechazar (acá y en `NGOProjectDetail`), un aviso lo confirma (`decisionText`) y se vuelven a pedir los
  datos sin pasar por el esqueleto: la pantalla no se mueve. Los botones de esa fila siguen apagados hasta que llega lo nuevo;
  si ese pedido falla, lo dice un aviso (`SAVED_NOT_REFRESHED`, el mismo de `ProjectDetails`). Lo mismo, y sin decir nada si
  falla, cuando llega un aviso en vivo (`useLiveRefresh`): acá, en `NGOProjectDetail` y en `NGOApplications`. En el detalle, lo que
  se guarda (estado, horas, entrevista) se ve en el momento y descarta el pedido que viniera en camino, que trae lo de antes.
  **Rechazar pregunta antes** en las tres pantallas (Panel, detalle y `NGOApplications`): `rejectQuestion`, en
  `volunteering/status.ts` como `decisionText`, dice qué le llega a la persona y, si estaba aprobada, que su cupo queda libre.
- **`CreateVoluntariado`:** la lógica del formulario está en `volunteering/projectForm.ts` (`STEP_TITLES`, `validateStep`). Cinco pasos (T8): 1. Lo básico (tipo, título, descripciones, foto, categoría, modalidad), 2. Cuándo y dónde (lugar o plataforma con el mapa, duración u horas por semana, "Fechas y horario (opcional)" de §315), 3. Personas (cupos, costo por persona, roles, requisitos), 4. Dinero (meta y "A qué se destina el dinero", los dos opcionales) y 5. Revisar (la `FeedPostCard` armada con lo cargado, dentro de un `inert`, y un resumen, con "Destino del dinero": "N destinos · total" o "Sin detallar"). Barra de progreso `role="progressbar"`; "Atrás" es `Button variant="text"`. Publicar valida los pasos 1 a 3 y vuelve al primero con errores. Lo obligatorio no lleva "*": se marca lo opcional.
  - Si algo no se puede guardar, la vista va al primer campo con error o, si lo rechazó la API, al motivo (`showErrors`): sale al final y la barra de abajo lo taparía.
  - **A qué se destina el dinero** (§359, `MoneyUsesBlock`): "Concepto" y "Monto" con "Agregar destino" (o Enter); cada destino se quita con un botón de ícono. `moneyUseError` (en `projectForm.ts`) aplica los límites del backend: concepto de 2 a 80, monto > 0, hasta 10 (`MAX_MONEY_USES`; con 10 se ocultan los campos). Muestra el total. La lista viaja entera en `money_uses` (`toBody`); al editar se precarga (`fromProject`) y se manda solo si cambió.
  - **Borrador del alta** (`volunteering/projectDraft.ts`): cada cambio se guarda en `localStorage` (`v_draft_project_<userId>`): formulario, roles, requisitos, destinos del dinero, lugar, encuadre y paso; la foto no. Al volver, arranca donde quedó con el aviso "Seguís con el borrador…" y "Empezar de nuevo". Se borra al publicar o si el formulario queda vacío. Lo leído se revisa campo por campo; sin `localStorage`, no hay borrador. La edición no usa borrador.
  - En los tests del alta, `localStorage.clear()` antes de cada uno (si no, el borrador pasa de un test a otro).
  En edición:
  - "Guardar cambios" está en todos los pasos (valida igual que publicar);
  - el tipo queda fijo;
  - manda solo lo que cambió (`changedFields`), con `null` para borrar;
  - sin `can_manage`, muestra `LoadError`.
  - **Lugar:** en un presencial, el pin es **obligatorio** (solo lo exige el formulario); en un híbrido, opcional. La ayuda del mapa lo dice según el caso (`required` de `LocationPicker`).
  - **Topes:** iguales a los del backend (80, 1000 y 5000).
  - **Foto (`ProjectPhotoField`):** vista previa en 4:5 y "Encuadre en las tarjetas" (Arriba, Centro, Abajo → `image_position`, que aplica `imagePositionClass`). Se sube **después** de guardar. Si falla, el voluntariado ya quedó guardado y aparece un aviso.
  - **Al terminar:** publicar vuelve al Panel con el aviso `Publicaste "…"` y "Ver" (la página del voluntariado); guardar vuelve al detalle con "Cambios guardados". Si falló la foto, solo va el aviso de la foto.
- **`NGOProjectDetail`:** lista de postulantes, con la forma de los paneles (`canvas-soft`, bloques `surface` con borde `hairline`). En la cabecera, el bloque del título lleva `flex-1 basis-[200px]`: en celular, "Editar" e "Impacto" bajan de renglón.
  - Arriba, la doble meta (`DualGoal`); el tipo va con mayúscula (`TYPE_STYLE`).
  - Acciones: aprobar o rechazar, cargar horas, "Ver CV" (solo con `has_cv`) e `InterviewPanel`. Lo que se hizo ("Guardaste 4 horas de Lucía Gómez") y los errores salen como aviso (`useToast`). El campo de horas muestra lo guardado, y "Guardar" se prende solo con un número distinto.
  - Filtros por estado con `aria-pressed`; cada inscripto con `Avatar` y, si el voluntariado tiene roles, el que eligió ("Rol: Guía" o "Rol: Donde haga falta"). El rol se cambia en `NGOApplications`.
  - Botones "Editar" e "Impacto" (va a `NGOKPIs`), y "Estado del voluntariado": Finalizar y Cancelar con `useConfirm`, que dice a quiénes les avisamos y, al finalizar, si el último día todavía no llegó (`lastDayAhead`; no lo impide); "Volver a activar" sin confirmación.
  - Cancelado: sin "Aprobar" ni agendar o reprogramar entrevistas (el backend responde 409), con una línea que dice por qué. Rechazar, cargar horas y cancelar una entrevista siguen.
  - La postulación de quien mira (`is_mine`: coordina y además se postuló): sin acciones, con "Es tu postulación: la resuelve otra persona de la ONG." (`OWN_APPLICATION`). Lo mismo en `NGOApplications`, donde tampoco se puede elegir para el lote.
  - Con `?postulacion=<id>`, resalta esa fila, la lleva a la vista y abre el formulario de la entrevista.
- **`InterviewPanel`:** agendar, reprogramar, cancelar o marcar realizada (`interviewPassed`, en UTC-3). Al guardar, el formulario marca junto todo lo que falta (fecha, hora, link o lugar) sin mandar nada; las demás reglas las dice el backend, y su mensaje se muestra tal cual. Si otra persona del equipo la agendó, la cambió o la canceló con el formulario abierto, el primer "Guardar" lo dice y no manda nada. `hasInterviewPanel` dice si hay algo para hacer o para ver: con eso se dibuja, y con eso `NGOApplications` ofrece el link "Entrevista".
- **`NGOOwnProfile`:** edita el perfil, con CUIT y "Link a balances y documentos". Si con el cambio perdería la insignia, el servidor no guarda y lo avisa (409, `ApiError.code` `badge_loss`): pregunta con `useConfirm` y, con el sí, manda lo mismo con `accept_badge_loss`. Incluye `MercadoPagoAccountSection` (de `MercadoPagoAccount.tsx`; ancla `#mercadopago`; vincular, volver a vincular o desvincular, con confirmación en la página).
- **`NGOTransparency`:** muestra los datos con "Los carga la organización; Sumate no los verifica".
- **`MercadoPagoReturn`:** manda `code` y `state` **una sola vez** (un ref la protege de StrictMode).
- **`NGOTeam`:** invita, cambia el rol o saca. Lo que se hizo y el error de una fila salen como aviso (`useToast`), igual que en `CompanyEmployees`; el error de invitar, en el formulario. Al sacar a alguien, el foco queda en la lista (`recoverFocus`, `lib/focus.ts`). Se llega por "Equipo" en la barra lateral (escritorio), por el acceso del Panel y por Configuración.
- **`NGOShortcuts`:** los accesos del Panel de la ONG (`ShortcutCard`, uno por pantalla) a Postulaciones (primero y a lo ancho), Patrocinios, Publicaciones, Equipo (`NGOTeamCard`, con miembros e invitaciones pendientes; sin números si falla la carga) y Validación (`NGOValidationCard`, con el estado; sin él si falla la carga). En el celular son el único camino a esas pantallas: la barra inferior tiene cinco ítems como máximo. Desde `md` van en una grilla de dos; con `stacked` (columna derecha del Panel), de a uno.
- **`NGOApplications`** (§319; lógica en `lib/applications.ts`): todas las postulaciones de la ONG (`enrollments.manage`), para cientos.
  - Pestañas por estado con su cantidad debajo del nombre, para que las cuatro entren a 375 px (§364; "Pendientes" por defecto; "Todas" incluye canceladas) y filtros: voluntariado (con sus cupos), entrevista, "Solo con CV", búsqueda (nombre, mail o voluntariado, sin tildes) y orden. Se ven de a 50 ("Mostrar más").
  - Cambiar un filtro vacía la selección, y cuentan solo las elegidas que siguen a la vista: la lista cambia sola con los avisos, también con la pregunta abierta. La barra "Elegidas" aprueba o rechaza con `useConfirm`: manda de la más vieja a la más nueva (`bulkOrder`), en tandas de 500, recarga y muestra el resumen (`summaryText`), en verde solo si alguna cambió.
  - Por fila: Aprobar (sin preguntar; también en las rechazadas, para arreglar un rechazo por error), Rechazar (pregunta), CV, Entrevista (al detalle del voluntariado, con `?postulacion=`; solo si se puede agendar o ya hay una para ver) y teléfono. Las de un voluntariado cancelado dicen por qué no se pueden aprobar y solo ofrecen "Rechazar" y el CV.
  - Cupos por rol (§360, `RoleControls`): en las pendientes y aprobadas de un voluntariado con roles, el selector "Rol" ("Donde haga falta" o cada rol con `aprobados/lugares`; `enrollments.setRole`). Sin lugar (`noRoom`), "Aprobar" está apagado: una pendiente dice "Rol completo" o "Voluntariado completo" y ofrece "Sumar un cupo" (`projects.addSlot`, al rol si tiene; lo confirma un aviso); con roles y sin rol, pide elegir uno primero. Una rechazada solo dice el motivo.
  - Del lado del voluntario, `ProjectDetails` muestra el selector "Rol" junto al teléfono en la caja de la derecha; con la barra fija de abajo, los dos van en la hoja "Inscribirte" que abre "Inscribirme" (§364; sin sesión, pide entrar). `JoinButton` recibe `roleName`: "Postulado · Guía" / "Vas a ir · Guía" ("Donde haga falta" por defecto; cada rol con los lugares que le quedan; uno completo deshabilitado salvo `accepts_when_full`). En `CreateVoluntariado`, paso 3, cada rol tiene sus lugares (`RoleSlotsBlock`; con roles, el total es la suma y no se escribe) y la casilla "Recibir postulaciones aunque esté completo".
  - Accesos: el primero de `NGOShortcuts`, "Ver todas" en el Panel y, para la coordinación, "Ver todas las postulaciones" en `TeamPanel`.
- **Validación de la ONG (`NGOValidation.tsx`, `lib/ngoValidation.ts`):** `NGOValidationScreen` muestra el estado como chip (`ValidationChip`: "Sin validar", "En revisión", "Validada" en azul con la insignia, "Rechazada", "Desactualizada").
  - Sin pedido, rechazada o desactualizada: los tres pasos (datos, documentación, revisión) y el formulario multipart (`cuit`, `legal_type`, `statute`, `registration`). Antes de mandar chequea lo mismo que el backend con sus mensajes (`checkValidationDoc`; el dígito verificador del CUIT lo controla solo el backend) y marca todo lo que falta junto, cada mensaje en su campo, con el foco en el primero. Cada PDF se elige con un botón (`PdfField`) que muestra el nombre del elegido. Rechazada: el motivo, y el CUIT y la personería de antes. Desactualizada (`outdated`): lo mismo, pero dice qué dato cambió y no habla de un rechazo. El CUIT viene escrito con el del perfil (`profile_cuit`), que tiene que ser el mismo; si no tiene, con el de antes.
  - En revisión o validada: los datos enviados y "Ver estatuto"/"Ver constancia" (`openSignedLink`).
  - A la que todavía no está validada le aclara que igual puede publicar y recibir postulaciones, y que las donaciones dependen de Mercado Pago.
- **`AdminValidations`** (`/admin/validaciones`): "En revisión" o "Todas" (`?status=all`); por fila, la ONG (link al perfil), CUIT, personería, los dos PDF, "Aprobar" (con `useConfirm`) y "Rechazar" (motivo de 10 a 500, `checkRejectReason`). La decisión va con el envío que muestra la fila (`submitted_at`) y, para aprobar, con el nombre. Ya decidida, un aviso dice qué se hizo; la fila se va de "En revisión" y en "Todas" queda con su estado. Un error queda en la fila, que no se mueve, y el foco vuelve al botón; con un 409 (la ONG volvió a enviar o cambió sus datos, u otro admin ya decidió), la fila pasa a mostrar lo que hay ahora. Si el CUIT del perfil no es el que mandó, muestra los dos y no deja aprobar. Si otra ONG ya validada tiene el mismo CUIT, lo dice con link a su perfil, y se puede aprobar igual.
- **Insignia (`ui/VerifiedBadge.tsx`):** ícono azul (`text-brand-text`) con nombre "ONG validada". Va junto al nombre de la ONG solo con `verified`/`ngo_verified` de la API: `ProfileHeader` (perfil público), `ProjectDetails`, `FeedPostCard`, "ONGs para seguir" (`FeedSidebar`) y el feed vacío (`MainFeed`), las ONG seguidas de `VolunteerProfile`, la bandeja y el encabezado del chat (`MessagesScreen`, `ChatThread`), las postulaciones de `MyParticipation`, el autor de `PostCard` cuando es una ONG, el vínculo de `PostCard` (cuando recibe el voluntariado completo), las participaciones de `VolunteerPublicProfile` y `VolunteeringTile` (solo cuando nombra a la ONG: sin nota ni ubicación). En `NotificationsScreen` va pegada al nombre de la ONG dentro del texto: `ngoMention(texto, ngo_name)` busca el nombre fuera de las comillas (lo de adentro es el título del voluntariado), primero en el título y si no en el cuerpo; si el texto no la nombra, no hay insignia.
- **Equipo, lado del voluntario:** `useTeamMemberships` (`app/team/`) carga `GET /equipo/mias` y acepta, rechaza o sale (salir pide confirmación). Lo usan `TeamSection` ("Equipos", en el perfil y en Configuración; ancla `#equipos`, a la que llevan el aviso `team_invite` y "Volver" de `TeamPanel`) y `TeamInvites` (arriba del Inicio, solo las invitaciones; al aceptar, link al panel). Los dos se ocultan sin datos o si falla la carga. `TeamPanel` es el panel del miembro.
- **Invitaciones sin aceptar (`NGOTeam` y `CompanyEmployees`):** se muestran con el mail que se escribió, sin nombre ni foto (la API no los manda hasta que la persona acepta), y se sacan como "Cancelar la invitación" (`team/invites.ts`).
- **Empleados de la empresa (§355):** `CompanyEmployees` (`/company/empleados`, acceso "Empleados" en `CompanyDashboard`; "Panel" queda marcado ahí) suma por email con cargo opcional, edita el cargo en la fila (se guarda con Enter o al salir del campo, si cambió, y un aviso lo dice; Escape vuelve al guardado y el error sale en esa fila) y saca con confirmación; los activos muestran "N h en N voluntariados" y, en un `<details>`, cuáles, con la ONG y las horas de cada uno. Del lado del voluntario, `CompanySection` ("Empresas", en el perfil y en Configuración, ancla `#empresas`) acepta, rechaza o deja (dejar pide confirmación) y avisa qué ve la empresa si acepta; se oculta sin datos. Avisos: `company_invite` lleva a `/profile#empresas` y `company_joined` a `/company/empleados`.
- **`NGOPatrocinios`:** pendientes (logo de la empresa con `Avatar kind="org"`, a quién le toca, el mensaje, lo que ofrece la empresa con `offerText`, y "Ver acuerdo") e historial con el estado como chip (`SPONSORSHIP_BADGE`: "Aceptado" en `people-soft`, el resto gris); cada fila lleva a su acuerdo. Aceptar y rechazar es en el acuerdo, con los puntos a la vista: cerrarlo no tiene vuelta. Carga con esqueleto.
- **`NGOPatrocinios` y `SponsorshipAgreementScreen`:**
  - **Puntos (§325):** una sola lista con filtros por parte (con la cantidad) y el total de dinero (no, si quedó rechazado); cada punto dice de qué parte es ("Aporta …" / "Ofrece …"), quién lo agregó y quién lo editó. Los propios tienen editar y borrar, y hay "Agregar punto", mientras el acuerdo está abierto.
  - **Cambios desde tu aceptación (§325):** si acepté una versión anterior a la vigente y el acuerdo está abierto, pide el historial y `changesSince` (`lib/sponsorship.ts`) marca los puntos nuevos o editados (con "Antes:") y avisa los quitados. Uno agregado y quitado después no cuenta. Si el historial falla, sin marcas.
  - **Borrador (§327):** agregar, editar y quitar van a un borrador (`lib/sponsorshipDraft.ts`): los puntos se ven "Sin guardar" o "Se va a quitar" (con "Deshacer", sin confirmación) y la barra "Cambios sin guardar" (pegada abajo; en el celular, arriba de la barra inferior) tiene "Guardar cambios" (`saveChanges` con la versión vigente) y "Descartar" (con confirmación). Con borrador, "Aceptar" está desactivado y cerrar o recargar la pestaña pide confirmación (`beforeunload`). Un 409 recarga el acuerdo y deja el borrador. La sección de puntos no lleva `overflow-hidden` (rompería el `sticky`).
  - **Historial incompleto:** si el historial empieza después de la versión que acepté, el aviso dice "al menos" (o "Hubo cambios") y que lo anterior no se guardaba.
  - **Disposición:** desde `lg`, la lista a la izquierda y la aceptación y la charla en una columna de 360 px.
  - **Historial (§326):** "Historial de versiones" (encabezado) y "Ver qué cambió" (aviso) llevan a la misma URL + `/historial`.
  - **Aceptación:** quién aceptó la vigente (y cuándo) y qué versión había aceptado quien no; "Aceptar" manda `version`, y "Rechazar acuerdo".
  - **Charla:** el mensaje de la propuesta y los mensajes.
  - **Cerrado:** cuando se cierra, un mensaje lo dice (a quien lo cerró y a quien lo tenía abierto). Debajo de "Acuerdo cerrado", cómo sigue y "Escribirle a <la otra parte>", que abre el chat. Lo que se estaba escribiendo en la charla queda a la vista y va como borrador a ese chat (`state.draft`, que lee `ChatThread`). Los puntos y el total son los acordados: los cambios que no se llegaron a guardar no se muestran, y una línea dice cuáles no entraron.
  - Un 409 o un 404 recargan el acuerdo. Si ya no está (la empresa puede retirar la propuesta mientras la ONG la mira), lo dice y ofrece volver; también si se entera por un aviso en vivo.
  - **En vivo:** con cada aviso (`useLiveRefresh`) vuelve a pedir el acuerdo y la charla, sin tocar el borrador, el punto que se está editando ni el mensaje a medio escribir; si falla, queda lo que se ve. Si cambió la versión lo dice (`useToast`), y un "Aceptar" en el segundo siguiente no cuenta: nadie acepta lo que no vio. Quien guarda cambios lee que la versión nueva la tienen que aceptar las dos partes, también la suya.
- **`SponsorshipHistoryScreen` (§326):** pide el acuerdo y `GET …/historial` juntos. A la izquierda las versiones (de la más nueva a la más vieja: quién, qué hizo y quién la aceptó); a la derecha el detalle de la elegida, que arranca en la más nueva ("Vigente"): quién la aceptó y cada cambio con Agregó/Editó/Quitó en texto, antes y ahora, con el monto. La primera versión (`first_version`), si no tiene cambios, muestra el mensaje al proponer. Si el historial empieza después de esa, lo avisa; si la empresa había retirado una propuesta anterior, dice que las versiones anteriores eran de esa. Angosto (< 1024 px), elegir una versión baja hasta el detalle. "Volver al acuerdo" es la URL sin `/historial`.
- **`NGOKPIs`** (título "Impacto"): el CRUD de indicadores (en pantalla dice "indicador", nunca "KPI"). Arriba, hasta cuatro indicadores numéricos en grande; sin color por tipo. Borrar pregunta con `useConfirm` y avisa el error con `useToast`. No tiene el gráfico por mes ni "Publicar como dato de impacto" del diseño. **`NGOMoments`:** `MomentsFeed` con `ngo_id`; hasta tener el id no muestra nada.

### Empresa
- **`CompanyDashboard`:** 4 KPIs y los proyectos; cada fila lleva a su acuerdo (y el título del acuerdo, a la página del voluntariado). Las horas y los voluntarios se muestran solo en patrocinios aceptados; en los pendientes, a quién le toca.
- **`SponsorshipTurn`:** "Te toca aceptar" o "Falta que acepte la ONG" ("la empresa", si mira la ONG), en un acuerdo abierto. Es el único lugar de ese texto: lo usan `CompanyDashboard`, `CompanyOwnProfile`, `NGOPatrocinios` y el encabezado del acuerdo, con `my_accepted` de las listas o `accepted` del acuerdo. Con el voluntariado cancelado o finalizado (`project_status`) dice que ya no se puede aceptar (`acceptBlocked`, de `lib/sponsorship.ts`), y el acuerdo no ofrece aceptar.
- **`CompanyOwnProfile`:** perfil y patrocinios (proponer, retirar con `useConfirm`, "Ver acuerdo"). "Proyectos patrocinados" son los aceptados, los mismos que cuenta el número de arriba; las pendientes y las rechazadas van aparte, en "Propuestas". Con `?proponer=<projectId>`, abre "Proponer" con ese proyecto elegido; si ya tiene ahí una propuesta o un acuerdo, abre ese. El listado pide `limit: 500`. En cada patrocinio el título usa hasta dos renglones y el estado va debajo (a 375 px se cortaba); el tacho se llama "Retirar la propuesta para <proyecto>".
- **Pantallas sueltas (T11):** las vueltas de pago, borrar cuenta, privacidad, Momentos, el selector de lugar, la sección de Mercado Pago y las dos pantallas de la empresa usan los tokens, `ui/Button` (con "Guardando…", "Enviando…", "Buscando…", "Borrando…") y esqueletos. `LooseScreensT11.test.tsx` no deja volver la paleta vieja, las sombras con nombre ni la rueda de carga a esos once archivos.
  - **Proponer con puntos (§329):** "Qué proponés aportar (opcional)": los puntos se arman antes de mandar, con `SponsorshipPointForm` y un borrador de `lib/sponsorshipDraft.ts` (solo agregados; cada uno con editar y borrar), y viajan con la propuesta (`toPoints`). Sin puntos, el pedido de siempre. Hasta 20 (después no ofrece "Agregar punto"). Con un punto a medio escribir no manda. Un error del backend se muestra y los puntos quedan.
  - Si el proyecto elegido tiene una propuesta rechazada, avisa que los puntos de ese acuerdo se mantienen y lleva al acuerdo.
- **`SponsorshipPointForm`:** el formulario de un punto (tipo, detalle y monto solo en dinero; "Listo" y "Cancelar"). Controlado: lo usan el acuerdo y "Proponer". "Listo" no entrega un punto sin detalle, ni uno de dinero sin un monto mayor a 0 (`pointErrors`): lo dice en cada campo.
- **`CompanyPublicProfile`:** la pestaña Patrocinios usa `sponsored_projects`.
- **`lib/sponsorship.ts`:** etiquetas y colores de los estados de un patrocinio, `POINT_TYPE_LABEL`, el valor del formulario de un punto (`PointFormValue`, `newPointForm`, `editPointForm`, `formFields`), `offerText` (qué ofrece la empresa), `acceptBlocked`, `sponsorLink` (el botón de la empresa en un voluntariado) y `changesSince`.

### Momentos
- **`MomentsPage`**, **`MomentsFeed`** (paginado, con "Compartir un momento"), **`PostCard`**, **`PhotoCarousel`** (botones, teclado, deslizar), **`PostComposer`** y **`MomentsGrid`** (miniaturas de 3 × 3, que abren la publicación en un modal).
- **`can_delete` lo decide el servidor:** el cliente solo lo usa para elegir el texto de la confirmación.
- **Me gusta optimista:** se revierte si falla, ignora los toques mientras hay un pedido en curso y, sin sesión, abre el login.
- **Paginación:** el `offset` es lo que *devolvió* el servidor. Se deduplica por id, se ajusta al publicar o borrar, y una respuesta vieja se descarta.
- **Recarga:** el feed recarga cuando cambia el **id** del usuario.
- **Compositor:**
  - hasta 5 fotos y 500 caracteres;
  - comprime al publicar: si una foto falla, no sube nada;
  - queda bloqueado después de publicar y pregunta antes de descartar.
- **`NGOProjectDetail`:** muestra el `MomentsFeed` del proyecto sin compositor.

### Chat y asistente
- **`MessagesScreen`:** buscador, el asistente fijado arriba y un punto de no leídos. Mientras cargan las conversaciones, un esqueleto; si no se pudieron cargar, el motivo con "Reintentar".
- **`ChatThread`:** el historial, el envío por REST y marcar como leído lo que se muestra.
  - Con cada conexión (`connectionTick`) vuelve a pedir la conversación y la mezcla por `id` con lo que ya se ve: no repite mensajes, no toca el borrador ni mueve la pantalla si la persona está leyendo más arriba.
  - Si no se pudo cargar, el motivo con "Reintentar". Un envío que falla vuelve al borrador. Cada envío lleva un id (`client_id`), y mandar de nuevo el mismo texto lleva el mismo: si el primero se había guardado, no queda repetido.
- **`AssistantScreen`:** usa `api.faqs`.

## 4. Contextos y cliente HTTP

- **`AuthContext`** (`useAuth`): `user`, `token`, `initializing`, `isAdmin`, `account`, `login`, `register`, `googleLogin`, `googleRegister`, `logout`, `updateUser`, `replaceToken`, `openAuthModal(mode)`, `closeAuthModal`.
  - `replaceToken(t)` (§358): cambia el token sin tocar el usuario. Lo usa `PasswordSection`: al cambiar la contraseña el backend cierra las demás sesiones y manda uno nuevo.
  - `isAdmin` sale de `is_admin` de `GET /auth/me`: al montar y, después de entrar (el login no lo trae), con un pedido aparte que no se espera. Una respuesta que llega después de `logout` no cuenta. Es cosmético: solo muestra el link al panel.
  - `account` es la organización de una ONG o una empresa: `{ name, avatar }`, de `profile.nombre` y `profile.foto_perfil` de `GET /auth/me`. Llega junto con `isAdmin` (mismo pedido, mismas reglas). Es `null` para un voluntario, hasta que responde `/auth/me` y si falla. `updateUser` (cambio de foto) le cambia el `avatar`; cambiar el nombre de la organización no lo actualiza hasta recargar. No se guarda en `localStorage`.
  - Al montar con un token guardado, `user` es el de `v_user` desde el arranque y se revalida con `GET /auth/me` (`initializing` en `true` hasta que contesta). Cierra la sesión **solo** ante un 401 o 404; con otros errores (por ejemplo, un 502 de Render dormido) sigue con `v_user`.
  - **Otra pestaña del mismo navegador** (evento `storage`): si entró con otra cuenta, esta se recarga con esa, para no mostrar una y guardar en la otra; con la misma, toma el token nuevo. Si la cerró, esta sigue como estaba hasta el próximo pedido.
  - `logout` solo borra `v_token` y `v_user`: el token no se invalida en el servidor.
- **`ChatContext`** (`useChat`; `useChatOptional` da `null` sin proveedor): `conversations`, `conversationsLoading`, `conversationsError`, `unreadTotal`, `connected`, `refreshConversations`, `onMessage(cb)`, `notificationTick`, `connectionTick`.
  - `notificationTick` sube en uno con cada `{ type: 'notification' }` del servidor. El aviso no trae el contenido: quien lo usa (`useBadges`, `NotificationsScreen`) lo pone como dependencia y vuelve a pedir sus datos.
  - Abre el WebSocket (`BASE` con `/api` → `/ws`) cuando hay sesión.
  - Con cada `connected` del servidor, también el primero, se pone al día: vuelve a pedir las conversaciones y sube `notificationTick` y `connectionTick`. Lo que llega sin conexión está guardado, pero el servidor no lo manda.
  - Reconecta con backoff (1, 2, 4, 8 s, tope 10 s), salvo ante un `4001`. Al volver a la app (`visibilitychange`) o a internet (`online`), en el momento.
  - Cada mensaje entrante refresca las conversaciones.
- **`UiProvider`:** `useConfirm()` (asíncrono: en los tests se espera con `waitFor`; la pregunta se cierra y devuelve el foco antes de contestar) y `useToast()`. Sin el proveedor, usa `window.confirm` y `console.warn`.
- **`lib/api.ts`:** único cliente HTTP, con todos los tipos del dominio.
  - `req()` fuerza JSON.
  - `upload(form, método)` **no fija `Content-Type`** (multipart).
  - `readJson`: si `!res.ok`, lanza `ApiError(data.error || fallback, status, data.code)` (`code` solo cuando el backend lo manda, para no comparar textos): "El servidor no está disponible…" para 502/503/504 y "Error del servidor" para el resto. Si la respuesta es OK pero no JSON, "Respuesta inesperada del servidor".
  - Un corte (la API dormida, sin internet) es `NetworkError`, que extiende `TypeError` y ya trae el texto en castellano; `userMessage` y `describeLoadError` lo reconocen por eso y ponen el de su pantalla. Un pedido abortado (`AbortError`) y un error del código pasan como están.
  - Namespaces: `auth`, `projects`, `enrollments`, `ngos` (con `mercadopago`, `patrocinios`, `validation`), `admin` (`validations`), `empresas`, `sponsorships`, `team`, `follows`, `messages`, `posts`, `donaciones`, `voluntarios` (`cv`, `habilidades`), `faqs`, `notifications`, `catalog`, `stats`; además `geocodeAddress`.
  - `lib/api.contract.test.ts` controla las URLs y los cuerpos.
- **`lib/format.ts`:**
  - `parseBackendDate`: toda fecha del backend pasa por acá; la usan `timeAgo` y `formatTime`.
  - `formatDateOnly`: fechas sin hora, nunca `new Date("YYYY-MM-DD")`. `formatLongDate`: la misma en una oración ("6 de enero de 2027").
  - `formatMonthYear`: "abril 2026" (sin "de"); "" si no es una fecha.
  - `formatMoney`: la única forma de escribir plata (`$ 32.000`, espacio duro, `es-AR`, centavos solo si los hay, y entonces con dos decimales: `$ 99,50`).
  - `normalizeText`, `compactNumber`, `truncateText`, `userMessage(err, respaldo)` y `FOLLOW_ERROR`.
- **Otros de `lib/`:**
  - `imageCompress.ts`: 1600 px, JPEG 0,82; `MAX_UPLOAD_BYTES` = 8.000.000, igual que el backend. Un JPEG se recodifica siempre, para que no suba con la ubicación que guarda la cámara.
  - `cv.ts`: PDF de hasta 5 MB.
  - `donations.ts`: de 100 a 500.000 pesos enteros.
  - `useTheme.ts`: tema en `v_theme`, que `index.html` aplica antes de pintar.
  - `useGoBack.ts`: los botones "Volver". Sin pantalla anterior (se entró por un link), llevan al inicio o a donde diga la pantalla. Un test no deja usar `navigate(-1)` suelto.
  - `useMenu.ts`: lo que se abre al tocar un botón y queda flotando (los tres puntos de `PostCard` y `MyParticipation`, el panel de la barra de solo íconos). Se cierra con un toque afuera, con Escape o con Tab, y el foco vuelve al botón. Debajo de los tres puntos va `ui/MenuPanel.tsx`, que se trae a la vista. Un test no deja escribirlo de otra forma ni usar `role="menu"` (promete flechas que no hay).
  - `menuCounts.ts`: `recount(pedido)` avisa al menú que vuelva a contar cuando el pedido sale bien. Un endpoint nuevo que cambie algo de `useBadges` va envuelto en él.
  - `useLiveRefresh.ts`: vuelve a pedir lo que está a la vista con cada aviso en vivo (`notificationTick`), para que la pantalla no contradiga los números del menú. Durante la primera carga espera a que termine.
  - `useExpiredSession.ts`: en las pantallas que solo existen con la sesión iniciada (Panel de la ONG, perfiles propios), un 401 la cierra, va a la portada y abre el ingreso. Ir a la portada con la sesión puesta vuelve a la misma pantalla, sin parar: con cualquier otro error, la pantalla lo muestra con "Reintentar".

## 5. Convenciones

- **Componentes:** export nombrado, igual al archivo. Sin `memo` ni `useCallback`. Las pantallas leen `useParams()` y `useAuth()`.
- **Errores de carga:**
  - Una pantalla de un recurso por id usa **`<LoadError />`** (`describeLoadError`):
    - 404 → "no existe";
    - 403 → el mensaje del servidor;
    - 5xx o sin red → "Reintentar".

    "Volver" aparece solo si hay historial; si no, "Ir al inicio". Nunca `navigate(-1)` + `return null`.
  - Un listado o sección usa **`<InlineError />`** con "Reintentar". **Nunca** muestra el estado vacío ante un error.
  - Los dos ya tienen `role="alert"`: no envolverlos en otro.
  - Una acción que falla muestra su mensaje con `role="alert"`; el estado queda como estaba.
  - No hay error boundary.
- **Respuestas viejas:**
  - Si un efecto depende de un parámetro que cambia sin desmontar la pantalla: `let cancelled = false` y `if (!cancelled)` antes de cada `set…`.
  - Si la carga se dispara desde varios lugares: `useLatestRequest()` (`start()` / `isLatest(req)`).
- **Modales:** siempre `<Modal>` (`role="dialog"`, Escape, foco atrapado y devuelto), nunca un `div fixed` propio. Va con `labelledBy` o `label`.
  - Si cerrar puede perder datos: `closeOnOverlay={false}` y confirmar.
  - `FilterModal` y el mapa ampliado usan `createPortal`, por encima de Leaflet, con `z-50` (los avisos, `z-[60]`, quedan arriba).
  - No agregar listeners de Escape en `window`.
  - Las hojas usan `Sheet` (abajo en el celular, diálogo en escritorio).
- **Accesibilidad:**
  - Un botón con solo un ícono lleva `aria-label`, que dice sobre qué actúa (`Aprobar a ${nombre}`). Los botones que alternan un estado usan `aria-pressed` con un nombre fijo.
  - Un campo con etiqueta visible usa `<label htmlFor>` + `id` y un `aria-label` con el mismo texto. El `placeholder` no cuenta como etiqueta.
  - Una tarjeta que navega es un `<Link>`, no un `div` con `onClick`.
  - Los indicadores de carga usan `role="status"`.
  - `AppShell` pone el único `<main>` (una pantalla no agrega otro) y copia el `<h1>` de la pantalla al título de la pestaña ("Explorar · Sumate"). Toda pantalla tiene su `<h1>`, también las que solo piden iniciar sesión y `LoadError` (un aviso chico, con `font-normal`). Un `<aside>` de pantalla lleva `aria-label`: el menú ya es otro.
  - Una foto que lleva al mismo lugar que el nombre de al lado va con `aria-hidden` y `tabIndex={-1}`: un solo link para el teclado y el lector.
  - `A11yNames.test.tsx` revisa pantalla por pantalla: una pantalla nueva se suma ahí.
- **`PasswordInput`:** el botón del ojo es `type="button"`, siempre "Mostrar…", con `aria-pressed`.
- **`Avatar`:** redondo para personas y cuadrado para organizaciones. Sin foto (o con una de DiceBear, o si la foto no carga) muestra iniciales.
- **`Photo` (`ui/Photo.tsx`):** toda foto que no es un avatar. Sin foto, o si no carga, queda el mismo lugar con `surface-soft` y el logo; guarda cuál falló, así que no la vuelve a pedir. Nadie más usa `<img>` (lo controla `designRules.test.ts`), salvo la vista previa de `PostComposer`.
- **`formatMoney`:** usa un espacio duro (`$ X`).

## 6. Estilos y tokens

- **Base:** Tailwind 4 con clases en el JSX, íconos de `lucide-react` y la fuente Plus Jakarta Sans (`public/fonts`).
- **Tokens** (`styles/theme.css`, claro y oscuro): `ink`, `surface`, `canvas`, `hairline`, `brand` (azul, solo para dinero), `people` (verde, para personas), `critical`, `like` y `star`.
- **Paleta vieja:** la de Tailwind (`blue`, `sky`, `indigo`…) está remapeada a la escala neutra.
- **Contraste** (`styles/paletteContrast.test.ts`):
  - exige 4,5:1 a todo `text-white` sobre `bg-<color>-<tono>`, a los textos de color y a los tokens usados como texto, en los dos modos;
  - también a `text-white` y `text-on-ink` sobre los tokens (`bg-ink`, `bg-ink-muted`, `bg-critical`, `bg-like`) y a los grises desde `gray-400` sobre `gray-50`;
  - ningún número sobre `bg-critical` o `bg-like` mide menos de 12 px;
  - las listas de conocidos están vacías: cualquier caso nuevo hace fallar el test.
- **Ancho de las pantallas** (`app/layout/pageWidth.test.ts`): toda raíz de pantalla con `mx-auto` lleva `w-full`. Sin eso no se estira dentro de `AppShell` (flex en columna) y un texto que no corta da scroll horizontal en el celular.
- **Globito de no leídos:** `bg-critical text-on-ink text-xs`. `like` es solo para el corazón.
- **Pies fijos de `CreateVoluntariado` y `ProjectDetails`** (`app/layout/fixedFooter.test.ts`): usan las medidas de `AppShell` (barra lateral de 72 y 244 px, barra inferior de `56px + área segura`). Si cambian en `AppShell`, el test obliga a cambiarlas en los pies. Lo que flota en el medio ("Mapa" de `ExploreScreen` y las elegidas de `NGOApplications`) se centra en el contenido, no en la ventana: `50%` más la mitad de la barra lateral.
- **Plata y promedios:** montos con `formatMoney` (`$ 8.500`), nunca `toLocaleString()` sin `es-AR`; promedios con coma (`4,5`). Otro número (horas, personas, lugares) con `formatNumber`, "1.240 seguidores" con `followersText` (lo controla `designRules.test.ts`), y el valor de un indicador con `volunteering/kpiValue.ts`.
- **Lo que escribe la gente** (descripciones, mensajes, reseñas, notas) parte las palabras largas: un link pegado, si no, se corta o agranda la pantalla del celular. `break-words` y, adentro de una columna flexible o una grilla, `wrap-anywhere` (lo controla `designRules.test.ts`).
- **Reglas chicas** (`app/layout/designRules.test.ts`, mira el código de toda la app): el `Heart` de lucide solo en `PostCard` (el "me gusta"), ninguna clase `uppercase`, ningún emoji.
- **Sin diálogos del navegador** (mismo test): nadie llama a `alert()`; `window.confirm` solo en el respaldo de `UiProvider`; todo archivo que llama a `confirm(...)` lo saca de `useConfirm`. Preguntas con `useConfirm`, avisos con `useToast`.
- **Azul y verde** (mismo test): ninguna clase `emerald`/`green`/`teal`/`lime` (el verde es el token `people`); `bg-people` y `bg-brand` solo en una lista de archivos (inscribirse, donar, barras, tipo, "te aceptaron", logo); los enlaces van en `text-ink font-semibold underline`, nunca `text-brand-text` con `underline`; los indicadores de carga, en `ink` o `ink-muted`. Todo botón que no sea Inscribirme ni Donar: `bg-ink text-on-ink`.
- **`Avatar`:** las iniciales miden 12 px como mínimo. En la navegación, el aro del ítem activo sigue la forma del avatar (redondo para una persona, 28 % para una organización). El avatar de la cuenta de una ONG o una empresa se dibuja con `account` (logo y nombre de la organización); sin `account`, con `user`.
- **Cargando** (`components/LoadingSkeletons.test.tsx`): ninguna pantalla centra un `Loader2` en un contenedor del alto de la pantalla. Se usa un esqueleto: `role="status"` con su `aria-label` y, adentro, bloques `.skeleton` bajo un `aria-hidden`. Los spinners dentro de una sección o de un botón siguen permitidos.
- **Botón con la acción en curso** (`busy` de `ui/Button`): no se deshabilita, porque el navegador le sacaría el foco. Queda con `aria-disabled`, se ve apagado e ignora el clic; en un test se mira eso y que un segundo clic no mande nada, no `toBeDisabled()`.
- **Botones de ícono** (`app/layout/iconButtonSize.test.ts`): miden 44 px, `w-11 h-11 flex-shrink-0` (o `IconButton` de `ui/Button`). Sin `shrink-0`, en una fila flex ceden ancho al texto de al lado. Un botón que pierde el texto en el celular (`hidden sm:inline`) también mide 44 ahí.
- **Combinaciones correctas:**
  - Botones llenos: `bg-ink text-on-ink`, `bg-people text-white`, `bg-critical text-on-ink`.
  - Texto de color: `text-people-text` y `text-brand-text`, **no** `text-people` ni `text-brand`.
  - Fondo suave: `bg-brand-soft`, no `bg-brand/20`, que el test no puede medir.
  - Pastillas: `bg-people-soft text-people-text` (aprobado), `bg-surface-soft text-ink-soft` (pendiente), `bg-surface-soft text-critical` (rechazado).
- **`TypeBadge`:** azul para Fugaz, verde para Sostenido.

## 7. Problemas conocidos

- **Sin paginación real** en Explorar (500) ni en el chat (300).
- **Validaciones duplicadas** con el backend: auth, palabras prohibidas (un test controla que sean iguales) y los topes de los formularios.
- **Un 401 a mitad de la navegación** no lleva al login de manera uniforme.
- **No hay error boundary:** un throw en el render deja la pantalla en blanco.
- **Pantallas con más riesgo y menos tests de lógica:** `NGOProjectDetail`, `MyParticipation` y el JSX de `CreateVoluntariado` (su lógica sí está probada).
- **Sin verificar con personas reales:** el aspecto visual, el deslizar en un celular real y el lector de pantalla.
