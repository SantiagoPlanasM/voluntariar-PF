// e2e/app.js — lo que comparten las pruebas: personas, cada una en su propio navegador, y datos que no se repiten.
const { randomUUID } = require('node:crypto');
const { test: base, expect } = require('@playwright/test');

const WEB = process.env.WEB_URL || 'http://localhost:8080';
const API = process.env.API_URL || 'http://localhost:3001';

// De los usuarios que carga backend/scripts/seed.js. Todos tienen la misma contraseña.
const CLAVE = 'Password1';
const CUENTAS = {
  maria: 'maria@example.com',
  juan: 'juan@example.com',
  ong: 'admin@sustentando.org',
  empresa: 'admin@techcorp.com',
};

/** Un texto que no se repite: para encontrar lo de esta prueba entre lo de las demás. */
const unico = (texto) => `${texto} ${randomUUID().slice(0, 8)}`;

async function pedir(request, ruta, data, token) {
  const r = await request.post(`${API}/api${ruta}`, { data, headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!r.ok()) throw new Error(`POST ${ruta} respondió ${r.status()}: ${await r.text()}`);
  return r.json();
}

const ingresar = (request, quien) => pedir(request, '/auth/login', { email: CUENTAS[quien], password: CLAVE });

/** La sesión de una cuenta, como la guarda el sitio (frontend/src/lib/api.ts): con esto el navegador arranca adentro. */
async function sesion(request, quien) {
  const { token, user } = await ingresar(request, quien);
  const localStorage = [{ name: 'v_token', value: token }, { name: 'v_user', value: JSON.stringify(user) }];
  return { cookies: [], origins: [{ origin: WEB, localStorage }] };
}

const test = base.extend({
  /** abrir() da una pestaña sin sesión; abrir('maria'), una con la sesión de esa cuenta ya iniciada. */
  abrir: async ({ browser, request }, use) => {
    const navegadores = [];
    const bloqueos = [];
    await use(async (quien) => {
      const navegador = await browser.newContext({ storageState: quien ? await sesion(request, quien) : undefined });
      navegadores.push(navegador);
      // Sin fotos ni mapas de otros sitios: una prueba no puede fallar porque uno de esos anda lento.
      await navegador.route((url) => ![WEB, API].includes(url.origin), (pedido) => pedido.abort());
      // Lo que frena la política del sitio (frontend/nginx.conf) no le llega a la app como un error: queda solo en la consola.
      navegador.on('console', (aviso) => aviso.text().includes('Content Security Policy') && bloqueos.push(aviso.text()));
      return navegador.newPage();
    });
    await Promise.all(navegadores.map((n) => n.close()));
    expect(bloqueos, 'la política del sitio bloqueó algo que la app usa').toEqual([]);
  },

  /** publicar({ ... }) crea, por la API, un voluntariado de la ONG de prueba con un título que no se repite. */
  publicar: async ({ request }, use) => {
    await use(async (datos) => {
      const { token } = await ingresar(request, 'ong');
      const { project } = await pedir(request, '/projects', {
        title: unico('Jornada'), description: 'La publica una prueba end to end.', category: 'Medio Ambiente',
        type: 'fugaz', location: 'Parque Sarmiento, Córdoba', duration: '1 jornada', volunteers_needed: 5, ...datos,
      }, token);
      return project;
    });
  },

  /** postular('juan', proyecto): una postulación hecha por la API, para las pruebas que empiezan después. */
  postular: async ({ request }, use) => {
    await use(async (quien, proyecto) => {
      const { token } = await ingresar(request, quien);
      await pedir(request, '/enrollments', { project_id: proyecto.id }, token);
    });
  },
});

/** Abre una pantalla y espera a que el servidor avise que anotó su conexión en vivo (backend/src/ws/index.js). Desde
 *  ahí, lo que haga otra persona le tiene que llegar sin recargar. */
async function abrirEnVivo(pagina, ruta) {
  const conectada = new Promise((listo) => {
    pagina.once('websocket', (socket) => socket.on('framereceived', ({ payload }) => {
      if (String(payload).includes('"connected"')) listo();
    }));
  });
  await pagina.goto(ruta);
  await test.step('esperar la conexión en vivo', () => conectada);
}

/** "0 de 3 lugares", en la ficha de un voluntariado. Está dos veces: para el celular y para la compu. */
const lugares = (pagina, texto) => pagina.getByText(`${texto} lugares`).filter({ visible: true });

module.exports = { test, expect, abrirEnVivo, lugares, unico, pedir, ingresar, sesion, WEB, API, CLAVE };
