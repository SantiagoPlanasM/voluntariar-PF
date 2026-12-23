# PLAN_FEBRERO.md — Lo que falta hasta la presentación final

> Solo el estado de producción y lo pendiente, al 22/12/2026. **Cuando algo se termina, se borra de acá:** lo hecho está
> en git y en la bitácora (`PROJECT_ANALYSIS.md`). El plan anterior, con los hallazgos de la revisión del diseño (B1–B11,
> I1–I3, C1–C11), quedó en [`archivo/PLAN_FEBRERO_hasta_2026-12-15.md`](archivo/PLAN_FEBRERO_hasta_2026-12-15.md).
>
> La presentación final es **después de febrero de 2027** (falta la fecha). El proyecto es académico: no se lanza al
> mercado. Nada de esta lista se "arregla" sin preguntar antes (regla 16).

## Estado de producción

- **Versión:** el campo `commit` de <https://voluntariar-api-lxq7.onrender.com/health>.
- **Deploy:** el automático de Render está apagado. A `main` se entra con un pull request; al mergear, si el CI da
  verde, `deploy.yml` despliega y corre el smoke y el E2E, **aunque el cambio sea solo de documentación**.
- **Base:** Neon, Postgres 18, plan gratis sin vencimiento. `DATABASE_URL` es la cadena directa, sin pooling.
- **Variables que se cargan a mano en el panel de Render:** `DATABASE_URL`, `RESEND_API_KEY`, `CLOUDINARY_*`, `MP_*`,
  `ADMIN_EMAILS`, `EMAIL_REDIRECT_TO`, `VAPID_PUBLIC_KEY` y `VAPID_PRIVATE_KEY`. Render guarda las comillas como parte del valor.
- **`JWT_SECRET`:** obligatorio en producción, en un solo lugar (`src/lib/jwtSecret.js`). Un `.env` local con
  `NODE_ENV=production` también lo necesita.
- **Cloudinary:** borrar un voluntariado borra su foto y las de sus Momentos. Borrar la cuenta borra el CV, los PDF de la
  validación, la foto de perfil, las de Momentos y, si es ONG, las de sus voluntariados. Las fotos de perfil subidas antes de
  §374 no se borran (no tienen guardado su id). El límite de 10 publicaciones por hora no es estricto.
- **Mercado Pago (modo prueba):** credenciales `APP_USR-`; hay que pagar logueado con el comprador de prueba. Los avisos
  reales no validan la firma: las donaciones se acreditan por la vuelta.
  - Cada ONG cobra en su cuenta; sin cuenta vinculada no recibe donaciones (409 y botón oculto). Los tokens se cifran con
    `MP_TOKEN_KEY`, que tiene que ser igual en Render y en el `.env` local.
  - La ONG SANTI está vinculada a mano con el vendedor de prueba 3772556008 (`scripts/vincular-mp-manual.js`; `--solo-ver`
    muestra de quién es un token). El E2E dona al proyecto "Test" (`E2E_PROJECT_ID`, variable o secret).
  - El botón OAuth está hecho y **no se probó en vivo**: necesita el `client_secret` de las credenciales productivas, que
    el usuario decidió no activar.
- **Push:** sin las dos claves VAPID la opción no aparece. Cambiarlas obliga a cada persona a activar de nuevo.
- **Datos:** son todos de prueba.

## Para decidir (con tu compañero)

