// e2e/capturas.js — las pantallas principales, en el celular y en la compu, en claro y en oscuro, en un solo archivo que se
// abre en el navegador (capturas.html). En el CI, cada pull request deja el link: sirve para ver qué cambió sin levantar
// la app. Acá no se comprueba nada: de eso se encargan las pruebas.
//   node capturas.js      con la app levantada
const fs = require('node:fs');
const path = require('node:path');
const { chromium, request } = require('@playwright/test');
const { WEB, pedir, ingresar, sesion } = require('./app');

const PANTALLAS = [
  ['Sin cuenta', null, [['Inicio', '/'], ['Explorar', '/explore'], ['Un voluntariado', '/project/proj-1']]],
  ['Voluntaria', 'maria', [['Inicio', '/feed'], ['Un voluntariado', '/project/proj-2'], ['Mis voluntariados', '/participation'],
    ['Chat', '/messages/user-ngo-1'], ['Perfil', '/profile'], ['Configuración', '/settings']]],
  ['ONG', 'ong', [['Panel', '/ngo/dashboard'], ['Postulaciones', '/ngo/postulaciones'], ['Un voluntariado', '/ngo/dashboard/project/proj-1'],
    ['Crear', '/ngo/create'], ['Patrocinios', '/ngo/patrocinios'], ['Equipo', '/ngo/equipo'], ['Notificaciones', '/ngo/notifications'], ['Perfil', '/ngo/profile']]],
  ['Empresa', 'empresa', [['Panel', '/company/dashboard'], ['Perfil', '/company/profile']]],
];
const APARATOS = {
  celular: { viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true },
  compu: { viewport: { width: 1280, height: 800 } },
};
const TEMAS = { claro: 'light', oscuro: 'dark' };
const ALTO_MAXIMO = 1800;   // lo que sigue en las pantallas largas es más de lo mismo

/** Con los datos de prueba solos, el chat, los patrocinios y las notificaciones se verían vacíos. */
async function cargarDatos(api) {
  const hacer = async (quien, ruta, data) => pedir(api, ruta, data, (await ingresar(api, quien)).token);
  await hacer('juan', '/enrollments', { project_id: 'proj-7', message: 'Tengo experiencia con huertas.' });   // primero: si ya está, corta acá
  await hacer('maria', '/messages', { to: 'user-ngo-1', body: 'Hola, ¿hay que llevar herramientas?' });
  await hacer('ong', '/messages', { to: 'user-vol-1', body: '¡Hola, María! No hace falta, las llevamos nosotros.' });
  await hacer('empresa', '/empresas/me/patrocinios', { project_id: 'proj-1', mensaje: 'Queremos aportar los plantines.' });
}

/** Una pantalla en los dos temas: { claro, oscuro }, en base64. */
async function capturar(contexto, ruta, { width, height }) {
  const pagina = await contexto.newPage();
  await pagina.goto(ruta);
  await pagina.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});   // una foto que no carga no frena
  // La ventana se estira hasta el final de la pantalla: con `fullPage`, la barra de abajo quedaría en el medio.
  const alto = await pagina.evaluate(() => document.documentElement.scrollHeight);
  await pagina.setViewportSize({ width, height: Math.min(Math.max(alto, height), ALTO_MAXIMO) });
  const imagenes = {};
  for (const [tema, valor] of Object.entries(TEMAS)) {
    await pagina.evaluate((v) => document.documentElement.setAttribute('data-theme', v), valor);
    imagenes[tema] = (await pagina.screenshot({ type: 'jpeg', quality: 70, animations: 'disabled' })).toString('base64');
  }
  await pagina.close();
  return imagenes;
}

// Un clic agranda la captura, sin JavaScript: el casillero escondido guarda si está agrandada.
function documento(imagenes) {
  const captura = (quien, ruta, aparato, tema) => `<label class="${aparato}"><input type="checkbox"><img loading="lazy"
    alt="${ruta}, ${aparato}, ${tema}" src="data:image/jpeg;base64,${imagenes.get(`${quien} ${ruta} ${aparato}`)[tema]}"></label>`;
  const pantalla = (quien, nombre, ruta) => `<h3>${nombre} <code>${ruta}</code></h3><div class="fila">${
    Object.keys(APARATOS).flatMap((a) => Object.keys(TEMAS).map((t) => captura(quien, ruta, a, t))).join('')}</div>`;
  return `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Sumate: capturas</title><style>
  :root { color-scheme: light dark } body { font: 15px/1.5 system-ui, sans-serif; margin: 24px }
  code { font-weight: 400; opacity: .6 } .fila { display: flex; gap: 16px; overflow-x: auto; align-items: flex-start }
  label { flex: none; cursor: zoom-in } input { display: none }
  img { width: 200px; max-height: 380px; object-fit: cover; object-position: top; border: 1px solid #8886; border-radius: 6px }
  .compu img { width: 500px } input:checked + img { width: auto; max-height: none; cursor: zoom-out }
</style><h1>Sumate: capturas de las pantallas</h1><p>Un clic agranda la captura.</p>
${PANTALLAS.map(([titulo, quien, rutas]) => `<h2>${titulo}</h2>${rutas.map((r) => pantalla(quien, ...r)).join('')}`).join('')}</html>`;
}

async function main() {
  const api = await request.newContext();
  await cargarDatos(api).catch((err) => console.warn(`Sin cargar más datos: ${err.message}`));   // la segunda vez ya están
  const navegador = await chromium.launch({ channel: 'chrome' });
  const imagenes = new Map();

  // Cada cuenta y cada aparato en su pestaña, a la vez; adentro, las pantallas de a una.
  await Promise.all(PANTALLAS.flatMap(([, quien, rutas]) => Object.entries(APARATOS).map(async ([aparato, opciones]) => {
    const contexto = await navegador.newContext({
      ...opciones, baseURL: WEB, locale: 'es-AR', timezoneId: 'America/Argentina/Cordoba', reducedMotion: 'reduce',
      storageState: quien ? await sesion(api, quien) : undefined,
    });
    for (const [, ruta] of rutas) imagenes.set(`${quien} ${ruta} ${aparato}`, await capturar(contexto, ruta, opciones.viewport));
    await contexto.close();
  })));
  await navegador.close();
  await api.dispose();

  const salida = path.join(__dirname, 'capturas.html');
  fs.writeFileSync(salida, documento(imagenes));
  console.log(`${imagenes.size} pantallas en ${salida} (${(fs.statSync(salida).size / 1e6).toFixed(1)} MB)`);
}

main().catch((err) => { console.error(err); process.exitCode = 1; });
