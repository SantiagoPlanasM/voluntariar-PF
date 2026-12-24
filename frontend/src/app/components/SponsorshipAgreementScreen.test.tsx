// src/app/components/SponsorshipAgreementScreen.test.tsx — la pantalla del acuerdo de patrocinio (§265, rediseño §325).
//
// Criterio (la misma pantalla para la empresa y la ONG; el backend decide qué se puede):
// - una sola lista de puntos (§325, antes dos columnas): cada uno dice de qué parte es, el tipo, el detalle, el monto
//   (solo en dinero, en pesos), quién lo agregó y, si lo editaron, quién y cuándo; filtros por parte con la cantidad
//   y el total de dinero comprometido; solo los puntos propios tienen editar y borrar (con confirmación), y hay
//   "Agregar punto" para la parte propia;
// - el formulario de un punto pide el monto solo si el tipo es dinero y manda solo eso;
// - "cambió desde que aceptaste" (§325): si acepté una versión anterior a la vigente, el historial marca los puntos
//   agregados o editados desde entonces (con lo de antes) y avisa los que se quitaron; si nunca acepté, si acepté la
//   vigente o si está cerrado, no se pide el historial; si el historial falla, la pantalla sigue sin marcas;
// - la barra de aceptación dice quién aceptó la versión vigente (y qué versión había aceptado quien no);
//   "Aceptar" manda esa versión; si el backend dice que el acuerdo cambió (409), se ve el mensaje y se
//   recarga; "Rechazar acuerdo" pide confirmación;
// - la charla muestra el mensaje inicial y los mensajes con su autor; "Enviar" manda el texto y limpia el campo;
// - un aviso en vivo trae el acuerdo y la charla sin recargar y sin pisar lo que la persona edita o escribe; si cambió la
//   versión, lo dice, y un "Aceptar" que cae en ese instante no cuenta: nadie acepta lo que no vio;
// - cerrado (aceptado o rechazado): sin formularios ni botones, la charla de solo lectura; dice cómo sigue y lleva al chat
//   de la otra parte. Lo que se estaba escribiendo cuando se cerró no se pierde: va como borrador a ese chat;
// - si no se puede cargar (404), el error con la salida; si la empresa la retira mientras se mira, lo dice.
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router';
import { api, ApiError, SponsorshipAgreement, SponsorshipPoint, SponsorshipVersion } from '../../lib/api';
import { UiProvider } from '../ui/UiProvider';
import { SponsorshipAgreementScreen } from './SponsorshipAgreementScreen';

const { chat } = vi.hoisted(() => ({ chat: { notificationTick: 0 } }));
vi.mock('../../lib/ChatContext', () => ({ useChatOptional: () => chat }));

/** El chat, para ver a cuál se llegó y con qué borrador. */
function Chat() {
  const { pathname, state } = useLocation();
  return <p>chat {pathname} {JSON.stringify(state)}</p>;
}

const base = (over: Partial<SponsorshipAgreement> = {}): SponsorshipAgreement => ({
  company_id: 'e1', project_id: 'p1', company_name: 'Acme SA', ngo_name: 'ONG Verde', project_title: 'Limpieza del lago', other_user_id: 'u-ong',
  status: 'propuesto', version: 3, message: 'Queremos ayudar', my_side: 'company',
  accepted: { company: false, ngo: true },
  accepted_versions: { company: 2, ngo: 3 }, accepted_at: { company: null, ngo: '2026-10-29T11:00:00.000Z' },   // §324
  first_version: 1, project_status: 'active',
  points: [
    { id: 'pt1', side: 'company', type: 'money', detail: 'Aporte para materiales', amount: 200000, created_at: '', updated_at: '',
      created_by_name: 'Laura', edited_by_name: null, edited_at: null },
    { id: 'pt2', side: 'ngo', type: 'outreach', detail: 'Logo en las remeras', amount: null, created_at: '', updated_at: '',
      created_by_name: 'Ana', edited_by_name: 'Ana', edited_at: '2026-10-29T10:30:00.000Z' },
  ],
  messages: [{ id: 'm1', side: 'ngo', author_name: 'ONG Verde', body: '¿Pueden ser 15 empleados?', created_at: '2026-10-29T10:00:00.000Z' }],
  ...over,
});

const v3: SponsorshipVersion = {
  version: 3, side: 'ngo', author_name: 'Ana', created_at: '2026-10-29T10:30:00.000Z', accepted_by: [],
  changes: [
    { action: 'edit', point_id: 'pt2', side: 'ngo', before: { type: 'outreach', detail: 'Logo', amount: null },
      after: { type: 'outreach', detail: 'Logo en las remeras', amount: null } },
    { action: 'remove', point_id: 'pt9', side: 'ngo', before: { type: 'supplies', detail: 'Bolsas de residuos', amount: null }, after: null },
  ],
};
const v2: SponsorshipVersion = {
  version: 2, side: 'company', author_name: 'Laura', created_at: '2026-10-28T10:00:00.000Z',
  accepted_by: [{ side: 'company', author_name: 'Laura', accepted_at: '2026-10-28T10:01:00.000Z' }],
  changes: [{ action: 'add', point_id: 'pt1', side: 'company', before: null, after: { type: 'money', detail: 'Aporte para materiales', amount: 200000 } }],
};

const mount = (a: SponsorshipAgreement | Error = base(), versions: SponsorshipVersion[] | Error = []) => {
  const get = vi.spyOn(api.sponsorships, 'get');
  if (a instanceof Error) get.mockRejectedValue(a); else get.mockResolvedValue({ agreement: a });
  const history = vi.spyOn(api.sponsorships, 'history');
  if (versions instanceof Error) history.mockRejectedValue(versions); else history.mockResolvedValue({ versions });
  const tree = () => (
    <UiProvider><MemoryRouter initialEntries={['/company/patrocinios/e1/p1']}><Routes>
      <Route path="/company/patrocinios/:empresaId/:projectId" element={<SponsorshipAgreementScreen />} />
      <Route path="/company/messages/:userId" element={<Chat />} />
    </Routes></MemoryRouter></UiProvider>);
  const { rerender } = render(tree());
  /** Llega un aviso en vivo; desde ahí, la API contesta `next`. */
  const live = (next: SponsorshipAgreement | Error | Promise<SponsorshipAgreement>) => {
    get.mockImplementation(async () => { if (next instanceof Error) throw next; return { agreement: await next }; });
    chat.notificationTick += 1;
    rerender(tree());
  };
  return { get, history, live };
};
const lista = () => screen.getByRole('region', { name: 'Puntos del acuerdo' });
const punto = (detail: string) => within(lista()).getByText(detail).closest('li')!;
const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => { vi.restoreAllMocks(); chat.notificationTick = 0; });

