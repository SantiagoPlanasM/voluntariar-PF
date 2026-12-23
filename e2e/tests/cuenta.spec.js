const { randomUUID } = require('node:crypto');
const { test, expect, CLAVE } = require('../app');

// La API acepta 20 cuentas nuevas por hora: si después de muchas corridas seguidas esta falla, hay que reiniciarla.
test('Crear una cuenta, salir y volver a entrar', async ({ abrir }) => {
  const email = `e2e-${randomUUID()}@example.com`;
  const pagina = await abrir();
  const cuadro = pagina.getByRole('dialog');
  const abrirIngreso = () => pagina.getByRole('button', { name: 'Ingresar' }).first().click();   // en el celular hay dos

  await pagina.goto('/');
  await abrirIngreso();
  await cuadro.getByRole('tab', { name: 'Crear cuenta' }).click();
  await cuadro.getByLabel('Nombre completo').fill('Ana Prueba');
  await cuadro.getByLabel('Email').fill(email);
  await cuadro.getByRole('textbox', { name: 'Contraseña' }).fill(CLAVE);
  await cuadro.getByRole('button', { name: 'Crear cuenta' }).click();
  await expect(pagina).toHaveURL('/feed');

  await pagina.goto('/settings');
  await pagina.getByRole('region', { name: 'Más' }).getByRole('button', { name: 'Cerrar sesión' }).click();
  await cuadro.getByRole('button', { name: 'Cerrar sesión' }).click();   // pide confirmar
  await expect(pagina).toHaveURL('/');

  await abrirIngreso();
  await cuadro.getByLabel('Email').fill(email);
  await cuadro.getByRole('textbox', { name: 'Contraseña' }).fill('NoEsEsta1');
  await cuadro.getByRole('button', { name: 'Ingresar' }).click();
  await expect(cuadro.getByRole('alert')).toContainText('Email o contraseña incorrectos');
  await cuadro.getByRole('textbox', { name: 'Contraseña' }).fill(CLAVE);
  await cuadro.getByRole('button', { name: 'Ingresar' }).click();
  await expect(pagina).toHaveURL('/feed');
});
