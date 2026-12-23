const { test, expect } = require('../app');

test('Una empresa propone un patrocinio, la ONG lo acepta y el voluntariado muestra a la empresa', async ({ abrir, publicar }) => {
  const voluntariado = await publicar();
  const empresa = await abrir('empresa');
  const ong = await abrir('ong');

  await empresa.goto(`/project/${voluntariado.id}`);
  await empresa.getByRole('link', { name: 'Patrocinar este proyecto' }).click();
  await empresa.getByLabel('Mensaje para la ONG').fill('Queremos aportar las herramientas.');
  await empresa.getByRole('button', { name: 'Enviar propuesta' }).click();

  await ong.goto('/ngo/patrocinios');
  const propuesta = ong.getByRole('article').filter({ hasText: voluntariado.title });
  await expect(propuesta).toContainText('Queremos aportar las herramientas.');
  await propuesta.getByRole('button', { name: 'Aceptar' }).click();
  await expect(ong.getByRole('listitem').filter({ hasText: voluntariado.title })).toContainText('Aceptado');

  await empresa.goto('/company/dashboard');
  await empresa.getByRole('link', { name: voluntariado.title }).click();
  await expect(empresa.getByRole('region', { name: 'Patrocinado por' }).getByRole('link', { name: 'TechCorp' })).toBeVisible();
});
