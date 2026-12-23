const { test, expect } = require('../app');

test('Una visita encuentra un voluntariado y, para sumarse, tiene que entrar', async ({ abrir, publicar }) => {
  const voluntariado = await publicar();
  const visita = await abrir();

  await visita.goto('/');
  await visita.getByRole('link', { name: 'Explorar' }).click();
  await visita.getByRole('searchbox', { name: 'Buscar voluntariados' }).fill(voluntariado.title);
  const resultados = visita.getByRole('region', { name: 'Resultados' }).getByRole('link');
  await expect(resultados).toHaveCount(1);
  await resultados.click();

  await expect(visita.getByRole('heading', { level: 1, name: voluntariado.title })).toBeVisible();
  await visita.getByRole('button', { name: 'Inscribirme' }).click();
  await expect(visita.getByRole('dialog', { name: 'Iniciar sesión' })).toBeVisible();
});