describe('Acuerdo de patrocinio: la lista de puntos', () => {
  test('una sola lista: de qué parte es cada punto, tipo, detalle, monto y quién lo agregó o editó', async () => {
    mount();
    expect(await screen.findByRole('heading', { name: 'Acuerdo de patrocinio' })).toBeInTheDocument();
    expect(screen.getByText('Limpieza del lago')).toBeInTheDocument();
    const dinero = punto('Aporte para materiales');
    expect(within(dinero).getByText('Aporta Acme SA')).toBeInTheDocument();
    expect(within(dinero).getByText('Dinero')).toBeInTheDocument();
    expect(within(dinero).getByText(/200\.000/)).toBeInTheDocument();
    expect(within(dinero).getByText('Agregado por Laura')).toBeInTheDocument();
    const logo = punto('Logo en las remeras');
    expect(within(logo).getByText('Ofrece ONG Verde')).toBeInTheDocument();
    expect(within(logo).getByText('Difusión')).toBeInTheDocument();
    expect(within(logo).getByText(/^Agregado por Ana · editado por Ana · /)).toBeInTheDocument();
  });

  test('editar y borrar solo en los puntos propios; "Agregar punto" para la parte propia', async () => {
    mount();
    const dinero = await screen.findByText('Aporte para materiales');
    expect(within(dinero.closest('li')!).getByRole('button', { name: 'Editar punto: Aporte para materiales' })).toBeInTheDocument();
    expect(within(punto('Logo en las remeras')).queryByRole('button', { name: /Editar punto|Borrar punto/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Agregar punto' })).toBeInTheDocument();
  });

  test('filtros por parte con la cantidad; el total de dinero comprometido', async () => {
    mount();
    const todos = await screen.findByRole('button', { name: 'Todos · 2' });
    expect(todos).toHaveAttribute('aria-pressed', 'true');
    expect(within(lista()).getByText(/Dinero comprometido/)).toHaveTextContent('200.000');
    fireEvent.click(screen.getByRole('button', { name: 'Ofrece ONG Verde · 1' }));
    expect(screen.getByRole('button', { name: 'Ofrece ONG Verde · 1' })).toHaveAttribute('aria-pressed', 'true');
    expect(todos).toHaveAttribute('aria-pressed', 'false');
    expect(within(lista()).queryByText('Aporte para materiales')).not.toBeInTheDocument();
    expect(within(lista()).getByText('Logo en las remeras')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Aporta Acme SA · 1' }));
    expect(within(lista()).queryByText('Logo en las remeras')).not.toBeInTheDocument();
  });

  test('sin dinero no muestra el total; sin puntos lo dice', async () => {
    mount(base({ points: [] }));
    expect(await within(await screen.findByRole('region', { name: 'Puntos del acuerdo' })).findByText('Todavía no hay puntos.')).toBeInTheDocument();
    expect(screen.queryByText(/Dinero comprometido/)).not.toBeInTheDocument();
  });

  test('agregar: el monto aparece solo con dinero; queda en el borrador hasta "Guardar cambios"', async () => {
    const save = vi.spyOn(api.sponsorships, 'saveChanges').mockResolvedValue({ agreement: base({ version: 4 }) });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Agregar punto' }));
    fill('Tipo de punto', 'supplies');
    expect(screen.queryByLabelText('Monto en pesos')).not.toBeInTheDocument();
    fill('Tipo de punto', 'money');
    fill('Detalle del punto', '  Para bolsas  ');
    fill('Monto en pesos', '50000');
    fireEvent.click(screen.getByRole('button', { name: 'Listo' }));
    expect(save).not.toHaveBeenCalled();                                   // todavía no se mandó nada
    expect(within(punto('Para bolsas')).getByText('Sin guardar')).toBeInTheDocument();
    const barra = screen.getByRole('region', { name: 'Cambios sin guardar' });
    expect(barra).toHaveTextContent('1 cambio sin guardar');
    fireEvent.click(within(barra).getByRole('button', { name: 'Guardar cambios' }));
    await waitFor(() => expect(save).toHaveBeenCalledWith('e1', 'p1', 3, [{ action: 'add', type: 'money', detail: 'Para bolsas', amount: 50000 }]));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Cambios sin guardar' })).not.toBeInTheDocument());
  });

  test('varios cambios van juntos en un solo "Guardar cambios"; un error del backend se muestra y el borrador queda', async () => {
    const save = vi.spyOn(api.sponsorships, 'saveChanges').mockRejectedValue(new ApiError('Hasta 20 puntos por lado', 409));
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Agregar punto' }));
    fill('Tipo de punto', 'volunteers');
    fill('Detalle del punto', '10 empleados');
    fireEvent.click(screen.getByRole('button', { name: 'Listo' }));
    fireEvent.click(screen.getByRole('button', { name: 'Editar punto: Aporte para materiales' }));
    fill('Monto en pesos', '250000');
    fireEvent.click(screen.getByRole('button', { name: 'Listo' }));
    expect(screen.getByRole('region', { name: 'Cambios sin guardar' })).toHaveTextContent('2 cambios sin guardar');
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    await waitFor(() => expect(save).toHaveBeenCalledWith('e1', 'p1', 3, [
      { action: 'add', type: 'volunteers', detail: '10 empleados' },
      { action: 'edit', point_id: 'pt1', type: 'money', detail: 'Aporte para materiales', amount: 250000 },
    ]));
    expect(await screen.findByRole('alert')).toHaveTextContent('Hasta 20 puntos por lado');
    expect(screen.getByRole('region', { name: 'Cambios sin guardar' })).toHaveTextContent('2 cambios sin guardar');
  });

  test('editar abre el formulario precargado y marca el punto "Sin guardar"', async () => {
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Editar punto: Aporte para materiales' }));
    expect(screen.getByLabelText('Detalle del punto')).toHaveValue('Aporte para materiales');
    expect(screen.getByLabelText('Monto en pesos')).toHaveValue(200000);
    fill('Monto en pesos', '250000');
    fireEvent.click(screen.getByRole('button', { name: 'Listo' }));
    const fila = punto('Aporte para materiales');
    expect(within(fila).getByText('Sin guardar')).toBeInTheDocument();
    expect(within(fila).getByText(/250\.000/)).toBeInTheDocument();
  });

  test('quitar no pregunta (se puede deshacer): queda tachado hasta guardar', async () => {
    const save = vi.spyOn(api.sponsorships, 'saveChanges').mockResolvedValue({ agreement: base({ points: [base().points[1]], version: 4 }) });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Borrar punto: Aporte para materiales' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(within(punto('Aporte para materiales')).getByText('Se va a quitar')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Deshacer: Aporte para materiales' }));
    expect(within(punto('Aporte para materiales')).queryByText('Se va a quitar')).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Cambios sin guardar' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Borrar punto: Aporte para materiales' }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    await waitFor(() => expect(save).toHaveBeenCalledWith('e1', 'p1', 3, [{ action: 'remove', point_id: 'pt1' }]));
  });

  test('"Listo" con el detalle vacío, o con dinero sin monto, lo dice en el campo y no agrega nada', async () => {
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Agregar punto' }));
    fill('Detalle del punto', '   ');
    fireEvent.click(screen.getByRole('button', { name: 'Listo' }));
    expect(screen.getByLabelText('Detalle del punto')).toHaveAccessibleDescription('El detalle no puede estar vacío');
    fill('Detalle del punto', 'Para bolsas');
    fill('Tipo de punto', 'money');
    fireEvent.click(screen.getByRole('button', { name: 'Listo' }));
    expect(screen.getByLabelText('Monto en pesos')).toHaveAccessibleDescription('Poné un monto mayor a 0');
    expect(screen.queryByRole('region', { name: 'Cambios sin guardar' })).not.toBeInTheDocument();
  });

  test('lo que se va a quitar no cuenta en los filtros ni en el total', async () => {
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Borrar punto: Aporte para materiales' }));
    expect(screen.getByRole('button', { name: 'Todos · 1' })).toBeInTheDocument();
    expect(screen.queryByText(/Dinero comprometido/)).not.toBeInTheDocument();
  });

  test('si al guardar el acuerdo ya estaba cerrado, no queda la barra (no hay nada que guardar)', async () => {
    vi.spyOn(api.sponsorships, 'saveChanges').mockRejectedValue(new ApiError('El acuerdo ya está cerrado: no se puede cambiar', 409));
    const { get } = mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Borrar punto: Aporte para materiales' }));
    get.mockResolvedValue({ agreement: base({ status: 'rechazado' }) });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect(await screen.findByText('Acuerdo cerrado: Rechazado')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Cambios sin guardar' })).not.toBeInTheDocument();
  });

  test('"Descartar" pide confirmación y vacía el borrador; "Volver" lo deja', async () => {
    const save = vi.spyOn(api.sponsorships, 'saveChanges');
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Borrar punto: Aporte para materiales' }));
    fireEvent.click(screen.getByRole('button', { name: 'Descartar' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Volver' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('region', { name: 'Cambios sin guardar' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Descartar' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Descartar cambios' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Cambios sin guardar' })).not.toBeInTheDocument());
    expect(within(punto('Aporte para materiales')).queryByText('Se va a quitar')).not.toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();
  });

  test('con cambios sin guardar no se puede aceptar (primero guardar o descartar)', async () => {
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Borrar punto: Aporte para materiales' }));
    expect(screen.getByRole('button', { name: 'Aceptar' })).toBeDisabled();
    expect(screen.getByText('Guardá o descartá tus cambios antes de aceptar.')).toBeInTheDocument();
  });

  test('si el acuerdo cambió al guardar (409), recarga y el borrador queda para volver a intentar', async () => {
    vi.spyOn(api.sponsorships, 'saveChanges').mockRejectedValue(new ApiError('El acuerdo cambió: revisalo de nuevo', 409));
    const { get } = mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Borrar punto: Aporte para materiales' }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('El acuerdo cambió: revisalo de nuevo');
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('region', { name: 'Cambios sin guardar' })).toBeInTheDocument();
  });

  test('con cambios sin guardar, cerrar o recargar la pestaña pide confirmación', async () => {
    mount();
    await screen.findByRole('button', { name: 'Agregar punto' });
    const sinCambios = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(sinCambios);
    expect(sinCambios.defaultPrevented).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Borrar punto: Aporte para materiales' }));
    const conCambios = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(conCambios);
    expect(conCambios.defaultPrevented).toBe(true);
  });
});

