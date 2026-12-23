const { test, expect, lugares, unico } = require('../app');

test('Una ONG publica un voluntariado y cualquiera lo encuentra en Explorar', async ({ abrir }) => {
  const titulo = unico('Taller de huerta');
  const ong = await abrir('ong');
  const continuar = ong.getByRole('button', { name: 'Continuar' });

  await ong.goto('/ngo/create');
  await ong.getByLabel('Título del voluntariado').fill(titulo);
  await ong.getByLabel('Descripción corta').fill('Armamos una huerta con las familias del barrio.');
  await ong.getByRole('button', { name: 'Educación' }).click();
  await continuar.click();

  await ong.getByLabel('Ubicación').fill('Plaza Colón, Córdoba');
  await continuar.click();
  await expect(ong.getByText('Marcá el lugar en el mapa')).toBeVisible();   // sin el lugar en el mapa no deja seguir
  await ong.getByLabel('Mapa para marcar el lugar del voluntariado').click();
  await ong.getByLabel('Duración del evento').fill('1 jornada (4 h)');
  await continuar.click();

  await ong.getByLabel('Voluntarios necesarios').fill('12');
  await continuar.click();
  await continuar.click();   // el dinero es opcional
  await ong.getByRole('button', { name: 'Publicar voluntariado' }).click();
  await expect(ong).toHaveURL('/ngo/dashboard');

  const visita = await abrir();
  await visita.goto('/explore');
  await visita.getByRole('searchbox', { name: 'Buscar voluntariados' }).fill(titulo);
  await visita.getByRole('region', { name: 'Resultados' }).getByRole('link', { name: titulo }).click();
  await expect(lugares(visita, '0 de 12')).toBeVisible();
});
