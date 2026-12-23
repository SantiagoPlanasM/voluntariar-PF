const { test, expect, abrirEnVivo, unico } = require('../app');

const escribir = async (pagina, texto) => {
  await pagina.getByRole('textbox', { name: 'Mensaje' }).fill(texto);
  await pagina.getByRole('button', { name: 'Enviar mensaje' }).click();
  await expect(pagina.getByText(texto)).toBeVisible();
};

test('En el chat, los mensajes llegan en el momento a los dos lados', async ({ abrir }) => {
  const [pregunta, respuesta, gracias] = ['¿A qué hora arranca?', 'A las 9, en la entrada.', '¡Gracias! Ahí estoy.'].map(unico);
  const maria = await abrir('maria');
  const ong = await abrir('ong');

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

// El servidor guarda lo que llega durante un corte, pero no lo manda al volver: el chat abierto lo tiene que pedir.
test('Lo que llega con la conexión cortada aparece solo al volver, una vez y sin perder el borrador', async ({ abrir }) => {
  const [antes, uno, dos] = ['Nos vemos el sábado.', 'Cambió el lugar.', 'Es en la plaza.'].map(unico);
  const maria = await abrir('maria');
  const ong = await abrir('ong');

  // La conexión en vivo de María pasa por la prueba: la corta, y la siguiente espera hasta que la deja volver.
  const vuelta = Promise.withResolvers();
  let cortar;
  await maria.routeWebSocket(/\/ws\?/, async (navegador) => {
    if (cortar) await vuelta.promise;
    const servidor = navegador.connectToServer();
    cortar ??= () => Promise.all([servidor.close(), navegador.close()]);
  });

  await abrirEnVivo(maria, '/messages/user-ngo-1');
  await ong.goto('/ngo/messages/user-vol-1');
  await escribir(ong, antes);
  await expect(maria.getByText(antes)).toBeVisible();
  await maria.getByRole('textbox', { name: 'Mensaje' }).fill('Dale, llevo');

  await cortar();
  await escribir(ong, uno);
  await escribir(ong, dos);
  vuelta.resolve();

  await expect(maria.getByText(dos)).toBeVisible();
  for (const texto of [antes, uno, dos]) await expect(maria.getByText(texto)).toHaveCount(1);
  await expect(maria.getByRole('textbox', { name: 'Mensaje' })).toHaveValue('Dale, llevo');
});
