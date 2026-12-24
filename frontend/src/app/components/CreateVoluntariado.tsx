// Crear y editar un voluntariado (DESIGN.md → Crear un voluntariado; T8). Cinco pasos con una barra de progreso fina
// en `ink` y el título del paso a 22 px: 1. Lo básico, 2. Cuándo y dónde, 3. Personas, 4. Dinero (opcional) y
// 5. Revisar, con la tarjeta tal como se va a ver en el feed. "Continuar" va fijo abajo y "Atrás" es un botón de texto.
// El alta se guarda como borrador en este navegador mientras se escribe (`volunteering/projectDraft`, sin la foto);
// al editar se puede guardar desde cualquier paso. La lógica del formulario está en `volunteering/projectForm`.
import { useState, useEffect, useRef, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router';
import { ArrowLeft, Plus, X, AlertCircle, Zap, Sprout, MapPin, Laptop, Globe } from 'lucide-react';
import { api, type FeedProject, type ImagePosition, type MoneyUse, type Project, type ProjectInput } from '../../lib/api';
import { useAuth } from '../../lib/AuthContext';
import { useGoBack } from '../../lib/useGoBack';
import { LocationPicker } from './LocationPicker';
import { LoadError, describeLoadError } from './LoadError';
import { ProjectPhotoField } from './ProjectPhotoField';
import { FeedPostCard } from './FeedPostCard';
import { compressImage } from '../../lib/imageCompress';
import { formatDateOnly, formatMoney, userMessage } from '../../lib/format';
import { useToast } from '../ui/UiProvider';
import { Button, IconButton } from '../ui/Button';
import { PROFILE_FIELD } from '../ui/fieldStyles';
import {
  CATEGORIES, EMPTY_FORM, STEP_TITLES, toBody, fromProject, changedFields, validateStep as validate,
  roleError as checkRole, reqError as checkReq, moneyUseError, MAX_MONEY_USES, MAX_SLOTS, totalSlots, type Coords, type Form, type RoleDraft,
} from '../volunteering/projectForm';
import { loadDraft, saveDraft, clearDraft } from '../volunteering/projectDraft';

const LAST = STEP_TITLES.length;
const SUGGESTED_ROLES = ['Coordinador', 'Fotógrafo', 'Logística', 'Comunicación', 'Jardinero'];
const SUGGESTED_REQS  = ['Ropa cómoda', 'Disponibilidad fines de semana', 'Mayor de 18 años', 'Sin experiencia previa'];

const BLOCK = 'bg-surface rounded-xl border border-hairline p-4 flex flex-col gap-4';
const LABEL = 'block text-[15px] font-semibold text-ink mb-1.5';
const HINT = 'text-[13px] text-ink-muted mt-1';
const OPTIONAL = <span className="text-ink-muted font-normal ml-1">(opcional)</span>;
const OPTION = 'p-3 rounded-xl border-[1.5px] text-left transition-colors';
const OPTION_IDLE = 'border-hairline bg-surface hover:border-border-strong';
const CHIP = 'h-8 px-3 rounded-full text-[13px] font-semibold inline-flex items-center gap-1 transition-colors';

const TYPES = [
  { val: 'fugaz', icon: Zap, title: 'Fugaz', desc: 'Evento puntual: limpieza, jornada solidaria, campaña de un fin de semana.',
    chosen: 'border-brand bg-brand-soft', iconChosen: 'bg-brand text-white', titleChosen: 'text-brand-text' },
  { val: 'sostenido', icon: Sprout, title: 'Sostenido', desc: 'Compromiso continuo: tutorías, apoyo semanal, proyecto de largo plazo.',
    chosen: 'border-people bg-people-soft', iconChosen: 'bg-people text-white', titleChosen: 'text-people-text' },
] as const;

const MODALITIES = [
  { val: 'presencial', label: 'Presencial', icon: MapPin, desc: 'En sede física' },
  { val: 'remoto',     label: 'Remoto',     icon: Laptop, desc: '100% online' },
  { val: 'hibrido',    label: 'Híbrido',    icon: Globe,  desc: 'Virtual y presencial' },
] as const;

export function CreateVoluntariado() {
  const navigate = useNavigate();
  // Con :projectId es la edición de un voluntariado ya publicado (§255); sin él, el alta.
  const { projectId } = useParams();
  const editing = !!projectId;
  const goBack = useGoBack(editing ? `/ngo/dashboard/project/${projectId}` : '/ngo/dashboard');
  const { user, account } = useAuth();
  const userId = user?.id ?? null;
  // El borrador se lee una sola vez, antes del primer render, para arrancar con él (y no pisarlo con el vacío).
  const [draft] = useState(() => (!editing && userId ? loadDraft(userId) : null));
  const [restored, setRestored] = useState(!!draft);

  const initialBody = useRef<ProjectInput>({});
  const loaded = useRef<Partial<Project>>({});
  const scrollTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(scrollTimer.current), []);
  const [step, setStep]       = useState(draft?.step ?? 1);
  const [loading, setLoading] = useState(false);
  const [loadingProject, setLoadingProject] = useState(editing);
  const [loadError, setLoadError] = useState<{ message: string; retry: boolean } | null>(null);
  const [errors, setErrors]   = useState<Record<string, string>>({});
  const [form, setForm] = useState<Form>(draft?.form ?? EMPTY_FORM);
  // Lugar en el mapa (opcional). Antes no se mandaba nunca: el mapa ponía el voluntariado en un punto inventado.
  const [coords, setCoords]       = useState<Coords>(draft?.coords ?? null);
  const [roles, setRoles]         = useState<RoleDraft[]>(draft?.roles ?? []);
  const [requirements, setReqs]   = useState<string[]>(draft?.requirements ?? []);
  const [moneyUses, setMoneyUses] = useState<MoneyUse[]>(draft?.moneyUses ?? []);   // §359: a qué se destina el dinero
  // §282: la foto elegida (se sube después de guardar) y la actual, al editar.
  const [photo, setPhoto]               = useState<File | null>(null);
  const [currentImage, setCurrentImage] = useState<string | null>(null);
  const [imagePosition, setImagePosition] = useState<ImagePosition>(draft?.imagePosition ?? 'center');   // encuadre (§297)
  const toast = useToast();

  // Borrador del alta: cada cambio lo guarda (así queda "al salir", también si se cierra la pestaña).
  useEffect(() => {
    if (!editing && userId) saveDraft(userId, { form, roles, requirements, coords, imagePosition, step, moneyUses });
  }, [editing, userId, form, roles, requirements, coords, imagePosition, step, moneyUses]);

  const startOver = () => {
    if (userId) clearDraft(userId);
    setForm(EMPTY_FORM); setRoles([]); setReqs([]); setCoords(null); setImagePosition('center'); setMoneyUses([]);
    setErrors({}); setStep(1); setRestored(false);
  };

  const loadProject = async () => {
    setLoadingProject(true);
    setLoadError(null);
    try {
      const { project } = await api.projects.get(projectId!);
      // El backend igual rechaza el PUT de otra ONG (404); esto evita llenar un formulario que no se va a poder guardar.
      if (project.can_manage === false) {
        setLoadError({ message: 'Solo la organización que lo publicó puede editarlo.', retry: false });
        return;
      }
      const data = fromProject(project);
      setForm(data.form); setRoles(data.roles); setReqs(data.requirements); setCoords(data.coords); setMoneyUses(data.moneyUses);
      setCurrentImage(project.image || null);
      setImagePosition(project.image_position ?? 'center');
      loaded.current = project;
      initialBody.current = {
        ...toBody(data.form, data.roles, data.requirements, data.coords, true, data.moneyUses),
        image_position: project.image_position ?? 'center',
      };
    } catch (e) {
      setLoadError(describeLoadError(e, 'No encontramos este voluntariado'));
    } finally {
      setLoadingProject(false);
    }
  };
  useEffect(() => { if (editing) void loadProject(); }, [projectId]);
  const [newRole, setNewRole]       = useState('');
  const [newReq, setNewReq]         = useState('');
  const [roleError, setRoleError]   = useState('');
  const [reqError, setReqError]     = useState('');

  const set = (k: keyof Form, v: string | boolean) => {
    setForm(f => ({ ...f, [k]: v }));
    setErrors(e => ({ ...e, [k]: '' }));
  };

  const pickModality = (val: Form['modality']) => {
    set('modality', val);
    if (val === 'remoto' && form.location.toLowerCase() !== 'remoto') set('location', 'Remoto');
    else if (val === 'presencial' && form.location.toLowerCase() === 'remoto') set('location', '');
  };

  const addRole = (value?: string) => {
    const val = (value ?? newRole).trim();
    const error = checkRole(val, roles.map(r => r.name));
    if (error) { setRoleError(error); return; }
    setRoles(r => [...r, { name: val, slots: '1' }]); setNewRole(''); setRoleError('');
  };

  const addReq = (value?: string) => {
    const val = (value ?? newReq).trim();
    const error = checkReq(val, requirements);
    if (error === 'duplicate') return;
    if (error) { setReqError(error); return; }
    setReqs(r => [...r, val]); setNewReq(''); setReqError('');
  };

  // Los errores de un paso (volunteering/projectForm, §298).
  const validateStep = (s: number) => validate(s, form, coords, roles);

  const showErrors = (errs: Record<string, string>) => {
    setErrors(errs);
    const firstKey = Object.keys(errs)[0];
    // §292: uno solo pendiente, y se cancela al desmontar (si no, corría con la pantalla ya cerrada).
    clearTimeout(scrollTimer.current);
    scrollTimer.current = setTimeout(() => {
      document.getElementById(`field-${firstKey}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 80);
  };

  const goTo = (s: number) => {
    setErrors({});
    setStep(s);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const next = () => {
    const errs = validateStep(step);
    if (Object.keys(errs).length) { showErrors(errs); return; }
    goTo(Math.min(step + 1, LAST));
  };

  const back = () => goTo(Math.max(step - 1, 1));

  const handleSubmit = async () => {
    // Todos los pasos: con un borrador o al editar se puede llegar acá con algo de antes sin completar.
    for (let s = 1; s < LAST; s++) {
      const errs = validateStep(s);
      if (Object.keys(errs).length) { setStep(s); showErrors(errs); return; }
    }
    const body = { ...toBody(form, roles, requirements, coords, editing, moneyUses), image_position: imagePosition };
    setLoading(true);
    try {
      if (editing) {
        const changes = changedFields(body, initialBody.current);
        if (Object.keys(changes).length > 0) await api.projects.update(projectId!, changes);
        if (await savePhoto(projectId!, 'Los cambios se guardaron')) toast('Cambios guardados');
        navigate(`/ngo/dashboard/project/${projectId}`);
      } else {
        const { project } = await api.projects.create(body);
        if (userId) clearDraft(userId);
        if (await savePhoto(project.id, 'El voluntariado se publicó')) {
          toast(`Publicaste "${body.title}"`, { actionLabel: 'Ver', onAction: () => navigate(`/project/${project.id}`) });
        }
        navigate('/ngo/dashboard');
      }
    } catch (err) { showErrors({ _global: userMessage(err, 'No se pudo guardar. Revisá tu conexión') }); }
    finally { setLoading(false); }
  };

  // §282: la foto va después de guardar (al crear, recién ahí hay id). Si falla, el voluntariado ya quedó guardado:
  // se sigue igual y el aviso lo dice, para que no se vuelva a publicar. Devuelve `false` si ya avisó eso.
  const savePhoto = async (id: string, saved: string): Promise<boolean> => {
    if (!photo) return true;
    try {
      const ready = await compressImage(photo);
      const fd = new FormData();
      fd.append('photo', ready, ready.name);
      await api.projects.uploadPhoto(id, fd);
      return true;
    } catch (e) {
      toast(`${saved}, pero la foto no se pudo subir: ${userMessage(e, 'revisá tu conexión')}. Podés cargarla desde "Editar".`, { kind: 'error' });
      return false;
    }
  };

  const field = (key: string, extra = '') => `${PROFILE_FIELD} ${errors[key] ? '!border-critical' : ''} ${extra}`;
  const err = (key: string) => errors[key]
    ? <p className="text-[13px] text-critical font-semibold mt-1.5 flex items-center gap-1">
        <AlertCircle className="w-3.5 h-3.5 flex-shrink-0" aria-hidden="true" />{errors[key]}
      </p>
    : null;

  // Ajusta el espacio de abajo para que el pie fijo no tape el final del formulario.
  const formRef = useRef<HTMLDivElement>(null);
  const hasFieldErrors = Object.keys(errors).some(k => k !== '_global' && errors[k]);
  useEffect(() => {
    if (formRef.current) formRef.current.style.paddingBottom = `${112 + (hasFieldErrors ? 48 : 0)}px`;
  }, [hasFieldErrors, step]);

  if (loadingProject) return (
    // Esqueleto con la forma del formulario: la barra con el título y el progreso, y los campos (§335).
    <div role="status" aria-label="Cargando voluntariado" className="min-h-screen bg-canvas-soft">
      <div aria-hidden="true">
        <div className="bg-surface border-b border-hairline">
          <div className="max-w-3xl mx-auto w-full px-4 sm:px-6 py-3 flex flex-col gap-3">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 flex-shrink-0 rounded-full skeleton" />
              <div className="flex-1 flex flex-col gap-2"><div className="h-4 w-40 rounded skeleton" /><div className="h-3 w-28 rounded skeleton" /></div>
            </div>
            <div className="h-1 rounded-full skeleton" />
          </div>
        </div>
        <div className="max-w-3xl mx-auto w-full px-4 sm:px-6 py-6 flex flex-col gap-5">
          {[1, 2, 3, 4].map(i => (
            <div key={i} className="flex flex-col gap-2"><div className="h-4 w-32 rounded skeleton" /><div className="h-12 rounded-xl skeleton" /></div>
          ))}
        </div>
      </div>
    </div>
  );
  if (loadError) return (
    <LoadError message={loadError.message} onRetry={loadError.retry ? loadProject : undefined} home="/ngo/dashboard" />
  );

  // Al editar, una categoría vieja que ya no está entre las sugeridas se muestra igual (elegida).
  const categories = form.category && !CATEGORIES.includes(form.category) ? [...CATEGORIES, form.category] : CATEGORIES;
  const title = STEP_TITLES[step - 1];

  return (
    <div className="min-h-screen bg-canvas-soft">
      <header className="bg-surface border-b border-hairline sticky top-0 z-20">
        <div className="max-w-3xl mx-auto w-full px-4 sm:px-6 py-3">
          <div className="flex items-center gap-2">
            <IconButton label="Volver" onClick={step > 1 ? back : goBack} className="-ml-2">
              <ArrowLeft className="w-5 h-5" aria-hidden="true" />
            </IconButton>
            <div className="flex-1 min-w-0">
              <h1 className="text-[17px] font-bold text-ink truncate">{editing ? 'Editar voluntariado' : 'Nuevo voluntariado'}</h1>
              <p className="text-[13px] text-ink-muted">Paso {step} de {LAST}</p>
            </div>
          </div>
          <div role="progressbar" aria-label="Progreso" aria-valuemin={1} aria-valuemax={LAST} aria-valuenow={step}
            aria-valuetext={`Paso ${step} de ${LAST}: ${title}`} className="mt-3 h-1 bg-surface-soft rounded-full overflow-hidden">
            <div className="h-full bg-ink rounded-full transition-[width] duration-300 ease-out" style={{ width: `${(step / LAST) * 100}%` }} />
          </div>
        </div>
      </header>

      <div ref={formRef} className="max-w-3xl mx-auto w-full px-4 sm:px-6 py-6 pb-28 flex flex-col gap-4">
        {restored && (
          <div role="status" className="bg-surface rounded-xl border border-hairline px-4 py-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-[15px] text-ink">Seguís con el borrador que dejaste. <span className="text-ink-muted">La foto no se guarda en el borrador.</span></p>
            <Button variant="text" onClick={startOver}>Empezar de nuevo</Button>
          </div>
        )}

        <h2 className="text-[22px] font-bold text-ink">{title}</h2>

        {step === 1 && (
          <>
            <section aria-label="Tipo" className={BLOCK}>
              <p className={LABEL}>¿Qué tipo de voluntariado es?</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {TYPES.map(({ val, icon: Icon, title: t, desc, chosen, iconChosen, titleChosen }) => {
                  const selected = form.type === val;
                  return (
                    <button key={val} type="button" aria-pressed={selected} onClick={() => set('type', val)} disabled={editing}
                      className={`${OPTION} disabled:cursor-not-allowed ${editing && !selected ? 'opacity-50' : ''} ${selected ? chosen : OPTION_IDLE}`}>
                      <span className={`w-9 h-9 rounded-xl flex items-center justify-center mb-2 ${selected ? iconChosen : 'bg-surface-soft text-ink-soft'}`}>
                        <Icon className="w-4 h-4" aria-hidden="true" />
                      </span>
                      <span className={`block font-bold text-[15px] ${selected ? titleChosen : 'text-ink'}`}>{t}</span>
                      <span className="block text-[13px] text-ink-soft mt-1 leading-relaxed">{desc}</span>
                    </button>
                  );
                })}
              </div>
              {/* Cambiarlo con inscriptos cambiaría el compromiso que aceptaron (una jornada o horas por semana). */}
              {editing && <p className={HINT}>El tipo no se puede cambiar después de publicar.</p>}
            </section>

            <section aria-label="Título y descripción" className={BLOCK}>
              <div id="field-title">
                <label htmlFor="crear-titulo" className={LABEL}>Título del voluntariado</label>
                <input id="crear-titulo" className={field('title')} placeholder="Ej: Jornada de limpieza en el río"
                  aria-label="Título del voluntariado" maxLength={80} value={form.title} onChange={e => set('title', e.target.value)} />
                <p className={HINT}>{form.title.length}/80 caracteres</p>
                {err('title')}
              </div>
              <div id="field-description">
                <label htmlFor="crear-descripcion" className={LABEL}>Descripción corta</label>
                <textarea id="crear-descripcion" className={field('description', 'h-auto py-3 resize-none')} rows={3}
                  placeholder="Contá en pocas palabras qué harán los voluntarios y por qué es importante"
                  aria-label="Descripción corta" maxLength={1000} value={form.description} onChange={e => set('description', e.target.value)} />
                <p className={HINT}>{form.description.length}/1000 caracteres · mínimo 10</p>
                {err('description')}
              </div>
              <div>
                <label htmlFor="crear-descripcion-completa" className={LABEL}>Descripción completa{OPTIONAL}</label>
                <textarea id="crear-descripcion-completa" className={field('full_description', 'h-auto py-3 resize-none')} rows={4}
                  placeholder="Agregá más detalles: qué deben traer, cómo será el día"
                  aria-label="Descripción completa" maxLength={5000} value={form.full_description} onChange={e => set('full_description', e.target.value)} />
              </div>
            </section>

            <section aria-label="Foto" className={BLOCK}>
              <ProjectPhotoField currentUrl={currentImage} file={photo} onChange={setPhoto} position={imagePosition} onPositionChange={setImagePosition} />
            </section>

            <section aria-label="Categoría y modalidad" className={BLOCK}>
              <div>
                <p className={LABEL}>Categoría</p>
                <div className="flex flex-wrap gap-2">
                  {categories.map(c => (
                    <button key={c} type="button" aria-pressed={form.category === c} onClick={() => set('category', c)}
                      className={`${CHIP} ${form.category === c ? 'bg-ink text-on-ink' : 'bg-surface-soft text-ink hover:bg-surface-pressed'}`}>
                      {c}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <p className={LABEL}>Modalidad</p>
                <div className="grid grid-cols-3 gap-2">
                  {MODALITIES.map(({ val, label, icon: Icon, desc }) => {
                    const selected = form.modality === val;
                    return (
                      <button key={val} type="button" aria-pressed={selected} onClick={() => pickModality(val)}
                        className={`${OPTION} px-1.5 sm:px-3 ${selected ? 'border-ink bg-surface-soft' : OPTION_IDLE}`}>
                        {/* En el celular cada botón mide unos 100 px: "Presencial" no entra al lado del ícono. */}
                        <span className="flex flex-col sm:flex-row items-center gap-1 sm:gap-2 text-ink">
                          <Icon className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
                          <span className="text-[13px] sm:text-[15px] font-bold">{label}</span>
                        </span>
                        <span className="text-[13px] text-ink-soft leading-tight hidden sm:block mt-1">{desc}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </section>
          </>
        )}

        {step === 2 && (
          <>
            <section aria-label="Dónde" className={BLOCK}>
              <div id="field-location">
                <label htmlFor="crear-lugar" className={LABEL}>
                  {form.modality === 'remoto' ? 'Plataforma o medio digital' : 'Ubicación'}
                </label>
                <input id="crear-lugar" className={field('location')}
                  placeholder={form.modality === 'remoto' ? 'Ej: Google Meet, Zoom, Slack (o podés dejar Remoto)'
                    : form.modality === 'hibrido' ? 'Ej: Parque Sarmiento y Google Meet' : 'Ej: Parque Sarmiento, Córdoba'}
                  aria-label={form.modality === 'remoto' ? 'Plataforma o medio digital' : 'Ubicación'} value={form.location}
                  onChange={e => set('location', e.target.value)} />
                {form.modality === 'remoto' && <p className={HINT}>Los voluntarios participan 100% en línea.</p>}
                {form.modality === 'hibrido' && <p className={HINT}>Indicá el punto de encuentro y la plataforma.</p>}
                {err('location')}
              </div>
              {form.modality !== 'remoto' && (
                <div id="field-coords">
                  <LocationPicker query={form.location} value={coords} onChange={(c) => { setCoords(c); setErrors(e => ({ ...e, coords: '' })); }} required={form.modality === 'presencial'} />
                  {err('coords')}
                </div>
              )}
            </section>

            <section aria-label="Cuándo" className={BLOCK}>
              {form.type === 'fugaz' ? (
                <div id="field-duration">
                  <label htmlFor="crear-duracion" className={LABEL}>Duración del evento</label>
                  <input id="crear-duracion" className={field('duration')} placeholder="Ej: 1 jornada (4 h), 2 días, sábado de 9 a 13"
                    aria-label="Duración del evento" value={form.duration} onChange={e => set('duration', e.target.value)} />
                  {err('duration')}
                </div>
              ) : (
                <div id="field-hours_per_week">
                  <label htmlFor="crear-horas" className={LABEL}>Horas por semana</label>
                  <input id="crear-horas" className={field('hours_per_week')} type="number" min="1" max="40" placeholder="Ej: 4"
                    aria-label="Horas por semana" value={form.hours_per_week} onChange={e => set('hours_per_week', e.target.value)} />
                  <p className={HINT}>Tiempo estimado que dedica cada voluntario por semana</p>
                  {err('hours_per_week')}
                </div>
              )}

              {/* §315: cuándo es. Todo opcional; con fecha, quien se suma lo puede agregar a su calendario. */}
              <fieldset className="flex flex-col gap-3">
                <legend className={LABEL}>Fechas y horario{OPTIONAL}</legend>
                <p className="text-[13px] text-ink-muted -mt-1">Con una fecha, los voluntarios lo pueden agregar a su calendario. Sin hora, queda como día completo.</p>
                <div className="grid grid-cols-2 gap-3">
                  <DateField id="start_date" label="Fecha de inicio" type="date" form={form} set={set} cls={field} err={err} />
                  <DateField id="end_date" label="Fecha de fin" type="date" form={form} set={set} cls={field} err={err} min={form.start_date || undefined} />
                  <DateField id="start_time" label="Hora de inicio" type="time" form={form} set={set} cls={field} err={err} />
                  <DateField id="end_time" label="Hora de fin" type="time" form={form} set={set} cls={field} err={err} />
                </div>
              </fieldset>
            </section>
          </>
        )}

        {step === 3 && (
          <>
            <section aria-label="Cupos y costo" className={BLOCK}>
              {roles.length > 0 ? (
                // §360: con roles, el total es la suma de los lugares de cada rol (se cargan en "Roles", abajo).
                <div>
                  <p className={LABEL}>Voluntarios necesarios</p>
                  <p className="text-[15px] text-ink"><span className="font-semibold">{totalSlots(roles)}</span> · la suma de los lugares de cada rol</p>
                </div>
              ) : (
                <div id="field-volunteers_needed">
                  <label htmlFor="crear-voluntarios" className={LABEL}>Voluntarios necesarios</label>
                  <input id="crear-voluntarios" className={field('volunteers_needed')} type="number" min="1" placeholder="Ej: 20"
                    aria-label="Voluntarios necesarios" value={form.volunteers_needed} onChange={e => set('volunteers_needed', e.target.value)} />
                  {err('volunteers_needed')}
                </div>
              )}
              <div className="flex items-start gap-3">
                <input id="crear-recibe-completo" type="checkbox" checked={form.accepts_when_full}
                  onChange={e => set('accepts_when_full', e.target.checked)} aria-describedby="crear-recibe-completo-ayuda"
                  className="w-5 h-5 mt-0.5 flex-shrink-0" />
                <div>
                  <label htmlFor="crear-recibe-completo" className="block text-[15px] text-ink cursor-pointer">Recibir postulaciones aunque esté completo</label>
                  <p id="crear-recibe-completo-ayuda" className="text-[13px] text-ink-muted">Quedan pendientes. Para aprobarlas, sumá un cupo desde Postulaciones.</p>
                </div>
              </div>
              <div>
                <label htmlFor="crear-costo" className={LABEL}>Costo por persona{OPTIONAL}</label>
                <input id="crear-costo" className={field('cost_per_person')} type="number" min="0" placeholder="0 = gratis"
                  aria-label="Costo por persona" value={form.cost_per_person} onChange={e => set('cost_per_person', e.target.value)} />
                <p className={HINT}>Lo que pone cada voluntario: transporte, materiales.</p>
              </div>
            </section>

            <ListBlock title="Roles" question="¿Qué tareas específicas necesitás cubrir?" kind="rol"
              suggestions={SUGGESTED_ROLES} items={roles.map(r => r.name)} value={newRole} error={roleError}
              onValue={v => { setNewRole(v); setRoleError(''); }} onAdd={addRole} onRemove={n => setRoles(roles.filter(x => x.name !== n))}
              inputLabel="Rol personalizado" addLabel="Agregar rol" />
            {roles.length > 0 && (
              <RoleSlotsBlock roles={roles} error={errors.role_slots}
                onChange={(i, v) => { setRoles(rs => rs.map((r, j) => (j === i ? { ...r, slots: v } : r))); setErrors(e => ({ ...e, role_slots: '' })); }} />
            )}
            <ListBlock title="Requisitos" question="¿Qué deben saber o tener los voluntarios?" kind="requisito"
              suggestions={SUGGESTED_REQS} items={requirements} value={newReq} error={reqError}
              onValue={v => { setNewReq(v); setReqError(''); }} onAdd={addReq} onRemove={r => setReqs(requirements.filter(x => x !== r))}
              inputLabel="Requisito personalizado" addLabel="Agregar requisito" />
          </>
        )}

        {step === 4 && (
          <section className={BLOCK}>
            <div>
              <label htmlFor="crear-meta" className={LABEL}>Meta de financiamiento{OPTIONAL}</label>
              <input id="crear-meta" className={field('funding_goal')} type="number" min="0" placeholder="0"
                aria-label="Meta de financiamiento" value={form.funding_goal} onChange={e => set('funding_goal', e.target.value)} />
              <p className={HINT}>
                Con una meta, la tarjeta muestra cuánto se juntó y deja donar, si tu ONG tiene Mercado Pago vinculado.
                Sin meta, el voluntariado no pide dinero.
              </p>
            </div>
          </section>
        )}
        {step === 4 && <MoneyUsesBlock uses={moneyUses} onChange={setMoneyUses} />}

        {step === 5 && (
          <Review form={form} roles={roles} requirements={requirements} moneyUses={moneyUses} coords={coords} imagePosition={imagePosition}
            photo={photo} currentImage={currentImage} base={loaded.current} editing={editing}
            ngoName={account?.name ?? user?.name ?? ''} ngoLogo={account?.avatar ?? undefined} />
        )}

        {errors._global && (
          <p id="field-_global" role="alert" className="text-[15px] bg-surface text-critical border border-hairline px-4 py-3 rounded-xl">{errors._global}</p>
        )}
      </div>

      {/* Pie fijo, siempre visible. Usa las medidas de AppShell (app/layout/fixedFooter.test.ts). */}
      <div className="fixed bottom-[calc(56px+env(safe-area-inset-bottom,0px))] md:bottom-0 left-0 md:left-[72px] lg:left-[244px] right-0 z-20 bg-surface border-t border-hairline">
        <div className="max-w-3xl mx-auto w-full px-4 sm:px-6 py-3 flex items-center gap-3">
          {step > 1 && <Button variant="text" onClick={back}>Atrás</Button>}
          {editing && step < LAST && (
            <Button variant="secondary" onClick={handleSubmit} busy={loading} busyLabel="Guardando…" className="h-12 ml-auto">Guardar cambios</Button>
          )}
          {step < LAST ? (
            <Button onClick={next} className={`h-12 rounded-[12px] ${editing ? '' : 'flex-1'}`} block={!editing}>Continuar</Button>
          ) : (
            <Button onClick={handleSubmit} busy={loading} busyLabel={editing ? 'Guardando…' : 'Publicando…'} block className="h-12 rounded-[12px] flex-1">
              {editing ? 'Guardar cambios' : 'Publicar voluntariado'}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

function DateField({ id, label, type, form, set, cls, err, min }: {
  id: 'start_date' | 'end_date' | 'start_time' | 'end_time'; label: string; type: 'date' | 'time'; form: Form;
  set: (k: keyof Form, v: string) => void; cls: (k: string) => string; err: (k: string) => ReactNode; min?: string;
}) {
  return (
    <div id={`field-${id}`}>
      <label htmlFor={`crear-${id}`} className="block text-[13px] font-semibold text-ink-soft mb-1">{label}</label>
      <input id={`crear-${id}`} type={type} className={cls(id)} aria-label={label} min={min}
        value={form[id]} onChange={e => set(id, e.target.value)} />
      {err(id)}
    </div>
  );
}

function ListBlock({ title, question, kind, suggestions, items, value, error, onValue, onAdd, onRemove, inputLabel, addLabel }: {
  title: string; question: string; kind: string; suggestions: string[]; items: string[]; value: string; error: string;
  onValue: (v: string) => void; onAdd: (v?: string) => void; onRemove: (v: string) => void; inputLabel: string; addLabel: string;
}) {
  const left = suggestions.filter(s => !items.includes(s));
  return (
    <section aria-label={title} className={BLOCK}>
      <div>
        <p className={LABEL}>{title}{OPTIONAL}</p>
        <p className="text-[13px] text-ink-muted">{question}</p>
      </div>
      {items.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {items.map(r => (
            <li key={r}>
              <button type="button" onClick={() => onRemove(r)} aria-label={`Quitar ${kind} ${r}`}
                className={`${CHIP} bg-ink text-on-ink pr-2`}>
                {r}<X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {left.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {left.map(r => (
            <button key={r} type="button" onClick={() => onAdd(r)} className={`${CHIP} bg-surface-soft text-ink-soft hover:bg-surface-pressed`}>
              + {r}
            </button>
          ))}
        </div>
      )}
      <div>
        <div className="flex gap-2">
          <input className={`${PROFILE_FIELD} flex-1 ${error ? '!border-critical' : ''}`} placeholder="O escribí uno propio"
            aria-label={inputLabel} value={value} onChange={e => onValue(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); onAdd(); } }} />
          <IconButton label={addLabel} onClick={() => onAdd()} className="!w-12 !h-12 !rounded-[10px] bg-surface-soft hover:bg-surface-pressed">
            <Plus className="w-5 h-5" aria-hidden="true" />
          </IconButton>
        </div>
        {error && <p className="text-[13px] text-critical mt-1.5">{error}</p>}
      </div>
    </section>
  );
}

const SMALL_LABEL = 'block text-[13px] font-semibold text-ink-soft mb-1';

/** Paso 3 (§360): cuántos lugares tiene cada rol. Con roles, el total del voluntariado es la suma. */
function RoleSlotsBlock({ roles, error, onChange }: { roles: RoleDraft[]; error?: string; onChange: (i: number, v: string) => void }) {
  return (
    <section id="field-role_slots" aria-label="Lugares por rol" className={BLOCK}>
      <div>
        <p className={LABEL}>Lugares por rol</p>
        <p className="text-[13px] text-ink-muted">Cuántas personas necesitás en cada rol. Quien se postula puede elegir uno o anotarse donde haga falta.</p>
      </div>
      <ul className="flex flex-col gap-2">
        {roles.map((r, i) => (
          <li key={r.name} className="flex items-center gap-3">
            <label htmlFor={`crear-lugares-${i}`} className="flex-1 min-w-0 text-[15px] text-ink break-words">{r.name}</label>
            <input id={`crear-lugares-${i}`} type="number" min="1" max={MAX_SLOTS} inputMode="numeric"
              aria-label={`Lugares para ${r.name}`} value={r.slots} onChange={e => onChange(i, e.target.value)}
              className={`${PROFILE_FIELD} !w-24 flex-shrink-0 ${error ? '!border-critical' : ''}`} />
          </li>
        ))}
      </ul>
      <p className="text-[13px] font-semibold text-ink-soft">Total: {totalSlots(roles)}</p>
      {error && <p className="text-[13px] text-critical">{error}</p>}
    </section>
  );
}
const moneyTotal = (uses: MoneyUse[]) => uses.reduce((s, u) => s + u.amount, 0);

/** Paso 4 (§359): a qué se destina el dinero. Lista opcional de destinos (concepto + monto), hasta 10. */
function MoneyUsesBlock({ uses, onChange }: { uses: MoneyUse[]; onChange: (uses: MoneyUse[]) => void }) {
  const [concept, setConcept] = useState('');
  const [amount, setAmount] = useState('');
  const [error, setError] = useState('');

  const add = () => {
    const e = moneyUseError(concept, amount, uses);
    if (e) { setError(e); return; }
    onChange([...uses, { concept: concept.trim(), amount: Number(amount) }]);
    setConcept(''); setAmount(''); setError('');
  };
  const onEnter = (e: React.KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); add(); } };

  return (
    <section aria-label="A qué se destina el dinero" className={BLOCK}>
      <div>
        <p className={LABEL}>A qué se destina el dinero{OPTIONAL}</p>
        <p className="text-[13px] text-ink-muted">Contá en qué se usa lo que se junte. Se muestra en la página del voluntariado y al donar.</p>
      </div>
      {uses.length > 0 && (
        <div>
          <ul className="flex flex-col divide-y divide-hairline">
            {uses.map((u, i) => (
              <li key={`${i}-${u.concept}`} className="flex items-center gap-3">
                <span className="flex-1 min-w-0 text-[15px] text-ink break-words">{u.concept}</span>
                <span className="text-[15px] font-semibold text-ink flex-shrink-0">{formatMoney(u.amount)}</span>
                <IconButton label={`Quitar destino ${u.concept}`} onClick={() => onChange(uses.filter((_, j) => j !== i))} className="-mr-2">
                  <X className="w-4 h-4" aria-hidden="true" />
                </IconButton>
              </li>
            ))}
          </ul>
          <p className="text-[13px] font-semibold text-ink-soft mt-1">Total: {formatMoney(moneyTotal(uses))}</p>
        </div>
      )}
      {uses.length < MAX_MONEY_USES ? (
        <div>
          <div className="grid grid-cols-[1fr_8rem] gap-2">
            <div>
              <label htmlFor="crear-destino-concepto" className={SMALL_LABEL}>Concepto</label>
              <input id="crear-destino-concepto" className={`${PROFILE_FIELD} ${error ? '!border-critical' : ''}`} maxLength={80}
                placeholder="Ej: Plantines y herramientas" value={concept} onKeyDown={onEnter}
                onChange={e => { setConcept(e.target.value); setError(''); }} />
            </div>
            <div>
              <label htmlFor="crear-destino-monto" className={SMALL_LABEL}>Monto</label>
              <input id="crear-destino-monto" className={`${PROFILE_FIELD} ${error ? '!border-critical' : ''}`} type="number" min="1"
                inputMode="decimal" placeholder="Ej: 15000" value={amount} onKeyDown={onEnter}
                onChange={e => { setAmount(e.target.value); setError(''); }} />
            </div>
          </div>
          {error && <p className="text-[13px] text-critical mt-1.5">{error}</p>}
          <Button variant="secondary" onClick={add} className="mt-3">
            <Plus className="w-4 h-4" aria-hidden="true" />Agregar destino
          </Button>
        </div>
      ) : (
        <p className={HINT}>Llegaste al máximo de {MAX_MONEY_USES} destinos.</p>
      )}
    </section>
  );
}

/** Paso 5: la tarjeta del feed armada con lo cargado (no se puede tocar) y, debajo, lo que la tarjeta no muestra. */
function Review({ form, roles, requirements, moneyUses, coords, imagePosition, photo, currentImage, base, editing, ngoName, ngoLogo }: {
  form: Form; roles: RoleDraft[]; requirements: string[]; moneyUses: MoneyUse[]; coords: Coords; imagePosition: ImagePosition; photo: File | null;
  currentImage: string | null; base: Partial<Project>; editing: boolean; ngoName: string; ngoLogo?: string;
}) {
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!photo) { setPhotoUrl(null); return; }
    const url = URL.createObjectURL(photo);
    setPhotoUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  const body = toBody(form, roles, requirements, coords, false);
  const preview: FeedProject = {
    current_volunteers: 0, current_funding: 0, followers: 0, ...base,
    ...body,
    id: base.id ?? 'vista-previa', ngo_id: base.ngo_id ?? '', status: 'active',
    volunteers_needed: body.volunteers_needed || 0, roles_needed: roles.map(r => r.name),
    image: photoUrl ?? currentImage ?? undefined, image_position: imagePosition,
    ngo_name: base.ngo_name ?? ngoName, ngo_logo: base.ngo_logo ?? ngoLogo,
  } as FeedProject;

  const when = form.start_date
    ? `${formatDateOnly(form.start_date)}${form.end_date && form.end_date !== form.start_date ? ` al ${formatDateOnly(form.end_date)}` : ''}${form.start_time ? `, ${form.start_time}${form.end_time ? ` a ${form.end_time}` : ''} h` : ''}`
    : 'Sin fecha';
  const goal = Number.parseFloat(form.funding_goal) || 0;
  const cost = Number.parseFloat(form.cost_per_person) || 0;

  return (
    <>
      <section aria-labelledby="crear-vista-previa" className="flex flex-col gap-2">
        <h3 id="crear-vista-previa" className="text-[15px] font-semibold text-ink-soft">Así se va a ver en el feed</h3>
        {/* `inert`: es una vista previa; ni los enlaces ni los botones de la tarjeta hacen nada acá. */}
        <div {...{ inert: '' }} className="max-w-[560px] w-full">
          <FeedPostCard project={preview} />
        </div>
      </section>
      <section aria-label="Resumen" className={BLOCK}>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-[15px]">
          <dt className="text-ink-muted">Dónde</dt>
          <dd className="text-ink">
            {form.modality === 'remoto' ? 'Remoto' : form.location || '—'}
            {form.modality !== 'remoto' && <span className="block text-[13px] text-ink-muted">{coords ? 'Lugar marcado en el mapa' : 'Sin lugar marcado en el mapa'}</span>}
          </dd>
          <dt className="text-ink-muted">Cuándo</dt>
          <dd className="text-ink">{when}</dd>
          <dt className="text-ink-muted">Personas</dt>
          <dd className="text-ink">
            {body.volunteers_needed || '—'} voluntarios · {roles.length} {roles.length === 1 ? 'rol' : 'roles'} · {requirements.length} {requirements.length === 1 ? 'requisito' : 'requisitos'}
          </dd>
          <dt className="text-ink-muted">Costo</dt>
          <dd className="text-ink">{cost > 0 ? `${formatMoney(cost)} por persona` : 'Gratis'}</dd>
          <dt className="text-ink-muted">Meta</dt>
          <dd className="text-ink">{goal > 0 ? formatMoney(goal) : 'Sin meta de dinero'}</dd>
          <dt className="text-ink-muted">Destino del dinero</dt>
          <dd className="text-ink">
            {moneyUses.length > 0
              ? `${moneyUses.length} ${moneyUses.length === 1 ? 'destino' : 'destinos'} · ${formatMoney(moneyTotal(moneyUses))}`
              : 'Sin detallar'}
          </dd>
        </dl>
        {editing && <p className={HINT}>Los cambios se ven en cuanto los guardes.</p>}
      </section>
    </>
  );
}