describe('Acuerdo de patrocinio: lo que cambió desde que aceptaste', () => {
  test('acepté la versión 2 y está la 3: marca lo editado (con lo de antes) y avisa lo que se quitó', async () => {
    const { history } = mount(base(), [v3, v2]);
    const aviso = await screen.findByRole('region', { name: 'Cambios desde tu aceptación' });
    expect(history).toHaveBeenCalledWith('e1', 'p1');
    expect(aviso).toHaveTextContent('Cambiaron 2 puntos desde que aceptaste la versión 2.');
    expect(within(aviso).getByText(/Se quitó/)).toHaveTextContent('Bolsas de residuos');
    const logo = punto('Logo en las remeras');
    expect(within(logo).getByText('Cambió desde que aceptaste')).toBeInTheDocument();
    expect(within(logo).getByText('Logo')).toBeInTheDocument();          // lo de antes, tachado
    expect(within(punto('Aporte para materiales')).queryByText(/desde que aceptaste/)).not.toBeInTheDocument();  // v2: ya lo había aceptado
  });

  test('"Historial de versiones" y "Ver qué cambió" llevan al historial (§326)', async () => {
    mount(base(), [v3, v2]);
    const aviso = await screen.findByRole('region', { name: 'Cambios desde tu aceptación' });
    expect(within(aviso).getByRole('link', { name: 'Ver qué cambió' })).toHaveAttribute('href', '/company/patrocinios/e1/p1/historial');
    expect(screen.getByRole('link', { name: 'Historial de versiones' })).toHaveAttribute('href', '/company/patrocinios/e1/p1/historial');
  });

  // Visto en Chrome con un acuerdo de antes de §324: aceptado en la v1 y el historial empieza en la v5. La cuenta
  // solo ve lo registrado: tiene que decir "al menos" y avisar que lo anterior no se guardaba.
  test('si el historial empieza después de mi aceptación, dice "al menos" y lo explica', async () => {
    const v5: SponsorshipVersion = { ...v3, version: 5, changes: [v3.changes[0]] };
    mount(base({ version: 5, accepted_versions: { company: 1, ngo: null } }), [v5]);
    const aviso = await screen.findByRole('region', { name: 'Cambios desde tu aceptación' });
    expect(aviso).toHaveTextContent('Cambió al menos 1 punto desde que aceptaste la versión 1.');
    expect(aviso).toHaveTextContent('Los cambios de antes de la versión 5 no se guardaban.');
  });

  test('si el historial empieza justo después de mi aceptación, está completo: sin "al menos"', async () => {
    mount(base(), [v3]);   // acepté la v2 y el historial tiene la v3
    const aviso = await screen.findByRole('region', { name: 'Cambios desde tu aceptación' });
    expect(aviso).toHaveTextContent('Cambiaron 2 puntos desde que aceptaste la versión 2.');
    expect(aviso).not.toHaveTextContent('no se guardaban');
  });

  test('sin cambios registrados pero con historial incompleto, igual avisa que hubo cambios', async () => {
    const v4: SponsorshipVersion = { ...v2, version: 4, changes: [] };
    mount(base({ version: 4, accepted_versions: { company: 1, ngo: null } }), [v4]);
    const aviso = await screen.findByRole('region', { name: 'Cambios desde tu aceptación' });
    expect(aviso).toHaveTextContent('Hubo cambios desde que aceptaste la versión 1.');
  });

  test('un punto agregado después de mi aceptación se marca como nuevo', async () => {
    const v4: SponsorshipVersion = { ...v3, version: 4, changes: [
      { action: 'add', point_id: 'pt2', side: 'ngo', before: null, after: { type: 'outreach', detail: 'Logo en las remeras', amount: null } }] };
    mount(base({ version: 4, accepted_versions: { company: 3, ngo: null } }), [v4, v3]);
    expect(await screen.findByText('Nuevo desde que aceptaste')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Cambios desde tu aceptación' })).toHaveTextContent('Cambió 1 punto desde que aceptaste la versión 3.');
  });

  test('no pide el historial si nunca acepté, si acepté la vigente o si está cerrado', async () => {
    for (const a of [
      base({ accepted_versions: { company: null, ngo: 3 } }),
      base({ accepted: { company: true, ngo: true }, accepted_versions: { company: 3, ngo: 3 } }),
      base({ status: 'rechazado' }),
    ]) {
      const { history, get } = mount(a, [v3, v2]);
      await waitFor(() => expect(get).toHaveBeenCalled());
      await screen.findByRole('region', { name: 'Puntos del acuerdo' });
      expect(history).not.toHaveBeenCalled();
      expect(screen.queryByRole('region', { name: 'Cambios desde tu aceptación' })).not.toBeInTheDocument();
      vi.restoreAllMocks();
      document.body.innerHTML = '';
    }
  });

  test('si después de un cambio el historial falla, se van las marcas viejas (no quedan de otra versión)', async () => {
    const { history } = mount(base(), [v3, v2]);
    expect(await screen.findByText('Cambió desde que aceptaste')).toBeInTheDocument();
    history.mockRejectedValue(new ApiError('Error', 500));
    vi.spyOn(api.sponsorships, 'saveChanges').mockResolvedValue({ agreement: base({ version: 4 }) });
    fireEvent.click(screen.getByRole('button', { name: 'Agregar punto' }));
    fill('Detalle del punto', 'Guantes');
    fireEvent.click(screen.getByRole('button', { name: 'Listo' }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    await waitFor(() => expect(history).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByText(/desde que aceptaste/)).not.toBeInTheDocument());
  });

  test('si el historial falla, la pantalla sigue sin marcas', async () => {
    const { history } = mount(base(), new ApiError('Error', 500));
    await waitFor(() => expect(history).toHaveBeenCalled());
    expect(await screen.findByText('Logo en las remeras')).toBeInTheDocument();
    expect(screen.queryByText(/desde que aceptaste/)).not.toBeInTheDocument();
  });
});

describe('Acuerdo de patrocinio: aceptar y rechazar', () => {
  test('el título lleva a la página del voluntariado', async () => {
    mount();
    const title = await screen.findByRole('link', { name: 'Limpieza del lago' });
    expect(title).toHaveAttribute('href', '/project/p1');
    expect(title).toHaveClass('wrap-anywhere');
  });

  test('la barra dice quién aceptó; "Aceptar" manda la versión vigente', async () => {
    const acc = vi.spyOn(api.sponsorships, 'accept').mockResolvedValue({ agreement: base({ status: 'aceptado', accepted: { company: true, ngo: true } }) });
    mount();
    const barra = await screen.findByRole('region', { name: 'Aceptación' });
    expect(within(barra).getByText('Acme SA: pendiente')).toBeInTheDocument();
    expect(within(barra).getByText('Habías aceptado la versión 2')).toBeInTheDocument();   // §325
    expect(within(barra).getByText('ONG Verde: de acuerdo con esta versión')).toBeInTheDocument();
    fireEvent.click(within(barra).getByRole('button', { name: 'Aceptar' }));
    await waitFor(() => expect(acc).toHaveBeenCalledWith('e1', 'p1', 3));
    expect(await screen.findByText('Acuerdo cerrado: Aceptado')).toBeInTheDocument();
  });

  test('si el acuerdo cambió (409), se ve el mensaje y se recarga', async () => {
    vi.spyOn(api.sponsorships, 'accept').mockRejectedValue(new ApiError('El acuerdo cambió: revisalo de nuevo', 409));
    const { get } = mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Aceptar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('El acuerdo cambió: revisalo de nuevo');
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
  });

  test('ya acepté: no ofrece aceptar de nuevo; rechazar pide confirmación', async () => {
    const rej = vi.spyOn(api.sponsorships, 'reject').mockResolvedValue({ agreement: base({ status: 'rechazado' }) });
    mount(base({ accepted: { company: true, ngo: false }, accepted_versions: { company: 3, ngo: null } }));
    expect(await screen.findByText('Ya aceptaste esta versión')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Aceptar' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Había aceptado/)).not.toBeInTheDocument();   // la ONG nunca aceptó: sin "versión" vacía
    fireEvent.click(screen.getByRole('button', { name: 'Rechazar acuerdo' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Rechazar acuerdo' }));
    await waitFor(() => expect(rej).toHaveBeenCalledWith('e1', 'p1'));
    expect(await screen.findByText('Acuerdo cerrado: Rechazado')).toBeInTheDocument();
  });
});

// Lo mismo que dicen las listas de las dos partes (SponsorshipTurn).
describe('Acuerdo de patrocinio: a quién le toca', () => {
  test.each([
    ['la empresa no la aceptó', base(), 'Te toca aceptar'],
    ['la aceptó la empresa', base({ accepted: { company: true, ngo: false } }), 'Falta que acepte la ONG'],
    ['la aceptó la ONG, y mira la ONG', base({ my_side: 'ngo' }), 'Falta que acepte la empresa'],
    ['nadie la aceptó, y mira la ONG', base({ my_side: 'ngo', accepted: { company: false, ngo: false } }), 'Te toca aceptar'],
  ])('%s', async (_case, agreement, text) => {
    mount(agreement);
    expect(await screen.findByText(/^(Te toca aceptar|Falta que acepte la (ONG|empresa))$/)).toHaveTextContent(text);
  });

  test('cerrado, no le toca a nadie', async () => {
    mount(base({ status: 'aceptado', accepted: { company: true, ngo: true } }));
    expect(await screen.findByText('Acuerdo cerrado: Aceptado')).toBeInTheDocument();
    expect(screen.queryByText(/Te toca aceptar|Falta que acepte/)).not.toBeInTheDocument();
  });
});

// La API no deja aceptar (409), pero sí rechazar, retirar y charlar.
describe('Acuerdo de patrocinio: el voluntariado ya no está activo', () => {
  test.each([['cancelled', 'cancelado'], ['completed', 'finalizado']])('%s: dice que ya no se puede aceptar y no lo ofrece', async (project_status, word) => {
    mount(base({ project_status }));
    const barra = await screen.findByRole('region', { name: 'Aceptación' });
    const why = `El voluntariado está ${word}: ya no se puede aceptar`;
    expect(within(barra).getByText(why)).toBeInTheDocument();
    expect(screen.getAllByText(why)).toHaveLength(2);   // también arriba: en el celular, la barra queda después de los puntos
    expect(screen.queryByText('Te toca aceptar')).not.toBeInTheDocument();
    expect(within(barra).queryByRole('button', { name: 'Aceptar' })).not.toBeInTheDocument();
    expect(within(barra).getByRole('button', { name: 'Rechazar acuerdo' })).toBeEnabled();
    expect(screen.getByRole('textbox', { name: 'Escribir un mensaje' })).toBeInTheDocument();
  });

  test('con cambios desde lo que aceptó, los marca sin pedir que acepte', async () => {
    mount(base({ project_status: 'cancelled' }), [v3]);
    const cambios = await screen.findByRole('region', { name: 'Cambios desde tu aceptación' });
    expect(cambios).toHaveTextContent('Están marcados abajo.');
    expect(cambios).not.toHaveTextContent(/aceptá la versión/);
  });
});

// Con el acuerdo abierto en las dos sesiones, cada una leía lo suyo: "versión 1 · Ya aceptaste" con la versión 2 guardada.
describe('Acuerdo de patrocinio: en vivo', () => {
  const guantes: SponsorshipPoint = { id: 'pt3', side: 'ngo', type: 'supplies', detail: 'Guantes', amount: null, created_at: '', updated_at: '',
    created_by_name: 'Ana', edited_by_name: null, edited_at: null };
  /** La versión 4: la ONG sumó un punto, y nadie la aceptó todavía. */
  const v4 = base({ version: 4, accepted: { company: false, ngo: false }, points: [...base().points, guantes] });

  test('un mensaje de la otra parte aparece solo, y lo que se está escribiendo queda', async () => {
    const { live } = mount();
    await screen.findByText('¿Pueden ser 15 empleados?');
    fill('Escribir un mensaje', 'Sí, podemos');
    live(base({ messages: [...base().messages, { id: 'm2', side: 'ngo', author_name: 'ONG Verde', body: '¿Y el sábado?', created_at: '2026-10-29T11:00:00.000Z' }] }));
    expect(await screen.findByText('¿Y el sábado?')).toBeInTheDocument();
    expect(screen.getByLabelText('Escribir un mensaje')).toHaveValue('Sí, podemos');
    expect(screen.queryByText(/El acuerdo cambió/)).not.toBeInTheDocument();   // es la misma versión
  });

  test('un cambio de la otra parte se ve solo y lo dice; el borrador y el punto a medio editar quedan, y se guardan sobre la versión nueva', async () => {
    const { live } = mount();
    await screen.findByText('Aporte para materiales');
    fireEvent.click(screen.getByRole('button', { name: 'Agregar punto' }));
    fill('Detalle del punto', 'Remeras');
    fireEvent.click(screen.getByRole('button', { name: 'Listo' }));
    fireEvent.click(screen.getByRole('button', { name: 'Editar punto: Aporte para materiales' }));
    fill('Detalle del punto', 'Aporte para mater');
    live(v4);
    expect(await within(lista()).findByText('Guantes')).toBeInTheDocument();
    expect(screen.getByText(/· versión 4/)).toBeInTheDocument();
    expect(await screen.findByRole('status')).toHaveTextContent('El acuerdo cambió: ahora es la versión 4');
    expect(screen.getByLabelText('Detalle del punto')).toHaveValue('Aporte para mater');
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(within(lista()).getByText('Remeras')).toBeInTheDocument();
    const saveChanges = vi.spyOn(api.sponsorships, 'saveChanges').mockResolvedValue({ agreement: base({ version: 5 }) });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    await waitFor(() => expect(saveChanges).toHaveBeenCalledWith('e1', 'p1', 4, [{ action: 'add', type: 'supplies', detail: 'Remeras', amount: undefined }]));
  });

  test('un "Aceptar" que cae justo cuando cambió no cuenta: hay que mirarlo; después, acepta la versión nueva', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    const accept = vi.spyOn(api.sponsorships, 'accept').mockResolvedValue({ agreement: base({ version: 4 }) });
    const { live } = mount();
    await screen.findByText(/versión 3/);
    live(v4);
    await screen.findByText(/· versión 4/);
    now.mockReturnValue(1_000_600);
    fireEvent.click(screen.getByRole('button', { name: 'Aceptar' }));
    expect(screen.getByRole('alert')).toHaveTextContent('El acuerdo cambió: revisalo de nuevo');
    expect(accept).not.toHaveBeenCalled();
    now.mockReturnValue(1_001_500);
    fireEvent.click(screen.getByRole('button', { name: 'Aceptar' }));
    await waitFor(() => expect(accept).toHaveBeenCalledWith('e1', 'p1', 4));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('lo mismo si se entera al tocar "Aceptar" (409): el toque que sigue no acepta la versión que recién aparece', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    const accept = vi.spyOn(api.sponsorships, 'accept').mockRejectedValue(new ApiError('El acuerdo cambió: revisalo de nuevo', 409));
    const { get } = mount();
    await screen.findByText(/versión 3/);
    get.mockResolvedValue({ agreement: v4 });
    fireEvent.click(screen.getByRole('button', { name: 'Aceptar' }));
    await screen.findByText(/· versión 4/);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Aceptar' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Aceptar' }));
    expect(accept).toHaveBeenCalledTimes(1);
    now.mockReturnValue(1_002_000);
    fireEvent.click(screen.getByRole('button', { name: 'Aceptar' }));
    await waitFor(() => expect(accept).toHaveBeenLastCalledWith('e1', 'p1', 4));
  });

  test('después de guardar lo propio se puede aceptar en el momento', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    vi.spyOn(api.sponsorships, 'saveChanges').mockResolvedValue({ agreement: base({ version: 4 }) });
    const accept = vi.spyOn(api.sponsorships, 'accept').mockResolvedValue({ agreement: base({ version: 4 }) });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Borrar punto: Aporte para materiales' }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    await screen.findByText(/· versión 4/);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Aceptar' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Aceptar' }));
    await waitFor(() => expect(accept).toHaveBeenCalledWith('e1', 'p1', 4));
  });

  test('un mensaje nuevo no frena el "Aceptar"', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    const accept = vi.spyOn(api.sponsorships, 'accept').mockResolvedValue({ agreement: base({ accepted: { company: true, ngo: true } }) });
    const { live } = mount();
    await screen.findByText(/versión 3/);
    live(base({ messages: [] }));
    await screen.findByText('Queremos ayudar');
    await waitFor(() => expect(screen.queryByText('¿Pueden ser 15 empleados?')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Aceptar' }));
    await waitFor(() => expect(accept).toHaveBeenCalledWith('e1', 'p1', 3));
  });

  test('si no se puede traer, queda lo que se ve, sin error', async () => {
    const { get, live } = mount();
    await screen.findByText('Aporte para materiales');
    live(new TypeError('Failed to fetch'));
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    await Promise.resolve();
    expect(screen.getByText('Aporte para materiales')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('un pedido que salió antes de aceptar y contesta después no lo deshace en la pantalla', async () => {
    const { get, live } = mount();
    await screen.findByText(/versión 3/);
    let answer!: (before: SponsorshipAgreement) => void;
    live(new Promise(resolve => { answer = resolve; }));
    expect(get).toHaveBeenCalledTimes(2);
    vi.spyOn(api.sponsorships, 'accept').mockResolvedValue({ agreement: base({ accepted: { company: true, ngo: false } }) });
    fireEvent.click(screen.getByRole('button', { name: 'Aceptar' }));
    expect(await screen.findByText('Ya aceptaste esta versión')).toBeInTheDocument();
    await act(async () => { answer(base()); });
    expect(screen.getByText('Ya aceptaste esta versión')).toBeInTheDocument();
  });

  test('un aviso que llega mientras se guarda algo espera a que termine', async () => {
    const { get, live } = mount();
    await screen.findByText(/versión 3/);
    let finish!: (r: { agreement: SponsorshipAgreement }) => void;
    vi.spyOn(api.sponsorships, 'accept').mockReturnValue(new Promise(resolve => { finish = resolve; }));
    fireEvent.click(screen.getByRole('button', { name: 'Aceptar' }));
    live(v4);
    expect(get).toHaveBeenCalledTimes(1);
    await act(async () => { finish({ agreement: base({ accepted: { company: true, ngo: false } }) }); });
    expect(await within(lista()).findByText('Guantes')).toBeInTheDocument();
    expect(get).toHaveBeenCalledTimes(2);
  });

  test('guardar cambios dice qué falta: que la versión nueva la acepten las dos partes', async () => {
    mount();
    await screen.findByText('Aporte para materiales');
    fireEvent.click(screen.getByRole('button', { name: 'Borrar punto: Aporte para materiales' }));
    vi.spyOn(api.sponsorships, 'saveChanges').mockResolvedValue({ agreement: base({ version: 4, points: [], accepted: { company: false, ngo: false } }) });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Guardaste la versión 4. Falta que la acepten las dos partes, vos también.');
  });
});

describe('Acuerdo de patrocinio: "Volver" en la confirmación no hace nada', () => {
  test('no rechaza el acuerdo', async () => {
    const rej = vi.spyOn(api.sponsorships, 'reject');
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Rechazar acuerdo' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Volver' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(rej).not.toHaveBeenCalled();
    expect(within(lista()).getByText('Aporte para materiales')).toBeInTheDocument();
  });
});

describe('Acuerdo de patrocinio: la charla', () => {
  test('muestra el mensaje inicial y los mensajes; enviar manda el texto y limpia el campo', async () => {
    const send = vi.spyOn(api.sponsorships, 'sendMessage').mockResolvedValue({ agreement: base({
      messages: [...base().messages, { id: 'm2', side: 'company', author_name: 'Acme SA', body: 'Dale', created_at: '2026-10-29T10:05:00.000Z' }] }) });
    mount();
    const charla = await screen.findByRole('region', { name: 'Charla' });
    expect(within(charla).getByText('Queremos ayudar')).toBeInTheDocument();
    expect(within(charla).getByText('¿Pueden ser 15 empleados?')).toBeInTheDocument();
    fill('Escribir un mensaje', 'Dale');
    fireEvent.click(within(charla).getByRole('button', { name: 'Enviar' }));
    await waitFor(() => expect(send).toHaveBeenCalledWith('e1', 'p1', 'Dale'));
    expect(await within(charla).findByText('Dale')).toBeInTheDocument();
    expect(screen.getByLabelText('Escribir un mensaje')).toHaveValue('');
  });

  test('un mensaje vacío no se manda', async () => {
    const send = vi.spyOn(api.sponsorships, 'sendMessage');
    mount();
    await screen.findByLabelText('Escribir un mensaje');
    fill('Escribir un mensaje', '   ');
    expect(screen.getByRole('button', { name: 'Enviar' })).toBeDisabled();
    expect(send).not.toHaveBeenCalled();
  });
});

describe('Acuerdo de patrocinio: cerrado y errores', () => {
  test('cerrado: sin formularios ni botones, la charla de solo lectura', async () => {
    mount(base({ status: 'aceptado', accepted: { company: true, ngo: true } }));
    expect(await screen.findByText('Acuerdo cerrado: Aceptado')).toBeInTheDocument();
    for (const name of [/Agregar punto/, /Editar punto/, /Borrar punto/, /Aceptar/, /Rechazar acuerdo/, /Enviar/])
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Escribir un mensaje')).not.toBeInTheDocument();
    expect(screen.getByText('¿Pueden ser 15 empleados?')).toBeInTheDocument();
  });

  // La empresa puede retirar la propuesta mientras está abierta: la ONG tenía la pantalla a la vista, y cada botón contestaba
  // "Acuerdo no encontrado" sin otra salida.
  describe('si la propuesta deja de estar mientras se mira', () => {
    const GONE = new ApiError('Acuerdo no encontrado', 404);
    const theirs = base({ my_side: 'ngo', accepted: { company: true, ngo: false }, accepted_versions: { company: 3, ngo: null } });
    const said = async () => {
      await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Esta propuesta ya no está: puede que Acme SA la haya retirado.'));
      expect(screen.queryByRole('button', { name: 'Aceptar' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Reintentar' })).not.toBeInTheDocument();
    };

    test('con el aviso que sigue, lo dice', async () => {
      const { live } = mount(theirs);
      await screen.findByRole('button', { name: 'Aceptar' });
      live(GONE);
      await said();
    });

    test('y si no, al tocar "Aceptar"', async () => {
      vi.spyOn(api.sponsorships, 'accept').mockRejectedValue(GONE);
      const { get } = mount(theirs);
      fireEvent.click(await screen.findByRole('button', { name: 'Aceptar' }));
      get.mockRejectedValue(GONE);
      await said();
    });

    test('un punto que ya no está no es lo mismo: queda el acuerdo, con el error', async () => {
      vi.spyOn(api.sponsorships, 'saveChanges').mockRejectedValue(new ApiError('Punto no encontrado', 404));
      const { get } = mount();
      fireEvent.click(await screen.findByRole('button', { name: 'Borrar punto: Aporte para materiales' }));
      fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('Punto no encontrado');
      await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
      expect(screen.getByRole('heading', { name: 'Acuerdo de patrocinio' })).toBeInTheDocument();
    });
  });

  test('rechazado, nadie se comprometió a poner plata', async () => {
    mount(base({ status: 'rechazado' }));
    expect(await screen.findByText('Acuerdo cerrado: Rechazado')).toBeInTheDocument();
    expect(screen.queryByText(/Dinero comprometido/)).not.toBeInTheDocument();
  });

  test('404: el error con la salida', async () => {
    mount(new ApiError('Acuerdo no encontrado', 404));
    expect(await screen.findByText('No encontramos este acuerdo')).toBeInTheDocument();
  });
});

// Terminaba en "Acuerdo cerrado: Aceptado" y nada más: ni cómo sigue, ni con quién hablar.
describe('Acuerdo de patrocinio: cómo sigue', () => {
  const closed = base({ status: 'aceptado', accepted: { company: true, ngo: true } });
  const barra = () => screen.getByRole('region', { name: 'Aceptación' });
  const charla = () => screen.getByRole('region', { name: 'Charla' });

  test('al aceptar y cerrarse lo dice, explica cómo sigue y lleva al chat de la otra parte', async () => {
    vi.spyOn(api.sponsorships, 'accept').mockResolvedValue({ agreement: closed });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Aceptar' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Acuerdo cerrado con ONG Verde');
    expect(within(barra()).getByText('Lo que sigue se coordina por mensajes: la app todavía no cobra el patrocinio.')).toBeInTheDocument();
    fireEvent.click(within(barra()).getByRole('link', { name: 'Escribirle a ONG Verde' }));
    expect(screen.getByText('chat /company/messages/u-ong null')).toBeInTheDocument();
  });

  test('la ONG va a su chat, con la empresa', async () => {
    mount({ ...closed, my_side: 'ngo', other_user_id: 'u-emp' });
    expect(await screen.findByRole('link', { name: 'Escribirle a Acme SA' })).toHaveAttribute('href', '/ngo/messages/u-emp');
  });

  test('rechazado: ni una palabra del cobro; la empresa puede volver a proponer, y también se pueden escribir', async () => {
    vi.spyOn(api.sponsorships, 'reject').mockResolvedValue({ agreement: base({ status: 'rechazado' }) });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Rechazar acuerdo' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Rechazar acuerdo' }));
    expect(await screen.findByRole('status')).toHaveTextContent('El acuerdo con ONG Verde quedó rechazado');
    expect(within(barra()).getByText('Podés volver a proponer desde la página del voluntariado, mientras esté activo.')).toBeInTheDocument();
    expect(within(barra()).queryByText(/no cobra/)).not.toBeInTheDocument();
    expect(within(barra()).getByRole('link', { name: 'Escribirle a ONG Verde' })).toBeInTheDocument();
  });

  test('rechazado, a la ONG le dice que la empresa puede volver a proponer', async () => {
    mount({ ...base({ status: 'rechazado' }), my_side: 'ngo', other_user_id: 'u-emp' });
    expect(await screen.findByText('La empresa puede volver a proponer mientras el voluntariado esté activo.')).toBeInTheDocument();
  });

  test('si lo cierra la otra parte mientras se escribe, lo dice y el mensaje queda, para mandarlo por el chat', async () => {
    const { live } = mount();
    await screen.findByLabelText('Escribir un mensaje');
    fill('Escribir un mensaje', 'Nos vemos el sábado ');
    live(closed);
    expect(await screen.findByRole('status')).toHaveTextContent('Acuerdo cerrado con ONG Verde');
    expect(screen.getByLabelText('Escribir un mensaje')).toHaveValue('Nos vemos el sábado ');
    expect(within(charla()).getByText(/El acuerdo se cerró antes de que lo mandaras/)).toBeInTheDocument();
    expect(within(charla()).queryByRole('button', { name: 'Enviar' })).not.toBeInTheDocument();
    fireEvent.click(within(charla()).getByRole('link', { name: 'Mandarlo por mensajes' }));
    expect(screen.getByText('chat /company/messages/u-ong {"draft":"Nos vemos el sábado"}')).toBeInTheDocument();
  });

  // Con el borrador pintado, un acuerdo cerrado mostraba puntos (y plata) que no son parte de lo acordado.
  test('si se cierra con cambios sin guardar, se ve lo acordado y dice qué no entró', async () => {
    const { live } = mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Agregar punto' }));
    fireEvent.change(screen.getByLabelText('Tipo de punto'), { target: { value: 'money' } });
    fill('Detalle del punto', 'Traslados');
    fill('Monto en pesos', '50000');
    fireEvent.click(screen.getByRole('button', { name: 'Listo' }));
    expect(lista()).toHaveTextContent(/Dinero comprometido: \$\s250\.000/);
    fireEvent.click(screen.getByRole('button', { name: 'Editar punto: Aporte para materiales' }));
    fill('Detalle del punto', 'Aporte para pintura');
    live(closed);
    expect(await screen.findByText('Acuerdo cerrado: Aceptado')).toBeInTheDocument();
    expect(within(lista()).getByText('Aporte para materiales')).toBeInTheDocument();
    expect(lista()).toHaveTextContent(/Dinero comprometido: \$\s200\.000/);
    expect(within(lista()).queryByText('Sin guardar')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Detalle del punto')).not.toBeInTheDocument();
    // Nombra lo que escribió la persona: con un link largo, `break-words` no alcanza en esta grilla y agranda la pantalla del celular.
    expect(within(lista()).getByText('El acuerdo se cerró antes de que guardaras tus cambios: no entraron (Traslados, Aporte para pintura).'))
      .toHaveClass('wrap-anywhere');
    const leave = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(leave);
    expect(leave.defaultPrevented).toBe(false);   // ya no hay nada que guardar: salir no pregunta
  });

  test('un punto que se iba a quitar sigue estando en lo acordado', async () => {
    const { live } = mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Borrar punto: Aporte para materiales' }));
    expect(within(lista()).getByText('Se va a quitar')).toBeInTheDocument();
    live(closed);
    expect(await within(lista()).findByText(/no entraron \(quitar Aporte para materiales\)/)).toBeInTheDocument();
    expect(within(lista()).queryByText('Se va a quitar')).not.toBeInTheDocument();
    expect(lista()).toHaveTextContent(/Dinero comprometido: \$\s200\.000/);
  });

  test('si se cerró justo al mandarlo (409), tampoco se pierde: "Escribirle a…" también lo lleva', async () => {
    const { get } = mount();
    await screen.findByLabelText('Escribir un mensaje');
    vi.spyOn(api.sponsorships, 'sendMessage').mockRejectedValue(new ApiError('El acuerdo ya está cerrado: no se puede cambiar', 409));
    get.mockResolvedValue({ agreement: closed });
    fill('Escribir un mensaje', 'Dale');
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    expect(await screen.findByText('Acuerdo cerrado: Aceptado')).toBeInTheDocument();
    expect(screen.getByLabelText('Escribir un mensaje')).toHaveValue('Dale');
    fireEvent.click(screen.getByRole('link', { name: 'Escribirle a ONG Verde' }));
    expect(screen.getByText('chat /company/messages/u-ong {"draft":"Dale"}')).toBeInTheDocument();
  });
});
