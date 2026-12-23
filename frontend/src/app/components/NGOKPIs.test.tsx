// src/app/components/NGOKPIs.test.tsx
//
// La fecha de un KPI ("YYYY-MM-DD", columna TEXT) se mostraba un día antes en Córdoba: `new Date(fecha)`
// la interpretaba como medianoche UTC (REVISION.md F2). El componente tiene que usar formatDateOnly.
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import type { KPI } from '../../lib/api';

const { navigate } = vi.hoisted(() => ({ navigate: vi.fn() }));
vi.mock('react-router', async () => {
  const actual = await vi.importActual<typeof import('react-router')>('react-router');
  return { ...actual, useParams: () => ({ projectId: 'proj-1' }), useNavigate: () => navigate };
});

vi.mock('../../lib/api', async () => {
  const actual = await vi.importActual<typeof import('../../lib/api')>('../../lib/api');
  return {
    ...actual,
    api: {
      ...actual.api,
      projects: {
        ...actual.api.projects,
        get: vi.fn(),
        kpis: { list: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
      },
    },
  };
});

import { api } from '../../lib/api';
import { NGOKPIs } from './NGOKPIs';
import { UiProvider } from '../ui/UiProvider';

const kpi = {
  id: 'k1', project_id: 'proj-1', nombre: 'Árboles plantados', descripcion: null, valor: 120,
  tipo_valor: 'numero', unidad: 'árboles', fecha: '2026-10-01', created_at: '2026-10-01 12:00:00',
} as unknown as KPI;

describe('<NGOKPIs />: fecha del KPI', () => {
  let prevTZ: string | undefined;
  beforeEach(() => {
    prevTZ = process.env.TZ;
    process.env.TZ = 'America/Argentina/Cordoba';
    vi.mocked(api.projects.get).mockResolvedValue({ project: { title: 'Reforestación Urbana' } } as never);
    vi.mocked(api.projects.kpis.list).mockResolvedValue({ kpis: [kpi] });
  });
  afterEach(() => { if (prevTZ === undefined) delete process.env.TZ; else process.env.TZ = prevTZ; });

  test('"2026-10-01" se muestra como el 1 de octubre, no como el 30 de septiembre', async () => {
    render(<NGOKPIs />);
    await waitFor(() => expect(screen.getAllByText('Árboles plantados').length).toBeGreaterThan(0));
    const expected = new Date(2026, 9, 1).toLocaleDateString('es-AR', { day: '2-digit', month: 'short', year: 'numeric' });
    expect(screen.getByText(expected)).toBeInTheDocument();
    expect(screen.queryByText(/^30 sept/)).not.toBeInTheDocument();
  });
});

// REVISION F3 (decisión del usuario: sacar el tipo "texto"). `kpis.valor` es numérica: un KPI de tipo texto
// ("Alta") se guardaba vacío. El formulario ya no lo ofrece; los que existan se siguen viendo y, al editarlos,
// el formulario arranca en "Número" (el backend ya no acepta "texto", §90).
describe('<NGOKPIs />: sin tipo "texto"', () => {
  const textoKpi = { ...kpi, id: 'k2', nombre: 'Nivel de compromiso', valor: null, tipo_valor: 'texto', fecha: null } as unknown as KPI;
  beforeEach(() => {
    vi.mocked(api.projects.get).mockResolvedValue({ project: { title: 'Reforestación Urbana' } } as never);
    vi.mocked(api.projects.kpis.list).mockResolvedValue({ kpis: [kpi, textoKpi] });
  });

  test('el selector de tipo no ofrece "Texto" y el valor es numérico', async () => {
    render(<NGOKPIs />);
    fireEvent.click(await screen.findByRole('button', { name: /Agregar indicador/ }));
    const tipo = screen.getByRole('combobox', { name: 'Tipo' });
    const opciones = within(tipo).getAllByRole('option').map((o) => o.getAttribute('value'));
    expect(opciones).toEqual(['numero', 'porcentaje', 'booleano']);
    expect(screen.getByLabelText('Valor')).toHaveAttribute('type', 'number');
  });

  test('un KPI de tipo texto que ya existía se sigue mostrando con su etiqueta', async () => {
    render(<NGOKPIs />);
    expect((await screen.findAllByText('Nivel de compromiso')).length).toBeGreaterThan(0);
    expect(screen.getByText('Texto')).toBeInTheDocument();
  });

  test('al editarlo, el formulario arranca en "Número" (no manda un tipo que el servidor rechaza)', async () => {
    render(<NGOKPIs />);
    vi.mocked(api.projects.kpis.update).mockResolvedValue({ kpi: textoKpi } as never);
    fireEvent.click(await screen.findByRole('button', { name: 'Editar indicador Nivel de compromiso' }));
    // Lo que importa es lo que se MANDA: si el estado quedara en 'texto', el <select> igual mostraría la primera
    // opción (no hay <option> 'texto') y se enviaría un tipo que el servidor rechaza.
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    await waitFor(() => expect(api.projects.kpis.update).toHaveBeenCalled());
    expect(vi.mocked(api.projects.kpis.update).mock.calls[0][2]).toMatchObject({ tipo_valor: 'numero' });
  });
});


// TP de Calidad, cobertura del frontend (§210). Criterio de aceptación (escrito antes de los casos):
//  - alta: el nombre es obligatorio; se manda el nombre sin espacios de más, el valor como número y los campos
//    vacíos como `undefined` (no ""); al guardar se cierra el formulario y se recarga la lista; si falla, el error;
//  - con tipo "booleano" el valor se pide como "Logrado (1=Sí, 0=No)";
//  - borrar pide confirmación: si se cancela no se borra, si se confirma desaparece, si falla se avisa;
//  - la cruz cierra el formulario; "Volver" vuelve a la pantalla anterior; si no carga el título, los KPIs se ven igual.
describe('<NGOKPIs />: alta, borrado y navegación', () => {
  const abrirFormulario = async () => {
    render(<NGOKPIs />);
    await screen.findAllByText('Árboles plantados');
    fireEvent.click(screen.getByRole('button', { name: /Agregar indicador/ }));
    return screen.getByLabelText('Nombre').closest('form') as HTMLFormElement;
  };
  let confirmSpy: ReturnType<typeof vi.spyOn>;
  let alertSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    navigate.mockReset();
    vi.mocked(api.projects.get).mockReset().mockResolvedValue({ project: { title: 'Reforestación Urbana' } } as never);
    vi.mocked(api.projects.kpis.list).mockReset().mockResolvedValue({ kpis: [kpi] });
    vi.mocked(api.projects.kpis.create).mockReset().mockResolvedValue({ kpi } as never);
    vi.mocked(api.projects.kpis.delete).mockReset().mockResolvedValue({} as never);
    confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {});
  });
  afterEach(() => { confirmSpy.mockRestore(); alertSpy.mockRestore(); });

  test('alta con todos los campos: manda el cuerpo normalizado, cierra el formulario y recarga', async () => {
    // Arrange
    const form = await abrirFormulario();
    // Act
    fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: '  Familias asistidas  ' } });
    fireEvent.change(screen.getByLabelText('Descripción'), { target: { value: 'Por mes' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Tipo' }), { target: { value: 'porcentaje' } });
    fireEvent.change(screen.getByLabelText('Valor'), { target: { value: '85' } });
    fireEvent.change(screen.getByLabelText('Unidad'), { target: { value: 'familias' } });
    fireEvent.change(screen.getByLabelText('Fecha de medición'), { target: { value: '2026-10-05' } });
    fireEvent.submit(form);
    // Assert
    await waitFor(() => expect(api.projects.kpis.create).toHaveBeenCalledWith('proj-1', {
      nombre: 'Familias asistidas', descripcion: 'Por mes', valor: 85, tipo_valor: 'porcentaje', unidad: 'familias', fecha: '2026-10-05',
    }));
    await waitFor(() => expect(api.projects.kpis.list).toHaveBeenCalledTimes(2));
    expect(screen.queryByLabelText('Nombre')).not.toBeInTheDocument();
  });

  test('alta solo con el nombre: los demás campos van como undefined, no ""', async () => {
    const form = await abrirFormulario();
    fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: 'Voluntarios' } });
    fireEvent.submit(form);
    await waitFor(() => expect(api.projects.kpis.create).toHaveBeenCalledWith('proj-1', {
      nombre: 'Voluntarios', descripcion: undefined, valor: undefined, tipo_valor: 'numero', unidad: undefined, fecha: undefined,
    }));
  });

  test('sin nombre (o solo espacios) no se manda y avisa', async () => {
    const form = await abrirFormulario();
    fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: '   ' } });
    fireEvent.submit(form);
    expect(await screen.findByText('El nombre es obligatorio')).toBeInTheDocument();
    expect(api.projects.kpis.create).not.toHaveBeenCalled();
  });

  test('si el alta falla, muestra el error y el formulario sigue abierto', async () => {
    vi.mocked(api.projects.kpis.create).mockRejectedValue(new Error('No se pudo guardar'));
    const form = await abrirFormulario();
    fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: 'Voluntarios' } });
    fireEvent.submit(form);
    expect(await screen.findByText('No se pudo guardar')).toBeInTheDocument();
    expect(screen.getByLabelText('Nombre')).toHaveValue('Voluntarios');
  });

  test('tipo "booleano": el valor se pide como "Logrado (1=Sí, 0=No)"', async () => {
    await abrirFormulario();
    fireEvent.change(screen.getByRole('combobox', { name: 'Tipo' }), { target: { value: 'booleano' } });
    expect(screen.getByLabelText('Logrado (1=Sí, 0=No)')).toHaveAttribute('placeholder', '1 o 0');
    expect(screen.queryByLabelText('Valor')).not.toBeInTheDocument();
  });

  test('la cruz cierra el formulario y lo vacía', async () => {
    await abrirFormulario();
    fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: 'A medias' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar formulario' }));
    expect(screen.queryByLabelText('Nombre')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Agregar indicador/ }));
    expect(screen.getByLabelText('Nombre')).toHaveValue('');
  });

  // T7 (§339): la pregunta es el diálogo propio (useConfirm) y el error un aviso (useToast); antes eran
  // `confirm()` y `alert()` del navegador.
  const pedirBorrado = async () => {
    render(<UiProvider><NGOKPIs /></UiProvider>);
    fireEvent.click(await screen.findByRole('button', { name: 'Borrar indicador Árboles plantados' }));
    return screen.findByRole('dialog', { name: '¿Borrar el indicador Árboles plantados?' });
  };

  test('borrar: pregunta en un diálogo propio; "Volver" no borra', async () => {
    const d = await pedirBorrado();
    expect(confirmSpy).not.toHaveBeenCalled();
    await waitFor(() => expect(within(d).getByRole('button', { name: 'Volver' })).toHaveFocus());
    fireEvent.click(within(d).getByRole('button', { name: 'Volver' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.projects.kpis.delete).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Borrar indicador Árboles plantados' })).toBeInTheDocument();
  });

  test('borrar: confirmado, se borra y desaparece de la lista', async () => {
    const d = await pedirBorrado();
    fireEvent.click(within(d).getByRole('button', { name: 'Borrar' }));
    await waitFor(() => expect(api.projects.kpis.delete).toHaveBeenCalledWith('proj-1', 'k1'));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Borrar indicador Árboles plantados' })).not.toBeInTheDocument());
  });

  test('borrar: si falla, avisa en la pantalla con el mensaje y el KPI sigue', async () => {
    vi.mocked(api.projects.kpis.delete).mockRejectedValue(new Error('No autorizado'));
    const d = await pedirBorrado();
    fireEvent.click(within(d).getByRole('button', { name: 'Borrar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No autorizado');
    expect(alertSpy).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Borrar indicador Árboles plantados' })).toBeInTheDocument();
  });

  test('borrar sin conexión: el aviso no muestra el error en inglés del navegador', async () => {
    vi.mocked(api.projects.kpis.delete).mockRejectedValue(new TypeError('Failed to fetch'));
    const d = await pedirBorrado();
    fireEvent.click(within(d).getByRole('button', { name: 'Borrar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo borrar. Revisá tu conexión y probá de nuevo.');
  });

  test('la pantalla se llama "Impacto" y lleva el nombre del voluntariado', async () => {
    render(<NGOKPIs />);
    expect(screen.getByRole('heading', { level: 1, name: 'Impacto' })).toBeInTheDocument();
    expect(await screen.findByText('Reforestación Urbana')).toBeInTheDocument();
  });

  // Decisión del 14/11 (§342): la pantalla dice "indicador", no "KPI" (el diálogo de borrar ya lo decía).
  test('en ningún texto ni nombre accesible dice "KPI": con la lista, con el formulario abierto y vacía', async () => {
    const sinKpi = (c: HTMLElement) => {
      expect(c.textContent).not.toMatch(/KPI/);
      for (const el of c.querySelectorAll('[aria-label], [placeholder], [title]')) {
        for (const a of ['aria-label', 'placeholder', 'title']) expect(el.getAttribute(a) ?? '').not.toMatch(/KPI/);
      }
    };
    const { container, unmount } = render(<NGOKPIs />);
    await screen.findByRole('button', { name: 'Borrar indicador Árboles plantados' });
    sinKpi(container);
    fireEvent.click(screen.getByRole('button', { name: 'Agregar indicador' }));
    expect(screen.getByRole('heading', { level: 2, name: 'Nuevo indicador' })).toBeInTheDocument();
    sinKpi(container);
    fireEvent.click(screen.getByRole('button', { name: 'Editar indicador Árboles plantados' }));
    expect(screen.getByRole('heading', { level: 2, name: 'Editar indicador' })).toBeInTheDocument();
    sinKpi(container);
    unmount();

    vi.mocked(api.projects.kpis.list).mockResolvedValue({ kpis: [] });
    const vacia = render(<NGOKPIs />);
    expect(await screen.findByText('Sin indicadores todavía')).toBeInTheDocument();
    sinKpi(vacia.container);
  });

  test('mientras carga muestra un esqueleto, no un spinner', async () => {
    vi.mocked(api.projects.kpis.list).mockReturnValue(new Promise(() => {}));
    const { container } = render(<NGOKPIs />);
    const cargando = screen.getByRole('status', { name: 'Cargando indicadores' });
    expect(cargando.querySelector('.skeleton')).not.toBeNull();
    expect(container.querySelector('.animate-spin')).toBeNull();
  });

  test('arriba van en grande hasta cuatro indicadores numéricos; los de sí/no y texto, no', async () => {
    const k = (id: string, nombre: string, tipo_valor: string) => ({ ...kpi, id, nombre, tipo_valor }) as unknown as KPI;
    vi.mocked(api.projects.kpis.list).mockResolvedValue({ kpis: [
      k('a', 'Uno', 'numero'), k('b', 'Logrado', 'booleano'), k('c', 'Dos', 'porcentaje'), k('d', 'Tres', 'numero'),
      k('e', 'Cuatro', 'numero'), k('f', 'Cinco', 'numero'),
    ] });
    const { container } = render(<NGOKPIs />);
    await screen.findAllByText('Uno');
    expect([...container.querySelectorAll('dt')].map(el => el.textContent)).toEqual(['Uno', 'Dos', 'Tres', 'Cuatro']);
  });

  // A 375 px se leía "1,5 hectár…" y "Plantines que prendier…": es lo que la ONG quiere mostrar.
  test('ni el valor ni el nombre de un indicador, ni el del voluntariado, se cortan', async () => {
    const { container } = render(<NGOKPIs />);
    await screen.findAllByText('120 árboles');
    const [name, value] = [container.querySelector('dt')!, container.querySelector('dd')!];
    for (const text of [name, value]) expect(text).toHaveClass('break-words');
    expect(value).toHaveClass('text-xl', 'lg:text-2xl');
    expect(await screen.findByText('Reforestación Urbana')).toHaveClass('line-clamp-2');
    expect(container.querySelector('.truncate')).toBeNull();
    // El título entra porque en el celular el botón dice solo "Agregar".
    expect(within(screen.getByRole('button', { name: 'Agregar indicador' })).getByText('Agregar')).toHaveClass('sm:hidden');
  });

  test('el valor de cada KPI va en el color del texto, sin verde ni chip de color por tipo', async () => {
    render(<NGOKPIs />);
    const valores = await screen.findAllByText('120 árboles');
    expect(valores.length).toBeGreaterThan(0);
    for (const v of valores) expect(v.className).not.toMatch(/people|brand|emerald|blue|violet/);
    expect(screen.getByText('Número').className).not.toMatch(/bg-/);
  });

  test('el valor va con coma decimal, igual que en la página del voluntariado', async () => {
    vi.mocked(api.projects.kpis.list).mockResolvedValue({ kpis: [{ ...kpi, valor: 1.5, unidad: 'hectáreas' }] });
    render(<NGOKPIs />);
    expect((await screen.findAllByText('1,5 hectáreas')).length).toBe(2);   // arriba en grande y en la lista
  });

  test('"Volver" vuelve a la pantalla anterior o, si se entró por un link, al voluntariado', async () => {
    render(<NGOKPIs />);
    fireEvent.click(screen.getByRole('button', { name: 'Volver' }));
    expect(navigate).toHaveBeenLastCalledWith('/ngo/dashboard/project/proj-1');
    window.history.replaceState({ idx: 1 }, '');
    fireEvent.click(screen.getByRole('button', { name: 'Volver' }));
    expect(navigate).toHaveBeenLastCalledWith(-1);
    window.history.replaceState(null, '');
  });

  test('si no se puede cargar el título del proyecto, los KPIs se ven igual (sin título)', async () => {
    vi.mocked(api.projects.get).mockReset().mockRejectedValue(new Error('caído'));
    render(<NGOKPIs />);
    expect((await screen.findAllByText('Árboles plantados')).length).toBeGreaterThan(0);
    expect(screen.queryByText('Reforestación Urbana')).not.toBeInTheDocument();
  });
});
