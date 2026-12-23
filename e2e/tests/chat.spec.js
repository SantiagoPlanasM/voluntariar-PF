const { test, expect, abrirEnVivo, unico } = require('../app');

test('En el chat, los mensajes llegan en el momento a los dos lados', async ({ abrir }) => {
  const [pregunta, respuesta, gracias] = ['¿A qué hora arranca?', 'A las 9, en la entrada.', '¡Gracias! Ahí estoy.'].map(unico);
  const maria = await abrir('maria');
  const ong = await abrir('ong');
  const escribir = async (pagina, texto) => {
    await pagina.getByRole('textbox', { name: 'Mensaje' }).fill(texto);
    await pagina.getByRole('button', { name: 'Enviar mensaje' }).click();
    await expect(pagina.getByText(texto)).toBeVisible();
  };

  await abrirEnVivo(maria, '/ngo/ngo-1');
  await maria.getByRole('button', { name: 'Mensaje' }).click();
  await escribir(maria, pregunta);

  await abrirEnVivo(ong, '/ngo/messages');
  await ong.getByRole('button', { name: 'María García' }).click();
  await expect(ong.getByText(pregunta)).toBeVisible();

  await escribir(ong, respuesta);
  await expect(maria.getByText(respuesta)).toBeVisible();
  await escribir(maria, gracias);
  await expect(ong.getByText(gracias)).toBeVisible();
});
