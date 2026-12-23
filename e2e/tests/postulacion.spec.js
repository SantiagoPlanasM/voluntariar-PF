const { test, expect, abrirEnVivo, lugares } = require('../app');

test('Una voluntaria se postula, la ONG la aprueba y a ella le llega el aviso en el momento', async ({ abrir, publicar }) => {
  const voluntariado = await publicar({ volunteers_needed: 3 });
  const maria = await abrir('maria');
  const ong = await abrir('ong');

  await maria.goto(`/project/${voluntariado.id}`);
  await expect(lugares(maria, '0 de 3')).toBeVisible();
  await maria.getByRole('button', { name: 'Inscribirme' }).click();
  // En el celular se abre una hoja para elegir el rol y dejar un teléfono.
  if (test.info().project.name === 'celular') {
    await maria.getByRole('dialog', { name: 'Inscribirte' }).getByRole('button', { name: 'Confirmar' }).click();
  }
  await expect(maria.getByRole('button', { name: 'Postulado' })).toBeVisible();

  await abrirEnVivo(maria, '/notifications');
  await ong.goto('/ngo/postulaciones');
  await ong.getByRole('searchbox', { name: 'Buscar' }).fill(voluntariado.title);
  await ong.getByRole('button', { name: 'Aprobar a María García' }).click();
  await expect(ong.getByRole('status')).toContainText('1 aprobada');

  const aviso = maria.getByRole('link', { name: `¡Inscripción aprobada en "${voluntariado.title}"!` });
  await expect(aviso).toBeVisible();
  await aviso.click();   // lleva a "Mis voluntariados"
  const enMiLista = maria.getByRole('listitem').filter({ hasText: voluntariado.title });
  await expect(enMiLista).toContainText('Aceptado');
  await enMiLista.getByRole('link').click();
  await expect(lugares(maria, '1 de 3')).toBeVisible();
});

test('Con un solo lugar, la ONG no puede aprobar a dos y el que falta lo ve completo', async ({ abrir, publicar, postular }) => {
  const voluntariado = await publicar({ volunteers_needed: 1 });
  await postular('maria', voluntariado);
  await postular('juan', voluntariado);
  const ong = await abrir('ong');

  await ong.goto('/ngo/postulaciones');
  await ong.getByRole('searchbox', { name: 'Buscar' }).fill(voluntariado.title);
  await ong.getByRole('button', { name: 'Aprobar a María García' }).click();
  const juan = ong.getByRole('article', { name: 'Juan Pérez' });
  await expect(juan).toContainText('Voluntariado completo');
  await juan.getByRole('button', { name: 'Aprobar a Juan Pérez' }).click();
  await expect(ong.getByRole('status')).toContainText('1 sin cupo (sigue pendiente)');

  const visita = await abrir();
  await visita.goto(`/project/${voluntariado.id}`);
  await expect(lugares(visita, '1 de 1')).toBeVisible();
  await expect(visita.getByRole('button', { name: 'Cupos completos' })).toBeDisabled();
});
