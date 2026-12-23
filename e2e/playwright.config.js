// e2e/playwright.config.js — la app entera (sitio, API y base) usada desde un navegador, como una persona.
// Necesita la app levantada con `docker compose up`. Cómo se corre: docs/calidad/COMO_CORRER_PRUEBAS.md.
const { defineConfig } = require('@playwright/test');
const { WEB } = require('./app');

module.exports = defineConfig({
  testDir: 'tests',
  fullyParallel: true,             // se puede porque cada prueba crea sus propios datos
  workers: 2,                      // con 4, cada una tarda más y el total no baja (medido)
  forbidOnly: Boolean(process.env.CI),
  retries: 0,                      // a propósito: una prueba que falla a veces se arregla, no se repite hasta que pase
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [['list'], ['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: WEB,
    actionTimeout: 10_000,         // así el error dice qué frenó el clic, y no solo que se acabó el tiempo
    channel: 'chrome',             // el Chrome que ya está instalado, en la PC y en el CI: no se baja otro navegador
    locale: 'es-AR',
    timezoneId: 'America/Argentina/Cordoba',
    serviceWorkers: 'block',       // si no, sus pedidos se saltean el bloqueo de lo externo (app.js)
    trace: 'retain-on-failure',    // la grabación paso a paso de lo que falló
  },
  projects: [
    { name: 'compu', use: { viewport: { width: 1280, height: 800 } } },
    { name: 'celular', use: { viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true } },
  ],
});
