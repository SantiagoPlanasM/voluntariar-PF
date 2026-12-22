> **Archivo (histórico).** El plan como estaba hasta el 15/12/2026, sin cambios en el texto. Lo que falta hoy está en
> [`../PLAN_FEBRERO.md`](../PLAN_FEBRERO.md).

# PLAN_FEBRERO.md — Lo que sigue hasta la presentación final

> Estado al 15/11/2026. El 5/11 fue la presentación de avances; la final es **después de febrero** (falta la fecha exacta).
> El proyecto es académico y no se lanza al mercado, pero se sigue mejorando. Las reglas de trabajo no cambian (`CLAUDE.md`).
> Producción está en `c65c1e3` (CI #101, Deploy #97 y SonarCloud en verde el 14/11, 0 issues abiertas). Investigación de pagos:
> [informe de Mercado Pago](https://claude.ai/artifact/WF4evt666tG7cXNkGWJGc2).

## Para retomar (próxima sesión)

En este orden:

1. [x] **Patrocinio, paso 5: proponer con puntos** (§329, 12/11). En producción (`1088775`): CI, Deploy (smoke y E2E)
   y SonarCloud en verde. Falta la prueba del usuario en la interfaz.
2. **Revisión de todo el frontend contra el diseño** (pedido del 12/11). **Lo próximo.** El diseño es `docs/DESIGN.md` (1.1, el
   rediseño de §239–§240). Va después del paso 5 para que cubra las pantallas del patrocinio ya terminadas. Son varias
   sesiones: se hace por tandas y **no se arregla nada sin que el usuario elija** (regla 16).
   - **a. Barrido por código** (barato, sin navegador). Lista de reglas sacada de "Hacer y no hacer", "Accesibilidad",
     "Paneles de gestión" y "Comportamiento responsive", buscada con Grep en `frontend/src`:
     colores fuera de los tokens (hex sueltos, `yellow`/`amber`/`orange`, colores por categoría o por rol);
     azul que no sea dinero o marca y verde que no sea personas; degradés; sombras en el feed y en los paneles;
     tarjetas dentro de tarjetas; `alert()`/`window.confirm()`; tocables de menos de 44 px (`h-8`, `w-8`, `p-1` en
     botones de ícono); íconos sin nombre accesible; fechas y números sin `es-AR` (`toLocaleString()` pelado, ya
     anotado en `NGOProjectDetail`); corazón usado para "seguir"; insignia de verificada que falte donde aparece una ONG.
     - [x] **Hecho el 12/11** sobre los 117 archivos fuente de `frontend/src` (sin tests). Solo Grep y un script que
       lee las etiquetas tocables: **nada se miró en un navegador** y nada se arregló. Hallazgos (B = barrido):
       - **B1. `window.confirm`**: queda uno, `CompanyOwnProfile:125` (retirar propuesta). `alert()`: 0.
         **Corregido el 14/11 (§339):** la búsqueda llevaba `window.` y se le pasaron un `confirm()` en `NGOKPIs`
         y seis `alert()` (`NGOKPIs`, `NGOProjectDetail` ×3, `ProjectMap` ×2). Ya no queda ninguno.
       - **B2. Formato argentino**: `NGOProjectDetail:170` (`$` pegado y `toLocaleString()` sin `es-AR`);
         `ReviewsModal:158` (promedio con punto, "4.5"); `formatPesos` escribe `$32.000` sin espacio
         (`DonationReturn` y los mensajes de monto mínimo y máximo). Hay cuatro formas de escribir plata:
         `formatPesos`, `formatMoney`, el `nf` de `Meter` y un `money()` local.
       - **B3. Verde que no es personas** (se ve): botones verdes en `DonationReturn:66,78`, `MercadoPagoReturn:44`,
         `NGOPatrocinios:93`, `CreateVoluntariado:573,637`, `ReviewsModal:244`, `ProjectMap:571,810`; enlaces verdes
         en `PrivacyPage:22` y `MomentsGrid:103`; spinners verdes (`FollowListModal`, `ReviewsModal`, `RequireRole`,
         `NGOMoments`); iniciales sobre verde (`FollowListModal:81`, `ReviewsModal:287`); chips verdes por rol y por
         tipo (`NGOEmpleados:61`, `NGOKPIs:13`); bloque verde de la reseña (`ReviewsModal:186`).
       - **B4. Azul que no es dinero**: 13 enlaces `text-brand-text underline` (`MyParticipation` 5, `InterviewPanel` 3,
         `ProjectDetails` 2, `CompanyOwnProfile` 2, `NGOPatrocinios` 1; el diseño pide `ink` peso 600) y el chip de
         filtro elegido de `NGOProjectDetail:215` (`bg-brand`).
       - **B5. Paleta vieja** (no se ve, por el remapeo de `theme.css`; es deuda): unas 597 clases `gray/blue/emerald/…`
         en 29 archivos, 452 en nueve: `ProjectMap` 95, `CreateVoluntariado` 79, `NGOKPIs` 53, `ReviewsModal` 51,
         `FilterModal` 43, `NGOProjectDetail` 40, `NGOEmpleados` 37, `CompanyOwnProfile` 30, `NGOPatrocinios` 24.
       - **B6. Colores fijos que no cambian en oscuro**: `ReviewsModal:294` (`bg-[#e4f1e0] text-[#255f24]`),
         `ProjectMap:473,476,705,709` (fondo del mapa), `FeedPostCard:180` (`text-[#d12d21]` sobre chip blanco:
         puede ser a propósito). `CATEGORY_COLORS` de `ProjectMap` quedó con todas las categorías iguales (sobra).
       - **B7. Sombras**: 48 `shadow-sm/md/xs` que ya no dibujan nada (remapeadas). Visibles fuera de lo que flota:
         `CreateVoluntariado` (3, dos con color), `ProjectMap` (4) y el pin de `mapTiles`.
       - **B8. Tocables de menos de 44 px**: 69 con alto explícito (28 px: 5, 32 px: 23, 36 px: 17, 40 px: 24). Los
         de 40 y los chips de 32 siguen los tamaños del propio `DESIGN.md` (`button-md`, `chip`), que choca con
         "todo lo tocable mide 44". **Decidido el 12/11:** 40 y 32 quedan; 44 solo para los botones de ícono
         (`DESIGN.md` → Accesibilidad ya lo dice así). Los que hay que mirar son los botones de ícono de 28 a 40 px:
         `ProjectMap` 11, `NGOKPIs` 4, `NGOProjectDetail` 3, `CompanyOwnProfile:373` y los "Cerrar" de
         `FilterModal`, `FollowListModal`, `ReviewsModal` y `MomentsGrid`. El script no ve botones sin alto explícito.
       - **B9. Spinner a pantalla completa** (el diseño pide esqueletos): `CreateVoluntariado:192`,
         `CompanyOwnProfile:153`, `NGOProjectDetail:121`, `TeamPanel:33`, `RequireRole:33`. Hay esqueletos en 14 pantallas.
       - **B10. Chicos**: dos contadores a 11 px (`AppShell:39`, `NGODashboard:195`); mayúsculas en
         `CertificatePage:48`; corazón como ícono de Mercado Pago (`navConfig:97`) y del rol ONG (`AuthModal:128`);
         emojis en el paso "Revisar" de `CreateVoluntariado:602,604`; `rounded-3xl` en `ProjectMap`.
       - **B11. Insignia de verificada**: la muestran 6 componentes. Nombran una ONG sin ella, entre otros,
         `VolunteeringTile`, `FeedSidebar`, `PostCard`, `MainFeed`, `MyParticipation`, `CompanyPublicProfile`,
         `VolunteerProfile`, `VolunteerPublicProfile`, `ProjectMap` y `CertificatePage`. **Sin confirmar** en cuáles
         el endpoint manda el dato: se mira en 2b.
       - **Sin hallazgos**: degradés (0), `alert()` (0), `<img>` sin `alt` (0), botones sin texto ni `aria-label` (0,
         con una heurística que deja pasar casos), `fetch` fuera de `api.ts` (0), "Voluntariar" (0), `lang="es"`.
       - **No se puede ver por código**: tarjetas dentro de tarjetas, sombras en el feed, contraste real y todo lo
         visual. Queda para 2c.
   - **b. Inventario de pantallas**: cada sección de `DESIGN.md` (Componentes, 1.1 y Paneles) contra su componente, con
     *igual / distinto / falta / sobra*. Prioridad a las que **nunca se revisaron**:
     - las que §240 dejó solo con la paleta remapeada: `NGOProjectDetail`, `NGOKPIs`, `NGOPatrocinios`,
       `CreateVoluntariado`, `ReviewsModal`, `FilterModal` (`NGOEmpleados` se saca en la Etapa 4: no revisarla);
     - las que se hicieron **después** de `DESIGN.md` 1.1 y no tienen sección propia: equipo de la ONG (`NGOTeam`,
       `TeamPanel`, `TeamInvites`), entrevistas (`InterviewPanel`), patrocinio (acuerdo e historial; ahí sumar el
       [lienzo del 11/11](https://claude.ai/artifact/EvgwaAnYzYoiTzpAPSX6BZ)), validación de ONG y admin
       (`NGOValidation`, `AdminValidations`), postulaciones (`NGOApplications`), ingreso con Google, Mercado Pago
       (`MercadoPagoAccount`, retornos), certificado, restablecer contraseña, transparencia.
     - [x] **Hecho el 12/11**, leyendo el código de cada pantalla (no el navegador). Tres grupos (I = inventario):
       - **I1. Siguen con la interfaz vieja** (colores nuevos por el remapeo, forma vieja): no usan `ui/Button`, ni
         `fieldStyles`, ni `Sheet`; títulos de 16 px en vez de `title-lg`; "Volver" de 36 px; bloques `bg-white` con
         `rounded-2xl` y `shadow-sm` muerta.
         - `NGOProjectDetail`: **distinto**. Dos cajitas con barras propias en vez de `Meter`; chip de filtro azul;
           iniciales sobre azul en vez de `Avatar`; botones de ícono de 28 px (CV y mensaje, este sin `aria-label`,
           solo `title`); "Aprobar" verde suave; botón "KPIs" en vez de "Impacto".
         - `NGOKPIs`: **distinto** de "Reportes de impacto". **Falta** el gráfico por mes y "Publicar como dato de
           impacto"; **sobra** el ícono con fondo en cada fila y el chip de color por tipo; título "KPIs de Impacto".
         - `NGOPatrocinios`: **distinto**. "Aceptar" verde (aceptar un patrocinio no es inscribirse), enlace azul,
           iniciales de la empresa sobre gris con otra forma que `Avatar kind="org"`, spinner en vez de esqueleto.
         - `CreateVoluntariado`: **distinto**. Tiene 3 pasos y el diseño pide 5 (**falta** "Dinero" como paso y
           "Revisar" con la tarjeta tal como se ve en el feed; hoy es un resumen de texto con emojis); arriba hay
           barra **y** pastillas de pasos; "Continuar" con sombra de color y "Publicar Voluntariado" verde; no guarda
           borrador al salir; el pie fijo usa `md:left-60` (240 px) y la barra lateral mide 72 o 244: **mirar en 2c**.
         - `ReviewsModal`: **distinto**. Es un diálogo propio, no `Sheet`; el promedio va en una caja con chip
           "Excelente/Muy bueno"; formulario en caja verde; chip "Participó" con color fijo; **falta** "Participó en
           … · abril 2026" y "Reseñas de personas que participaron"; título "Reseñas y Calificaciones".
         - `FilterModal`: **distinto**. Diálogo propio; "Categorías de Impacto"; "Personaliza tu búsqueda" (tuteo);
           "Cerrar" de 32 px sin `aria-label`; el botón "Mostrar N voluntariados" es `bg-ink text-white`: en oscuro
           sería blanco sobre casi blanco (**mirar en 2c**).
         - También viejas, fuera de esa lista: `CompanyOwnProfile` (formulario de edición y lista de patrocinios; lo
           de §329 ya usa tokens), `MercadoPagoAccount` (la sección del perfil; el aviso del Panel está bien),
           `MercadoPagoReturn`, `DonationReturn`, `DeleteAccountPage`, `PrivacyPage`, `FollowListModal`,
           `NGOMoments`, `MomentsGrid`, `LocationPicker`, `ProjectMap` (la más grande: 95 clases viejas, botones de
           28 a 36 px, "Ver Proyecto") y media `CompanyDashboard` (la lista "Tus proyectos").
       - **I2. Hechas después del diseño, sin sección propia: siguen las reglas de los paneles.** `NGOApplications`,
         `SponsorshipAgreementScreen`, `SponsorshipHistoryScreen`, `SponsorshipPointForm`, `NGOValidation`,
         `AdminValidations`, `NGOTeam`, `TeamPanel`, `TeamInvites`, `TeamSection`, `InterviewPanel`,
         `ResetPasswordPage`, `NGOTransparency`, `CertificatePage` y el ingreso con Google en `AuthModal`:
         fondo `canvas-soft`, bloques `surface` con borde `hairline`, sin sombra, título de 22 px, "Volver" de 44 px.
         Diferencias chicas:
         - `InterviewPanel` y `MyParticipation`: enlaces azules (B4); "Marcar realizada" en verde.
         - `NGOTeam:133`: "Sacar del equipo" de 36 px (ícono). `NGOTeam` y `TeamPanel` cargan con spinner.
         - `NGOApplications`: el aviso de resultado va siempre en verde; casillas nativas de 16 px.
         - Tres copias del mismo botón (`btn` local en el acuerdo, el historial, el formulario de puntos y
           `ResetPasswordPage`) en vez de `ui/Button`; `money()` local en vez de `formatMoney`.
         - `NGOValidation`: coincide con "Validación de ONGs" salvo la línea de tiempo (son tres bloques sueltos).
         - `AdminValidations`: tarjetas en vez de la tabla que dice el diseño (en celular se lee mejor así).
         - `CertificatePage`: papel blanco fijo en los dos temas y un rótulo en mayúsculas; es para imprimir.
         - [x] **Agregadas a `DESIGN.md`** (T13, §348, 26/11): sección "Pantallas de gestión agregadas después",
           más "Validación de ONGs" y "Registro e ingreso" al día.
       - **I3. Insignia de verificada (cierra B11). Hecho en §347 (T12), salvo lo que dice el punto 13.** El dato llega solo en las listas y el detalle de voluntariados
         (`ngo_verified`) y en el perfil de la ONG (`verified`). **Falta, y necesita backend**: "ONGs para seguir"
         (`FeedSidebar`), bandeja y conversación de mensajes, notificaciones, listas de seguidos
         (`FollowListModal`, perfiles), `MyParticipation` y el vínculo de `PostCard`. `VolunteeringTile` recibe el
         dato y no lo muestra (ahí el nombre va como texto secundario: decidir si lleva insignia).
       - **Para confirmar en 2c** (salen del código, falta verlos): el botón de `FilterModal` y los globitos
         `bg-ink-muted text-white` de `NotificationsScreen:17,24,28,34` en oscuro; el pie de `CreateVoluntariado`
         en 768–1023 px.
   - **c. En Chrome local** (memoria "Verificación local", datos de `npm run db:reset` en el backend): recorrido por
     rol (visitante, voluntario, ONG, empresa, admin), cada pantalla a **375 px y 1440 px**, **claro y oscuro**, más
     768 y 1024 px donde cambia la navegación. Es el punto 4 de "Guía para iterar" de `DESIGN.md`.
     - [x] **Hecho el 12/11** en Chrome local, con una base SQLite aparte (seed más un patrocinio con puntos y dos
       versiones, tres KPIs y una entrevista, cargados por la API). Dos partes:
       - **Medición automática** de 56 pantallas por rol (visitante 9, voluntario 15, miembro de equipo 6, ONG 17,
         empresa 9), cada una a 375 y 1440 px, en claro y oscuro (224 corridas), más 7 pantallas a 768 y 1024 px
         en claro. Un script dentro de la página midió: scroll horizontal, contraste de cada texto contra su fondo
         (4,5:1, o 3:1 en texto grande), botones de ícono de menos de 44 px, texto de menos de 12 px, y qué
         elementos usan el azul y el verde. No mide textos sobre fotos ni elementos con opacidad.
       - **Capturas** de las dudosas (unas 20 vistas). Hallazgos (C = Chrome); los que dicen "confirma" ya estaban
         en 2a o 2b:
       - **C1. Scroll horizontal a 375 px** (nuevo): `/company/dashboard` (76 px de más: se cortan las cifras, "Propuestas
         pendien…", y el estado de cada proyecto queda fuera de la pantalla) y `/ngo/patrocinios` (48 px: se corta
         "Rechazar" y el texto de la propuesta). A 768 y 1024 px no pasa. El resto de las pantallas, sin scroll.
       - **C2. Contraste del globito de no leídos** (nuevo): blanco sobre `like`, 3,91:1 en claro y 3,02:1 en
         oscuro, con texto de 11 px (barra lateral y Panel de la ONG). `paletteContrast.test.ts` no mira `bg-like`.
       - **C3. `FilterModal` en oscuro** (confirma 2b): "Mostrar 12 voluntariados" no se lee (blanco sobre casi
         blanco). Además: el punto de color de cada categoría no se ve, y "Elige según el tiempo y dedicación que
         desees aportar" (tuteo, se suma a "Personaliza").
       - **C4. Pie de `CreateVoluntariado`** (confirma 2b): a 900 px arranca a 240 px del borde con la barra lateral de
         72, así que queda corrido respecto del formulario. A 375 px queda 8 px por encima de la barra inferior y se
         ve el formulario por la rendija.
       - **C5. `NGOProjectDetail`** (confirma B2 y B8): en este Chrome el monto se ve `$8,500` (formato de EE. UU.);
         a 375 px "Volver" queda de 26×36 px; el tipo sale en minúscula ("fugaz").
       - **C6. Contraste 4,32:1** en claro: "Última actualización" de `/privacidad` y el título "Pendientes (2)" de
         `/ngo/patrocinios` (`gray-400` sobre `gray-50`).
       - **C7. Botones de ícono de menos de 44 px medidos** (confirma B8): "Volver" y "Compartir" de la página del
         voluntariado y las estrellas para puntuar (40); "Volver" de `NGOKPIs`, `CreateVoluntariado` y
         `NGOProjectDetail` (36); editar y borrar KPI (32); mensaje al inscripto y retirar propuesta (28); sacar del
         equipo (36); en el Panel a 375 px, rechazar y entrevista (32×36); "Volver" del asistente (37×44) y de
         `NGOTeam` (31×44) a 375 px.
       - **C8. Iniciales del avatar a 11 px** en los avatares chicos (32 px), en casi todas las pantallas.
       - **C9. Avatar de la cuenta en la barra**: para la ONG y la empresa muestra las iniciales de la persona
         ("AS", "AT") en un círculo, no el logo cuadrado de la organización. En `/ngo/patrocinios` el logo de la
         empresa sin foto sale con fondo rojo (imagen de DiceBear: no pasa por `Avatar`).
       - **C10. Mapa de Explorar en oscuro**: el fondo queda claro (B6) y en esta corrida no cargaron las imágenes
         del mapa (**sin confirmar** si es del entorno de prueba). El contador dice "10 proyectos".
       - **C11. Azul y verde medidos** (confirma B3 y B4): fuera de Donar, Inscribirme, montos, cupos y el tipo,
         aparecen en `NGOProjectDetail` (chip "Todos" azul, iniciales azules, enlaces de la entrevista),
         `NGOPatrocinios` ("Aceptar" verde, enlace azul), `NGOKPIs` (valores en verde), `CompanyOwnProfile` ("Ver
         acuerdo" azul) y `/privacidad` en oscuro ("Volver al inicio" verde).
       - **Sin hallazgos en la medición**: las 15 pantallas del voluntario y las del visitante no tienen fallas de
         contraste ni scroll horizontal (salvo C6); tampoco el acuerdo y el historial de patrocinio, postulaciones,
         validación, equipo, mensajes ni notificaciones.
       - **⚠️ No cubierto**: las hojas de donar, inscribirse y reseñas, y el compositor; publicaciones y Momentos
         con fotos (el seed no trae y no se sube nada); notificaciones de rechazo (los globitos `bg-ink-muted` de
         2b: por cuenta dan 2,96:1 en oscuro, **no se vieron**); validación y admin con un pedido cargado; el
         certificado; la navegación a 768 y 1024 px más allá del scroll; foco con teclado; texto al 200 %; lector
         de pantalla; un celular real.
   - **d. Resultado**: se anota como **sesión exploratoria nueva** en `docs/calidad/SESION_EXPLORATORIA.md` (charter,
     heurísticas, hallazgos, lo no cubierto) y cada hallazgo en `REGISTRO_DEFECTOS.md` con severidad: sirve para el
     informe del TP. Además una página (artifact) con la tabla y las capturas para que el usuario elija.
     - [x] **Hecho el 12/11** (§330): sesión exploratoria #2 en `SESION_EXPLORATORIA.md`; 8 defectos nuevos,
       **D33–D40** (3 de severidad media), abiertos en `REGISTRO_DEFECTOS.md` y **todavía sin Issue en GitHub** (falta
       que el usuario diga si se abren); el resto es deuda de diseño, no defecto.
       [Página para elegir las tandas](https://claude.ai/artifact/5FLvxTAFSd629UcB8X59x2), sin capturas (no se
       guardaron). Tandas propuestas, T1 a T13; sugeridas para empezar: **T1** (los tres defectos de severidad
       media), **T2** (contraste y el hueco de `paletteContrast.test.ts`) y **T4** (botones de ícono a 44 px).
       `METRICAS.md` y el informe del TP no se tocaron.
   - **e. Arreglos** por tandas que elige el usuario, un commit por tanda, con test rojo → verde cuando se puede
     (lo visual queda NO verificado en un celular real). Las pantallas nuevas se suman a `DESIGN.md` (estado actual).
     - [x] **T1 y T2** (§331, 12–13/11): D33–D36 y D39 corregidos y vistos en Chrome a 375 px, en claro y oscuro.
       El globito de no leídos pasó de `like` a `critical` (`DESIGN.md` actualizado).
     - [x] **T4** (§332, 13/11): los 33 botones de ícono de menos de 44 px pasaron a 44, todos los cuadrados
       llevan `shrink-0`, y "Rechazar" y "Entrevista" del Panel miden 44 en el celular. Medido en Chrome en 36
       pantallas.
     - [x] **D37, D38 y D40** (§333, 13/11): formato argentino en `NGOProjectDetail` y `ReviewsModal`, pie de
       `CreateVoluntariado` con las medidas de `AppShell`, voseo en la hoja de filtros.
     - **Los 8 defectos de la sesión #2 (D33–D40) están corregidos y en producción**, con sus Issues #34–#41
       cerrados (`f1ebd2e`, CI #91, Deploy #87, Sonar en OK). T3 quedó hecha con ellos, salvo unificar las
       cuatro funciones que escriben plata.
     - [x] **T6, primera parte** (§334, 13/11): iniciales del avatar a 12 px, el corazón solo para el "me gusta"
       (billetera en Mercado Pago, grupo de personas en el rol ONG), sin `uppercase`, sin emojis, y el aro del
       avatar de la cuenta con la forma del avatar.
     - [x] **T6, segunda parte** (§335, 13/11): el avatar de la cuenta de una ONG o una empresa muestra el logo
       (o las iniciales) de la organización, con `account` en `AuthContext`; y esqueletos en vez de spinner a
       pantalla completa en `CreateVoluntariado`, `CompanyOwnProfile`, `NGOProjectDetail`, `TeamPanel` y
       `RequireRole`. En producción (`263989e`, CI #93, Deploy #89, SonarCloud en OK con 0 issues).
     - **Lo próximo:** la tanda que elija el usuario (T5, T7–T13 de la
       [página de tandas](https://claude.ai/artifact/5FLvxTAFSd629UcB8X59x2)); es deuda de diseño, no defectos.
       Si no elige, el punto 3 (notificaciones instantáneas).
   - [x] De paso, la deuda chica del front de la Etapa 4: `es-AR` en `NGOProjectDetail` (§333).
   - Sumar al inventario lo nuevo de §329: los puntos en "Proponer" (`CompanyOwnProfile`, que sigue con el resto de
     la pantalla en los estilos viejos) y `SponsorshipPointForm`.
3. [x] **Notificaciones instantáneas** por el WebSocket (§336, 13/11): toda notificación avisa al instante a su
   destinatario, y la ONG tiene el contador de postulaciones sin responder en la barra lateral. En producción
   (`e5f65e1`, CI #94, Deploy #90, SonarCloud en OK con 0 issues); falta probarlo en la interfaz desplegada.
4. [x] **Sin `window.confirm` y una sola forma de escribir plata** (§337, 14/11; hallazgos B1 y B2, lo que quedaba
   de T3): retirar una propuesta pregunta con el diálogo propio, y `formatMoney` (`lib/format.ts`) reemplaza a
   `formatPesos`, a los dos `formatMoney` y al `money()` local. En producción (`c9813bd`, CI #95, Deploy #91,
   SonarCloud en OK con 0 issues). Quedó afuera: los mensajes de monto mínimo y máximo (`$100`, `$500.000`), que
   son textos del backend; y decidir si un monto con centavos va `$ 99,5` o `$ 99,50`.
5. [x] **T5: azul solo dinero, verde solo personas** (§338, 14/11; hallazgos B3 y B4): los botones verdes que no
   eran "Inscribirme" y el chip azul pasaron a `ink`; los 13 enlaces azules y los 2 verdes, a `ink` peso 600;
   spinners, iniciales, chips y el bloque de la reseña, a los grises. Regla nueva en `designRules.test.ts`.
   En producción (`832a90c`, CI #96, Deploy #92, SonarCloud en OK con 0 issues). **Nada se vio en el
   navegador.** Quedó para decidir: los globitos verdes de "acuerdo cerrado", "te sumaste al equipo" y "ONG
   validada" en Notificaciones, y el "Aceptado" verde de un patrocinio.
6. [x] **T7: gestión de la ONG** (§339, 14/11): `NGOPatrocinios`, `NGOKPIs` (ahora "Impacto") y
   `NGOProjectDetail` con la forma de los paneles y los componentes comunes (`Button`, `Avatar`, `DualGoal`,
   esqueletos). De paso salieron un `confirm()` y seis `alert()` sin `window.` que el barrido 2a no había visto
   (el hallazgo "`alert()`: 0" de B1 estaba mal), con regla nueva en `designRules.test.ts`. En producción
   (`dbd1e59`, CI #97, Deploy #93, SonarCloud en OK con 0 issues). **Nada se vio en el navegador.** No se hizo el
   gráfico por mes ni "Publicar como dato de impacto" de los KPIs.
7. [x] **T9: reseñas y filtros como hojas** (§340, 14/11): `ReviewsModal` y `FilterModal` usan `Sheet`. Reseñas
   con "Participó en … · mes y año" y "Reseñas de personas que participaron", sin el chip "Excelente / Muy
   bueno" ni colores fijos. Filtros con `aria-pressed`, sin colores en `style` y "Mostrar 1 voluntariado".
   En producción (`37f104f`, CI #98, Deploy #94, SonarCloud en OK con 0 issues). **Nada se vio en el
   navegador**: lo que más importa mirar es que la hoja de filtros quede por encima del mapa de Explorar.
8. [x] **Lo del 14/11, visto en Chrome** (§341, 14/11; en local, no en producción): a 375 y 1440 px, en claro y
   oscuro. Bien: la hoja de filtros queda por encima del mapa, la hoja de reseñas, "Impacto", las propuestas de
   patrocinio, el diálogo de retirar una propuesta y los botones que pasaron de verde a negro. **Un defecto,
   corregido:** en el detalle del voluntariado de la ONG a 375 px el título quedaba en una columna de 68 px y se
   partía a mitad de palabra (era de T7 y estuvo en producción); ahora los dos botones bajan de renglón.
   En producción (`3cdfeaa`, CI #99, Deploy #95, SonarCloud en OK con 0 issues). Vistos y sin tocar, para sumar
   a sus tandas:
   - T10 (mapa): a 375 px el botón flotante "Lista" tapa la tarjeta del voluntariado elegido; el mapa dice
     "10 proyectos" y los filtros "12 voluntariados". **Corregido en §343.**
   - T8 (crear): "Continuar" sigue con la paleta vieja y en oscuro queda gris, distinto de "Publicar".
   - T11 (sueltas): en el perfil de la empresa a 375 px el título de cada proyecto patrocinado se corta mucho y el
     tacho de "retirar" no tiene `aria-label`; en el inicio, la etiqueta del puntaje dice "1 reseñas". **Corregido en §344.**
9. **Decisiones del 14/11:**
   - [x] "Indicador", no "KPI", en los controles de "Impacto" (§342).
   - [x] Un monto con centavos va con dos decimales: `$ 99,50` (§342).
   - [x] Los globitos verdes de "acuerdo cerrado", "te sumaste al equipo" y "ONG validada" en Notificaciones
     pasaron al neutro `ink` (§345, 15/11).
   - [x] Los mensajes del monto mínimo y máximo dicen "$ 100" y "$ 500.000", en los dos lados (§345, 15/11).
10. [x] **T10: el mapa** (§343, 14/11; elegido por el usuario): `ProjectMap` (chico y ampliado) con los tokens y los
    componentes comunes, sin la paleta vieja ni colores por categoría; "voluntariados" en vez de "proyectos";
    botones de ícono con nombre accesible; un solo "Cerrar"; filtros con `aria-pressed`; los pines tienen nombre.
    Lo visto en §341, corregido: en la vista de mapa la pantalla mide lo que se ve y el mapa llena lo que deja la
    cabecera, así "Lista" no tapa la tarjeta del elegido; y el mapa dice "10 en el mapa · 2 remotos". Visto en
    Chrome local a 375 y 1440 px, claro y oscuro. Subido el 14/11 (`6831532`, con §342). No se hizo: marcadores con la foto (lo pide el
    diseño) ni unificar las categorías de los filtros con las del alta.
11. [x] **T11: pantallas sueltas** (§344, 14/11; elegido por el usuario): las vueltas de la donación y de Mercado Pago, la
    sección de Mercado Pago del perfil, borrar cuenta, privacidad, la lista de seguidos (ahora una hoja), Momentos, el
    selector de lugar y las dos pantallas de la empresa, con los tokens, `ui/Button` y esqueletos. Lo visto en §341,
    corregido: el título del proyecto patrocinado usa dos renglones y el estado va debajo, el tacho tiene nombre, y el
    puntaje dice "1 reseña". De paso, el título del panel de la empresa también usa dos renglones. Visto en Chrome
    local a 375 y 1440 px, claro y oscuro. En producción (`c65c1e3`, CI #101, Deploy #97 con smoke y E2E,
    SonarCloud en OK con 0 issues).
12. [x] **T8: crear un voluntariado en 5 pasos** (§346, 15/11; elegido por el usuario): Lo básico, Cuándo y dónde,
    Personas, Dinero y Revisar con la tarjeta real del feed; borrador en el navegador; al editar, "Guardar cambios"
    en todos los pasos. Visto en Chrome local a 390 px (claro y oscuro) y 1366 px. **Commit local, sin push** (junto
    con §345 y `b3460fb`): cada push necesita el OK del usuario. Falta (necesita backend): cupos por rol y "a qué se
    destina" el dinero. Para que el usuario decida: "Guardar cambios" en todos los pasos y sacar los "*".
13. [x] **T12: la insignia de ONG validada donde faltaba** (§347, 15/11; hallazgo I3, cierra B11). Backend: `verified`
    en `GET /ngos`, `/follows/ngo` y la contraparte de los mensajes; `ngo_verified` en `/follows/project`,
    `/follows/feed`, `/enrollments/my` y las notificaciones (con `ngo_name`). Frontend: barra lateral y feed vacío,
    ONG seguidas del perfil, bandeja y chat, notificaciones (pegada al nombre dentro del texto), postulaciones,
    vínculo de `PostCard` y mosaico (solo cuando nombra a la ONG). Visto en Chrome local a 390 px (claro y oscuro) y
    1340 px. Lo que faltaba (el autor ONG de una publicación, las participaciones del perfil público y
    `/projects/recommended`) se hizo en §354 (26/11). Sin revisar: empresa, patrocinio, equipo, mapa y certificado.
14. [x] **T13: las pantallas nuevas en `DESIGN.md`** (§348, 26/11). Solo documentación, sacada del código; nada visto
    en el navegador. Con esto, las tandas T1–T13 están hechas.
15. [x] **26/11, hecho sin decisiones del usuario:** deuda chica de la Etapa 4 (§349–§353), la insignia que faltaba
    (§354) y empleados de la empresa, paso 3 (§355). En producción hasta `e303a11` (§353). **5 commits locales SIN push**
    (`d0f8c77`, `556bec2`, `0f35292` de docs; `9cf7867` §354; `08b5983` §355): pedir OK, después mirar CI, Deploy y
    SonarCloud. Nada de §354 y §355 visto en el navegador.
16. **Al retomar.** Decisiones que el usuario tiene que tomar con su compañero (las tres traban algo):
    - **Nombre** (existe voluntari.ar): opciones buscadas en "Te toca a vos"; recomendadas Arrimá y Copate.
    - **Reputación:** qué se mide (propuesta en la Etapa 3, punto 4).
    - **Mercado Pago, suscripciones:** consultar a soporte (Etapa 1; la documentación oficial no lo confirma).
    Lo que se puede hacer sin decisiones: el paso 4 de empleados (reservas de cupos desde el patrocinio: toca la regla
    de cupos y hace falta una cantidad en el punto "Voluntarios de la empresa", conviene mostrárselo antes), cupos por
    rol y "a qué se destina el dinero" en Crear, y mirar en Chrome §354 y §355. Datos del IPI: los pasa el usuario
    cuando hable con su compañero; los antecedentes ya están en `docs/ANTECEDENTES.md`.
17. [x] **01/12, cerrado.** En producción en `a759b84` (CI con SonarCloud y Deploy con smoke y E2E en verde):
    §356–§358 (admin con Google, react-router, cuenta compartida), §359 a qué se destina el dinero, §360 cupos por rol
    (con la migración que empareja los roles de antes), §361 Empleados a 375 px, §362 el autor de una publicación de ONG
    es la ONG, §363 `ws` 8.23.1 por `npm audit` y §364 la hoja para inscribirse en el celular. Cupos por rol y §364
    vistos en Chrome a 375 px, en claro y en oscuro. **Al retomar:** sigue lo del punto 16 (nombre, reputación,
    suscripciones de Mercado Pago: decisiones del usuario) y el paso 4 de empleados (reservas de cupos; ahora tiene que
    convivir con los cupos por rol). Sin ver en el navegador: §359, §361 después del arreglo y §362. Falta probar la
    hoja de inscripción con el teclado de un celular real.

## Devolución de los directores (5/11)

- Decir siempre cuántos encuestados hubo y la calidad de la muestra: 106 respuestas, del 20/03 al 07/04/2026, con sesgo (el 80,2 % ya había hecho voluntariado).
- Investigar a fondo donaciones, manejo de dinero y opciones de Mercado Pago (primer informe hecho).
- Repasar contenedores: SQLite y Postgres no tienen nada que ver con Docker.
- Practicar oratoria: grabarse y verse, velocidad y dicción.
- Iniciar sesión con Google u otro proveedor.
- Conectarse con Judith Analia Disderi por el trabajo de Bobadilla.

## Etapa 0. Antes del 14/11 (tiene fecha)

- [x] Base de Render (vencía el 14/11): copiada a Neon con `pg_dump`/`pg_restore`, mismos conteos en las 38 tablas (§310).
- [x] Pushear los commits locales y verificar CI y Deploy (2dd1de2, 8/11).

## Etapa 1. Mercado Pago

- [ ] **Prueba corta:** crear una suscripción con el token de un vendedor de prueba y confirmar a qué cuenta llega la plata. Decide el diseño de las donaciones mensuales. Pospuesta el 9/11: el script de prueba se arma de nuevo, quedó fuera del repo.
- [ ] Si funciona, plan y desarrollo de la donación mensual: alta, baja por el donante y aviso a la ONG.
- **Documentación oficial revisada el 26/11 (Suscripciones):** [POST /preapproval](https://www.mercadopago.com.ar/developers/es/reference/online-payments/subscriptions/create-preapproval/post) pide un access token, sin nombrar OAuth ni marketplace, y no tiene `marketplace_fee` ni `application_fee` (tampoco el [SDK de Node](https://github.com/mercadopago/sdk-nodejs/blob/master/src/clients/preApproval/commonTypes.ts)); la [guía de marketplace](https://www.mercadopago.com.ar/developers/es/docs/checkout-pro-preferences/how-tos/integrate-marketplace) es solo de Checkout Pro. Quién cobra: no está escrito (la respuesta trae `collector_id`, el vendedor del token: se deduce que la ONG). [Webhooks](https://www.mercadopago.com.ar/developers/es/docs/your-integrations/notifications/webhooks): `subscription_preapproval`, `subscription_preapproval_plan` y `subscription_authorized_payment`; para Suscripciones no se configuran desde el panel. Qué pasa con las activas si se revoca el token: no está. El token OAuth renovado dura 180 días. [Tarifas comerciales](https://www.mercadopago.com.ar/herramientas-para-vender/suscripciones): 6,99 % + IVA al instante, 4,49 % a 10 días, 3,39 % a 18, 1,49 % a 35 (sin contrastar con la ayuda, que dio 403). **Conclusión:** nada oficial confirma Suscripciones con OAuth ni con comisión de la plataforma: preguntarle a soporte de MP antes de diseñar, o hacer la prueba corta.
- [ ] Mostrarle a la ONG cuánto recibe según el plazo, aclarando que depende de su provincia.
- [ ] Decidir si el patrocinio se paga por la pasarela (6,60 % al instante en Córdoba) o por transferencia.
- [x] Contracargos y devoluciones (§311): la donación pasa a `reembolsada` y deja de sumar. Falta activar el evento **Contracargos** en el panel de Webhooks.
- [x] Desvinculación (§313): el aviso `mp-connect` hace probar el token de la ONG; si Mercado Pago lo rechaza, se oculta el botón y se le avisa. Falta activar el evento **Vinculación de aplicaciones** en el panel de Webhooks.
- [ ] Si hay suscripciones, probar qué pasa con las activas al vencer o revocar el token.
- [ ] Confirmar en la documentación oficial lo que dijo el asistente de Mercado Pago antes de citarlo.

## Etapa 2. Patrocinio

Sin Figma: diseño propio del 11/11 ([lienzo](https://claude.ai/artifact/EvgwaAnYzYoiTzpAPSX6BZ)). Decidido: versión nueva **al guardar** (no por punto), la empresa **propone con puntos** y se avanza **paso a paso**.

1. [x] Backend: quién cambió qué, aceptaciones con fecha e historial (§324).
2. [x] Frontend: lista única con filtros, "agregado/editado por" y "cambió desde que aceptaste" (§325).
3. [x] Frontend: pantalla del historial de versiones (§326).
4. [x] Una versión por guardado: borrador en pantalla y "Guardar cambios" en una transacción (§327).
5. [x] Proponer con puntos, en la versión de la propuesta (§329).

Lo que pedía la etapa:

- [x] Una sola lista de puntos, marcando la parte de cada uno, en vez de las dos columnas (§325).
- [x] Mostrar quién editó y cuándo (§324, §325).
- [x] Historial de cambios por versión (§324, §326).

## Etapa 3. Lo que quedó sin cumplir

En este orden, salvo que el usuario diga otra cosa (orden propuesto, sin confirmar):

1. [x] **Validación de ONG con panel de administración** (§317 backend, §318 frontend): pantalla "Validar la ONG", panel de admin e insignia azul. Falta que el usuario cargue `ADMIN_EMAILS` en Render (con un mail que ya tenga cuenta) y la pruebe en la interfaz.
   - [x] Hecho el 01/12 (§356): exigirle al admin haber entrado con Google (mail verificado). El registro con contraseña no verifica el mail: antes, un mail de `ADMIN_EMAILS` sin cuenta lo podía registrar cualquiera y quedaba como admin.
   - [x] Hecho el 01/12 (§358): para cualquier cuenta, vincular Google por mail anula la contraseña anterior y cierra las sesiones abiertas (también al cambiar o recuperar la contraseña).
   - [x] **Pantalla de postulaciones** (§319; pedido del 11/11, fuera del orden): todas las de la ONG juntas, filtros, de a 50 y decisión en lote con tope de cupos, también para la coordinación. Falta la prueba del usuario en la interfaz.
2. [x] **Iniciar sesión con Google** (§314): pantalla de rol la primera vez; un mail con cuenta se vincula solo si Google lo da por verificado. Con el Client ID cargado y probado por el usuario en producción el 10/11.
   - [x] **Fechas de los voluntariados y Calendar** (§315): inicio y fin opcionales, con hora opcional; Google Calendar y .ics en el detalle y en "Próximos". Las entrevistas ya lo tenían (§268).
3. [x] **Notificaciones instantáneas**, por el WebSocket que ya existía (§336), con el contador de postulaciones pendientes en la barra lateral de la ONG.
4. [ ] **Reputación de ONG y usuarios.** Antes, que el usuario defina qué se mide (reseñas, horas, postulaciones respondidas…).
   - **Propuesta para decidir (26/11), con los datos que ya hay.** Investigación corta: no encontré plataformas de
     voluntariado que publiquen cómo arman su reputación; lo que sigue sale de los mercados de dos lados (Airbnb,
     freelancers) y de lo que ya guarda la base. Para elegir:
     - **ONG, del lado del voluntario:** (a) puntaje de las reseñas (`ratings` 1–5) con la cantidad al lado y sin
       promedio hasta tener un mínimo (p. ej. 3 reseñas); el promedio crudo con pocas reseñas lo domina un caso
       suelto, y se puede suavizar hacia el promedio de la plataforma (promedio bayesiano). (b) **Postulaciones
       respondidas**: % de postulaciones que la ONG aprobó o rechazó, y en cuántos días (hoy no hay fecha de decisión:
       `enrollments.updated_at` también cambia con las horas; haría falta una columna `decidido_at`). Es la señal
       más útil para el voluntario: la primera respuesta marca la experiencia. (c) Horas verificadas y voluntarios
       que participaron (ya están). (d) La insignia de validada (ya está).
     - **Voluntario, del lado de la ONG:** horas verificadas y voluntariados completados (ya están); cancelaciones
       después de aprobado (`enrollments.status = cancelled`, hoy sin distinguir si fue antes o después de aprobar);
       entrevistas a las que no fue (hoy `reuniones` no guarda "no se presentó"). Reseñas de la ONG al voluntario: no
       existen; dos lados traen sesgo de represalia (la literatura recomienda mostrar las dos reseñas a la vez).
     - **Decisiones del usuario:** qué se muestra en público y qué solo ve la otra parte; si hay un número único
       o varios datos sueltos (recomiendo datos sueltos con su cantidad: "4,6 · 12 reseñas", "Responde el 90 % en
       3 días"); el mínimo para mostrar un promedio; si se cuentan las cancelaciones del voluntario.
     - Fuentes: [Reseñas y promedio bayesiano en mercados](https://resources.rework.com/libraries/marketplace-growth/marketplace-reviews-ratings),
       [Prior-weighted rating systems (arXiv 2207.04369)](https://ar5iv.labs.arxiv.org/html/2207.04369),
       [Primera respuesta al voluntario](https://volunteerhub.com/blog/fixing-where-volunteer-recruits-drop-off?hsLang=en).
5. [ ] **Empleados de empresa con cupos reservados** (`PLAN_EQUIPOS.md`, pasos 3 y 4). Toca la invariante de cupos: con cuidado.
   - [x] Paso 3 (§355, 26/11): `empresa_voluntarios`, "Empleados" de la empresa y "Empresas" del voluntario. Sin ver en el navegador.
   - [ ] Paso 4: reservas de cupos desde el acuerdo de patrocinio.

6. [x] **Front de la ONG en escritorio** (pedido del 11/11): barra lateral por grupos y nombres desde 1024 px (§320), Panel en dos columnas desde 1280 px (§321), pestañas de Postulaciones (§322). Falta la prueba del usuario en su compu.

7. [ ] **PWA** (§365, 15/12): instalable, abre sin conexión y notificaciones push. Falta: cargar `VAPID_PUBLIC_KEY` y `VAPID_PRIVATE_KEY` en Render, y probar en celulares reales (instalar, push, Google y Mercado Pago desde la app instalada).

**Si sobra tiempo:** paginación de los listados. **No hacer:** escalar a varias instancias.

## Etapa 4. Orden y deuda chica

- [x] Sacar `NGOEmpleados` (§349, 26/11): pantalla, ruta, `api.ngos.empleados` y los dos endpoints. Decidido por el usuario: la tabla `empleados` queda en la base sin uso.
- [x] Cloudinary por carpetas (§351, 26/11): `<base>/perfiles`, `/momentos`, `/voluntariados`, `/cv` y `/validaciones`. Probado solo con dobles: **falta** que el usuario revise `CLOUDINARY_FOLDER` en Render y haga una subida real de cada tipo.
- [ ] `NGOProjectDetail.tsx`: `toLocaleString()` sin idioma; usar `es-AR`.
- [x] `node --watch` se reiniciaba solo en Windows (§308): vigila cada archivo de `node_modules` que la API carga. `npm run dev` pasó a `--watch-path=./src` (§352, 26/11).
- [ ] Reescribir `GUION_DEFENSA.md` para la presentación final y sumar la línea de la muestra.
- [x] Patrocinio: los endpoints de a un punto (`POST/PATCH/DELETE …/puntos`) sacados (§350, 26/11, decidido por el usuario); queda solo `POST …/cambios`.
- [x] Patrocinio: `POINT_TYPE_LABEL` pasó a `lib/sponsorship.ts` (§329; lo necesitaba el formulario compartido). No miré si el refresco en caliente de Vite volvió a andar en esa pantalla.
- [x] Los dos tests con finales de línea mezclados: ya no lo están (26/11, `git ls-files --eol` da `i/lf` en los dos); no hubo que tocarlos.

## Te toca a vos

- [x] **Nombre: Sumate** (15/12, decidido con el compañero; §366). Falta: INPI y nic.ar, y preguntar si el título del trabajo puede cambiar. Lo que se había visto el 26/11: existe [voluntari.ar](https://voluntari.ar/), "VoluntariAR" con el AR en negrita, voluntariado en Argentina orientado a viajes. Recomendado: cambiar solo la marca visible (frontend, mails, docs, IPI), no el repo, la base ni Render. Búsqueda del 26/11: "Aportá" sin coincidencias (el más limpio); "Vínculo" se parece a Vinculate (proyecto final UTN Córdoba 2023); "Sumá", "Puente" y "Manos" muy usados por ONGs. Elegir y chequear INPI y nic.ar. Segunda búsqueda (10 nombres): sin uso encontrado **Arrimá** ("arrimá el hombro"), **Copate**, Brote y Juntá; Gauchada libre pero con uso político; "Aportá" pasa a riesgo medio: existe Aporta (aporta.org.mx), donaciones y voluntariado en México desde 2015.
- [ ] **IPI, antecedentes** (tabla en `docs/ANTECEDENTES.md`): sumar proyectos parecidos que aparecieron el 26/11: Helpo (UTN Córdoba: ONGs, voluntarios y empresas, web y móvil), Vinculate (UTN Córdoba 2023: voluntarios, ONGs y donantes, Mercado Pago y mapa), SirveAhora (app de voluntariado activa en Argentina), la app HTN y voluntari.ar; y decir en qué se diferencia el nuestro (vínculo publicación–voluntariado, patrocinio negociado, validación de ONG).
- [ ] Cloudinary por carpetas (§351, cuando se despliegue): mirar en Render si `CLOUDINARY_FOLDER` tiene valor; después subir en prod una foto de perfil, un Momento, la foto de un voluntariado, un CV y la validación de una ONG, y confirmar en Cloudinary que cada uno quedó en su subcarpeta y que se ve o se descarga.
- [ ] Cargar `ADMIN_EMAILS` en el panel de Render (servicio del backend; varios, separados por coma) con el mail de una cuenta tuya que ya exista en prod.
- [ ] Probar en la interfaz la validación de ONG (pedirla con una ONG, aprobar o rechazar como admin) y la pantalla de postulaciones (filtros, lote, cupos).

- [ ] Probar en producción (§329, ya desplegado): proponer un patrocinio con puntos desde el perfil de la empresa y volver a proponer después de un rechazo.
- [ ] Probar en producción el acuerdo de patrocinio, como empresa y como ONG: varios cambios y "Guardar cambios" (una versión), "Descartar", el aviso "cambió desde que aceptaste" desde la otra cuenta y "Historial de versiones". Los acuerdos de antes no tienen historial previo (el aviso dice "al menos").
- [ ] Probar en tu compu la barra lateral nueva de la ONG (grupos Panel, Comunidad y Mi ONG) y el Panel en dos columnas; en una notebook, la barra con nombres desde 1024 px.
- [ ] Activar en el panel de Webhooks de Mercado Pago los eventos **Contracargos** y **Vinculación de aplicaciones** (§311, §313).
- [ ] Decidir si el admin tiene que entrar con Google (mail verificado) para validar ONG.
- [ ] Cerrar Docker Desktop si no lo usás (lo abrí para los tests de Postgres).
- [ ] Consultar a un contador si la donación por Mercado Pago es deducible de Ganancias.
- [ ] Preguntar a Mercado Libre Solidario por los requisitos y si hay tarifa para ONG. Lo hace la ONG, no la plataforma.
- [ ] Contactar a Judith Analia Disderi y contarme de qué trata el trabajo de Bobadilla.
- [ ] Practicar oratoria y repasar contenedores.
- [ ] IPI: pendientes de `PLAN_CIERRE.md` §1. Además, cambiar la comisión de referencia de 6,29 % (CABA) por 6,60 % (Córdoba), y decidir si sigue la prueba piloto como trabajo futuro.
- [ ] Fecha exacta de la presentación final.