1. **Reputación de ONG y voluntarios.** Propuesta: datos sueltos con su cantidad ("4,6 · 12 reseñas", "Responde el 90 % en
   3 días"), sin un número único, y sin promedio hasta tener un mínimo (por ejemplo, 3 reseñas).
   - De la ONG: puntaje de las reseñas, postulaciones respondidas y en cuántos días (falta una columna con la fecha de la
     decisión: `enrollments.updated_at` cambia también con las horas), horas verificadas y la insignia.
   - Del voluntario: horas y voluntariados completados (ya están), cancelaciones después de aprobado (hoy no se distinguen)
     y entrevistas a las que no fue (hoy no se guarda). No hay reseñas de la ONG al voluntario; si se suman, conviene
     mostrar las dos a la vez, para que nadie conteste con una represalia.
   - A decidir: qué es público y qué ve solo la otra parte, el mínimo para mostrar un promedio y si cuentan las cancelaciones.
   - Fuentes: [reseñas en mercados](https://resources.rework.com/libraries/marketplace-growth/marketplace-reviews-ratings),
     [promedio bayesiano (arXiv 2207.04369)](https://ar5iv.labs.arxiv.org/html/2207.04369),
     [primera respuesta al voluntario](https://volunteerhub.com/blog/fixing-where-volunteer-recruits-drop-off?hsLang=en).
2. **Donaciones mensuales (Suscripciones de Mercado Pago).** Nada oficial confirma que anden con el token de cada ONG ni con
   comisión de la plataforma. Antes de diseñar: preguntarle a soporte, o crear una suscripción con el token de un vendedor
   de prueba y ver a qué cuenta llega la plata. Si anda: alta, baja por el donante, aviso a la ONG y qué pasa con las
   activas cuando el token vence (180 días) o se revoca.
   - Documentación (26/11): [`/preapproval`](https://www.mercadopago.com.ar/developers/es/reference/online-payments/subscriptions/create-preapproval/post),
     [marketplace](https://www.mercadopago.com.ar/developers/es/docs/checkout-pro-preferences/how-tos/integrate-marketplace) (solo Checkout Pro),
     [avisos](https://www.mercadopago.com.ar/developers/es/docs/your-integrations/notifications/webhooks) y
     [tarifas](https://www.mercadopago.com.ar/herramientas-para-vender/suscripciones): 6,99 % + IVA al instante, 4,49 % a 10 días,
     3,39 % a 18 y 1,49 % a 35 (sin contrastar). Informe propio: [opciones de Mercado Pago](https://claude.ai/artifact/WF4evt666tG7cXNkGWJGc2).
3. **Pago del patrocinio:** por la pasarela (6,60 % al instante en Córdoba) o por transferencia.
4. **Una ONG que vincula otra cuenta de Mercado Pago.** Hoy la nueva pisa a la anterior: la plata de lo pagado con la vieja le
   llega igual, pero esas donaciones quedan "pendientes" en la app, y si se devuelve una ya acreditada, sigue sumando.
   - Barato: avisarle, antes de cambiarla, cuántas donaciones tiene sin acreditar.
   - Completo: guardar la cuenta vieja aparte, solo para consultar pagos. Se guardan más tiempo sus tokens (cifrados).
5. **Dónde va el sitio de prueba (pipeline).** Recomendado: seguir en Render y Neon, gratis. La alternativa es pasar todo a
   Railway, con el plan Hobby (USD 5 por mes, con USD 5 de consumo incluido):
   - A favor: la API no se duerme, y QA y producción son dos entornos del mismo proyecto. La memoria alcanza: los tres
     contenedores usan unos 70 a 120 MB en reposo (22/12), cerca de USD 1 por mes por entorno.
   - En contra: el sitio queda en la cuenta de uno solo (sumar miembros es de los planes Pro y Enterprise), cambian las
     direcciones cargadas en Google y Mercado Pago, y hay que rehacer los costos del IPI.
   - Si lo que molesta es la espera el día de la defensa: en Render, una API que no se duerme cuesta USD 7 por mes.
6. **Chicas:** el "Aceptado" de un patrocinio sigue en verde (el verde es para personas); al editar un voluntariado, "Guardar
   cambios" está en todos los pasos y los campos obligatorios no llevan "*"; las categorías de los filtros (7, con
   "Construcción") no son las del alta (8, con "Arte y Cultura" y "Deportes").

## Para hacer (con tu OK)

1. **Pipeline** (decidido con tu compañero el 22/12; ya están las etapas con pull requests, §368, Docker, §369, una sola base,
   Postgres, §370, y end to end, §371):
   - **Sitio de prueba (QA)** y aprobar a mano el paso a producción, con la misma imagen de Docker, tomada por su digest.
     Ahí corren end to end, smoke y el E2E de Mercado Pago; en producción, un smoke. Antes, decidir dónde: Render y Neon, como
     hoy, o Railway (ver "Para decidir").
2. **Revisión del 22/12.** Confirmado en el código y sin tocar:
   - Nadie se entera cuando alguien aceptado borra su cuenta, ni las personas aceptadas si la que la borra es la ONG.
   - Chicas: algunos parámetros con un tipo raro dan 500 en vez de 400; el JavaScript va en un solo archivo de 876 kB.
3. **Empleados de empresa, paso 4:** reservar cupos desde el acuerdo de patrocinio (`PLAN_EQUIPOS.md` §2). Toca la regla de
   cupos y tiene que convivir con los cupos por rol (§360): mostrar el diseño antes de programar.
4. **`GUION_DEFENSA.md`:** reescribirlo para la presentación final. Siempre que se cite la encuesta, decir el tamaño y la
   calidad de la muestra: 106 respuestas, del 20/03 al 07/04/2026, con sesgo (el 80,2 % ya había hecho voluntariado).
5. **Del diseño (`DESIGN.md`):** en "Impacto", el gráfico por mes y "Publicar como dato de impacto"; en el mapa, marcadores
   con la foto; mirar si falta la insignia de ONG validada en empresa, patrocinio, equipo, mapa y certificado.
6. **Mostrarle a la ONG cuánto recibe** de una donación según el plazo de acreditación. Depende de su provincia: cada una ve sus
   tasas en "Costos y cuotas" de Mercado Pago.
7. **Si sobra tiempo:** paginar los listados. **No hacer:** escalar a varias instancias.

## Te toca a vos

**En los paneles**
- [ ] Render: `ADMIN_EMAILS` con un mail con el que entres con Google, `EMAIL_FROM` con el nombre Sumate, y
  `CLOUDINARY_FOLDER` (si dice `voluntariar/posts`, cambiarlo a `voluntariar`).
- [ ] Render, cabeceras de seguridad del sitio (§374): `curl -sI https://voluntariar-g0u6.onrender.com/explore` tiene que mostrar
  las seis de `render.yaml`. Si faltan: Blueprints → *Manual sync* o, si el sitio no sale de un Blueprint, cargarlas en *Headers*.
- [ ] Después, entrar con Google, abrir el mapa, buscar una dirección y abrir un chat con la consola del navegador a la vista. Si
  no aparece ningún aviso "[Report Only]", se puede activar la política: sacarle `-Report-Only` al nombre en `render.yaml` y
  borrar la regla vieja en el panel.
- [ ] Mercado Pago, Webhooks: activar los eventos **Contracargos** y **Vinculación de aplicaciones**.

**Probar en producción**
- [ ] En un celular real, Android y iPhone: instalar la app, notificaciones push, entrar con Google, volver de Mercado Pago,
  inscribirse con el teclado abierto y, con un chat abierto, quedarse sin internet y volver.
- [ ] Validación de ONG: pedirla, y aprobarla o rechazarla como admin. Ya validada, cambiarle el nombre: avisa, la pierde y se puede volver a mandar.
- [ ] Postulaciones: filtros, decisión en lote y cupos por rol.
- [ ] Patrocinio, como empresa y como ONG: proponer con puntos, volver a proponer después de un rechazo, guardar varios
  cambios como una versión, el aviso "cambió desde que aceptaste" y el historial.
- [ ] Cloudinary: subir una foto de perfil, un Momento, la foto de un voluntariado, un CV y los PDF de una validación, y
  mirar que cada uno quede en su subcarpeta.
- [ ] La barra lateral y el Panel de la ONG, en tu compu.
- [ ] Que los topes por dirección cuenten a cada persona por separado (§374): desde la compu, 21 veces `POST /api/auth/register` con
  `{}` (no crea nada: veinte 400 y un 429). Después, una vez con los datos del celular: 400 está bien; 429 quiere decir que se juntan.

**Trámites y consultas**
- [ ] Nombre Sumate: INPI y nic.ar, y preguntar si el título del trabajo puede cambiar (el IPI sigue con VoluntariAR).
- [ ] Contador: si la donación por Mercado Pago es deducible de Ganancias.
- [ ] Mercado Libre Solidario: requisitos y si hay tarifa para ONG. Lo tramita la ONG, no la plataforma; mientras no lo
  confirmen, contar con que no hay.
- [ ] El contacto que sugirieron los directores por el trabajo de Bobadilla.
- [ ] Fecha exacta de la presentación final.

**IPI y defensa**
- [ ] IPI (`docs/IPI`, fuera de git): lo de `PLAN_CIERRE.md` §1, los autores de los antecedentes (`ANTECEDENTES.md`), la
  comisión de referencia (6,60 % en Córdoba, no 6,29 % de CABA) con su fuente, contar el pipeline nuevo cuando esté
  completo (§368 a §371) y si la prueba piloto queda como trabajo futuro.
- [ ] Practicar oratoria (grabarse, velocidad y dicción) y repasar contenedores: Postgres es la base de datos; Docker, la
  forma de levantarla (imagen, contenedor y volumen).

## Sin verificar

- **En el navegador** (se puede mirar en Chrome local): a qué se destina el dinero (§359: el paso 4, la página del
  voluntariado y la hoja de donar), Empleados después del arreglo (§361), el autor de una publicación de ONG (§362), los
  mails con el nombre nuevo, texto al 200 % y un lector de pantalla de verdad (axe no encuentra fallas, pero no lo reemplaza).
- **Contra Mercado Pago real:** el formato de los avisos de contracargo y de `mp-connect`, que una devolución avise, y si deja
  pagar dos veces la misma donación (§375). La devolución parcial no se trata. Lo que dijo su asistente (5/11) no es documentación: confirmarlo antes de citarlo.
- **A escala:** el tope de Resend con muchos mails seguidos (decisión en lote). Las listas ya se midieron en local (§377).
