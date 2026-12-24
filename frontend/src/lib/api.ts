// src/lib/api.ts
import { recount } from './menuCounts';

export const BASE = import.meta.env.VITE_API_URL || 'http://localhost:3001/api';

export const getToken = () => localStorage.getItem('v_token');
export const setToken = (t: string) => localStorage.setItem('v_token', t);
export const removeToken = () => localStorage.removeItem('v_token');
export const getUser = (): User | null => {
  try { return JSON.parse(localStorage.getItem('v_user') || 'null'); } catch { return null; }
};
export const setUser = (u: User) => localStorage.setItem('v_user', JSON.stringify(u));
export const removeUser = () => localStorage.removeItem('v_user');

/** Error de la API con el código HTTP. AuthContext lo usa para cerrar la sesión SOLO si el token no vale
 *  (401/404) y no ante un 502 de Render "dormido" o un 500 (REVISION F4). Un fallo de red no es ApiError: es
 *  NetworkError. `code`: cuando el backend lo manda, qué error es (para no comparar el texto). */
export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

/** El servidor no contestó: la API dormida, un corte o sin internet. `fetch` lo avisa con un TypeError en inglés
 *  ("Failed to fetch"); este trae el texto para la persona, porque varias pantallas muestran `e.message` tal cual.
 *  Sigue siendo un TypeError: así lo reconocen `userMessage` y `describeLoadError`, que ponen el texto de su pantalla. */
export class NetworkError extends TypeError {
  constructor(cause: unknown) {
    super('No pudimos conectarnos con el servidor. Revisá tu conexión y probá de nuevo.', { cause });
    this.name = 'NetworkError';
  }
}

/** Manda el pedido y convierte el corte de red en NetworkError. En el `try` va solo `fetch`: un TypeError de otro lado
 *  es un error del código. Un pedido abortado a propósito rechaza con AbortError, que no es TypeError, y pasa como está. */
async function send(path: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(`${BASE}${path}`, init);
  } catch (err) {
    throw err instanceof TypeError ? new NetworkError(err) : err;
  }
}

/** Lee el cuerpo como JSON y lanza ApiError si la respuesta no es OK o si no es JSON. Un proxy puede
 *  devolver una página HTML (502/503/504): antes `await res.json()` reventaba y el usuario veía
 *  "Unexpected token '<' ..." (REVISION F5). */
async function readJson<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => undefined);
  if (!res.ok) {
    const fallback = [502, 503, 504].includes(res.status)
      ? 'El servidor no está disponible en este momento. Probá de nuevo en un rato.'
      : 'Error del servidor';
    throw new ApiError(data?.error || fallback, res.status, data?.code);
  }
  if (data === undefined) throw new ApiError('Respuesta inesperada del servidor', res.status);
  return data as T;
}

async function req<T>(path: string, opts: RequestInit = {}): Promise<T> {
  const token = getToken();
  const res = await send(path, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...opts.headers,
    },
  });
  return readJson<T>(res);
}

// Subida multipart (fotos). NO fija Content-Type a propósito: el navegador lo pone él, con el "boundary"
// del multipart. `req()` fuerza application/json, y con eso el servidor nunca vería los archivos.
async function upload<T>(path: string, form: FormData, method: 'POST' | 'PUT' = 'POST'): Promise<T> {
  const token = getToken();
  const res = await send(path, {
    method,
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: form,
  });
  return readJson<T>(res);
}

export const api = {
  auth: {
    register: (b: { name: string; email: string; password: string; role: string }) =>
      req<{ token: string; user: User }>('/auth/register', { method: 'POST', body: JSON.stringify(b) }),
    login: (b: { email: string; password: string }) =>
      req<{ token: string; user: User }>('/auth/login', { method: 'POST', body: JSON.stringify(b) }),
    /** §314: "Continuar con Google". Con cuenta → sesión; sin cuenta → `needs_registration` y va a la pantalla de rol. */
    google: (b: { credential: string }) =>
      req<GoogleLoginResult>('/auth/google', { method: 'POST', body: JSON.stringify(b) }),
    /** §314: crea la cuenta con el rol elegido, con la MISMA credencial de Google (dura una hora). */
    googleRegister: (b: { credential: string; role: string; name: string }) =>
      req<{ token: string; user: User }>('/auth/google/register', { method: 'POST', body: JSON.stringify(b) }),
    // `profile` es la fila del rol; del voluntario solo se lee `has_cv` (§165). Puede ser null.
    // `is_admin` (§317): el mail está en ADMIN_EMAILS. Solo decide si se muestra el panel; la API lo vuelve a controlar.
    // `profile` es la fila de voluntarios, ngos o empresas, con sus columnas en español: acá solo lo que se usa.
    me: () => req<{ user: User; profile?: { has_cv?: boolean; nombre?: string | null; foto_perfil?: string | null } | null; is_admin?: boolean }>('/auth/me'),
    updateMe: (b: { name?: string; bio?: string; location?: string; avatar?: string }) =>
      req<{ user: User }>('/auth/me', { method: 'PUT', body: JSON.stringify(b) }),
    /** §272: cambiar la contraseña (la actual tiene que ser la correcta). */
    changePassword: (current_password: string, new_password: string) =>
      req<{ message: string; token: string }>('/auth/me/password', { method: 'PUT', body: JSON.stringify({ current_password, new_password }) }),
    // Foto de perfil (multipart, campo `photo`): va a users.avatar y, para ONG y empresa, también al logo (§162).
    uploadPhoto: (form: FormData) => upload<{ user: User }>('/auth/me/photo', form, 'PUT'),
    // Borrar la propia cuenta (§177–§178): el pedido manda un email con un link; el link lleva a /cuenta/borrar.
    requestDeletion: () => req<{ sent: boolean }>('/auth/me/delete-request', { method: 'POST' }),
    deleteAccount: (token: string) =>
      req<{ deleted: boolean }>('/auth/delete-account', { method: 'POST', body: JSON.stringify({ token }) }),
    // "¿Olvidaste tu contraseña?" (§275): el pedido responde igual haya o no cuenta; el link del email lleva a /restablecer.
    forgotPassword: (email: string) =>
      req<{ sent: boolean }>('/auth/forgot-password', { method: 'POST', body: JSON.stringify({ email }) }),
    resetPassword: (token: string, new_password: string) =>
      req<{ message: string }>('/auth/reset-password', { method: 'POST', body: JSON.stringify({ token, new_password }) }),
  },
  projects: {
    list: (p?: Record<string, string>) => {
      const qs = p ? '?' + new URLSearchParams(p).toString() : '';
      return req<{ projects: Project[] }>(`/projects${qs}`);
    },
    recommended: (limit = 10) =>
      req<{ recommendations: Project[]; based_on_history: boolean }>(`/projects/recommended?limit=${limit}`),
    get: (id: string) => req<{ project: ProjectDetail }>(`/projects/${id}`),
    create: (b: ProjectInput) =>
      req<{ project: Project }>('/projects', { method: 'POST', body: JSON.stringify(b) }),
    update: (id: string, b: ProjectInput) =>
      req<{ project: Project }>(`/projects/${id}`, { method: 'PUT', body: JSON.stringify(b) }),
    /** §360, "Sumar un cupo" (Postulaciones; dueña o coordinación): +1 al total y, con roles, +1 a `roleId` (obligatorio). */
    addSlot: (id: string, roleId?: string) =>
      req<{ project: ManagedProject }>(`/projects/${id}/slots`, { method: 'POST', body: JSON.stringify(roleId ? { role_id: roleId } : {}) }),
    // La foto del voluntariado (multipart, campo `photo`; §282): solo la ONG dueña. Responde el proyecto con `image`.
    uploadPhoto: (id: string, form: FormData) => upload<{ project: Project }>(`/projects/${id}/photo`, form, 'PUT'),
    delete: (id: string) =>
      req<{ message: string }>(`/projects/${id}`, { method: 'DELETE' }),
    comment: (id: string, comment: string) =>
      req<{ comment: AppComment }>(`/projects/${id}/comments`, { method: 'POST', body: JSON.stringify({ comment }) }),
    rate: (id: string, rating: number, comment?: string) =>
      req<{ message: string }>(`/projects/${id}/ratings`, { method: 'POST', body: JSON.stringify({ rating, comment }) }),
    kpis: {
      list: (projectId: string) => req<{ kpis: KPI[] }>(`/projects/${projectId}/kpis`),
      create: (projectId: string, b: Partial<KPI>) =>
        req<{ kpi: KPI }>(`/projects/${projectId}/kpis`, { method: 'POST', body: JSON.stringify(b) }),
      update: (projectId: string, kpiId: string, b: Partial<KPI>) =>
        req<{ kpi: KPI }>(`/projects/${projectId}/kpis/${kpiId}`, { method: 'PUT', body: JSON.stringify(b) }),
      delete: (projectId: string, kpiId: string) =>
        req<{ message: string }>(`/projects/${projectId}/kpis/${kpiId}`, { method: 'DELETE' }),
    },
  },
  enrollments: {
    /** `phone` (§291): opcional; el backend lo valida (6 a 15 dígitos) y lo guarda solo para esta postulación. */
    /** `role_id` (§360): un rol del voluntariado; sin él (o null), "Donde haga falta". */
    enroll: (project_id: string, extra: { message?: string; phone?: string; role_id?: string | null } = {}) =>
      req<{ enrollment: Enrollment; message: string }>('/enrollments', { method: 'POST', body: JSON.stringify({ project_id, ...extra }) }),
    my: () => req<{ enrollments: EnrollmentWithProject[] }>('/enrollments/my'),
    /** §336: cuántas postulaciones sin responder tiene la ONG de la sesión (el contador de la barra lateral). */
    pendingCount: () => req<{ pending: number }>('/enrollments/pending-count'),
    byProject: (id: string) => req<{ enrollments: EnrollmentWithVolunteer[] }>(`/enrollments/project/${id}`),
    updateStatus: (id: string, status: 'approved' | 'rejected') =>
      recount(req<{ message: string }>(`/enrollments/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) })),
    cancel: (id: string) => req<{ message: string }>(`/enrollments/${id}`, { method: 'DELETE' }),
    logHours: (id: string, horas: number) =>
      req<{ message: string; horas: number }>(`/enrollments/${id}/horas`, { method: 'PATCH', body: JSON.stringify({ horas }) }),
    /** §261: la ONG dueña agenda (POST) o cambia (PATCH: reprogramar, o status cancelled/done) la entrevista. */
    scheduleInterview: (id: string, body: InterviewInput) =>
      req<{ interview: Interview }>(`/enrollments/${id}/entrevista`, { method: 'POST', body: JSON.stringify(body) }),
    updateInterview: (id: string, body: InterviewInput | { status: 'cancelled' | 'done' }) =>
      req<{ interview: Interview }>(`/enrollments/${id}/entrevista`, { method: 'PATCH', body: JSON.stringify(body) }),
    /** §319: todas las postulaciones de la ONG. La dueña sin `ngoId`; un coordinador con el de su ONG. */
    manage: (ngoId?: string) =>
      req<NgoEnrollmentsPage>(`/enrollments/ngo${ngoId ? `?ngo_id=${encodeURIComponent(ngoId)}` : ''}`),
    /** §319: aprobar o rechazar varias (1 a 500), en el orden dado; respeta los cupos de cada voluntariado. */
    bulk: (ids: string[], status: 'approved' | 'rejected') =>
      recount(req<BulkDecision>('/enrollments/bulk', { method: 'POST', body: JSON.stringify({ ids, status }) })),
    /** §360: la ONG asigna, cambia o saca (null) el rol de una postulación pendiente o aprobada. */
    setRole: (id: string, roleId: string | null) =>
      req<{ enrollment: { id: string; role_id: string | null; role_name: string | null } }>(
        `/enrollments/${id}/role`, { method: 'PATCH', body: JSON.stringify({ role_id: roleId }) }),
  },
  ngos: {
    list: () => req<{ ngos: NGO[] }>('/ngos'),
    me: () => req<{ ngo: NGO; projects: Project[]; stats: NGOStats; pending_enrollments: PendingEnrollment[]; funnel?: NGOFunnelCounts }>('/ngos/me'),
    get: (id: string) => req<{ ngo: NGO; projects: Project[] }>(`/ngos/${id}`),
    /** Si está validada y cambia el nombre o el CUIT: 409 `badge_loss` sin guardar, hasta que mande `accept_badge_loss`. */
    update: (b: Partial<NGO> & { accept_badge_loss?: true }) => req<{ ngo: NGO }>('/ngos/me', { method: 'PUT', body: JSON.stringify(b) }),
    // Cuenta de Mercado Pago de la ONG (Marketplace, §216/§218). `connect` devuelve la URL de Mercado Pago; `callback`
    // lo llama la pantalla /ngo/mercadopago/vuelta con lo que trae la URL.
    mercadopago: {
      get: () => req<MpAccountState>('/ngos/me/mercadopago'),
      connect: () => req<{ authorization_url: string }>('/ngos/me/mercadopago/connect', { method: 'POST' }),
      callback: (code: string, state: string) =>
        req<{ account: MpAccount }>('/ngos/me/mercadopago/callback', { method: 'POST', body: JSON.stringify({ code, state }) }),
      disconnect: () => req<{ disconnected: boolean }>('/ngos/me/mercadopago', { method: 'DELETE' }),
    },
    patrocinios: {
      // Solo para verlas: aceptar y rechazar es en el acuerdo (`sponsorships`), con los puntos a la vista.
      list: () => req<{ patrocinios: Patrocinio[] }>('/ngos/me/patrocinios'),
    },
    // Validación de la ONG (§317): `submit` es multipart (cuit, legal_type, statute y registration en PDF). `document`
    // devuelve un link firmado que vence: pedirlo cada vez.
    validation: {
      /** `profile_cuit`: el del perfil, o null. El que se manda tiene que ser el mismo. */
      get: () => req<{ validation: NgoValidation; profile_cuit: string | null }>('/ngos/me/validacion'),
      submit: (form: FormData) => upload<{ validation: NgoValidation }>('/ngos/me/validacion', form),
      document: (doc: ValidationDoc) => req<SignedLink>(`/ngos/me/validacion/documento/${doc}`),
    },
  },
  // Panel de administración (§317): solo los mails de ADMIN_EMAILS (el resto, 403).
  admin: {
    validations: {
      list: (all = false) => req<{ validations: AdminValidation[] }>(`/admin/validaciones${all ? '?status=all' : ''}`),
      document: (id: string, doc: ValidationDoc) =>
        req<SignedLink>(`/admin/validaciones/${encodeURIComponent(id)}/documento/${doc}`),
      /** Aprobar y rechazar van con el envío que se vio (`submitted_at`): si la ONG volvió a enviar, 409. Aprobar va también
       *  con el nombre: la insignia vale para ese. */
      approve: ({ id, submitted_at, ngo_name }: SeenValidation & Pick<AdminValidation, 'ngo_name'>) =>
        req<{ validation: AdminValidation }>(`/admin/validaciones/${encodeURIComponent(id)}/aprobar`, { method: 'POST', body: JSON.stringify({ submitted_at, ngo_name }) }),
      reject: ({ id, submitted_at }: SeenValidation, reason: string) =>
        req<{ validation: AdminValidation }>(`/admin/validaciones/${encodeURIComponent(id)}/rechazar`, { method: 'POST', body: JSON.stringify({ reason, submitted_at }) }),
    },
  },
  empresas: {
    me: () => req<{ empresa: Empresa }>('/empresas/me'),
    get: (id: string) => req<{ empresa: Empresa }>(`/empresas/${id}`),
    update: (b: Partial<Empresa>) => req<{ empresa: Empresa }>('/empresas/me', { method: 'PUT', body: JSON.stringify(b) }),
    dashboard: () => req<CompanyDashboard>('/empresas/me/dashboard'),
    patrocinios: {
      list: () => req<{ patrocinios: Patrocinio[] }>('/empresas/me/patrocinios'),
      /** §329: `points`, los puntos que la empresa propone (van en la misma versión que la propuesta). */
      propose: (project_id: string, mensaje?: string, points?: SponsorshipPointInput[]) =>
        req<{ message: string }>('/empresas/me/patrocinios', { method: 'POST', body: JSON.stringify({ project_id, mensaje, points }) }),
      withdraw: (projectId: string) =>
        req<{ message: string }>(`/empresas/me/patrocinios/${projectId}`, { method: 'DELETE' }),
    },
  },
  // El equipo de la ONG (§294–§296): el dueño invita y gestiona; el voluntario acepta, sale y abre el panel.
  team: {
    members: () => req<{ members: TeamMember[] }>('/equipo/miembros'),
    invite: (email: string, role: TeamRole) =>
      req<{ member: TeamMember }>('/equipo/miembros', { method: 'POST', body: JSON.stringify({ email, role }) }),
    setRole: (id: string, role: TeamRole) =>
      req<{ member: TeamMember }>(`/equipo/miembros/${id}`, { method: 'PATCH', body: JSON.stringify({ role }) }),
    remove: (id: string) => req<{ removed: boolean }>(`/equipo/miembros/${id}`, { method: 'DELETE' }),
    mine: () => req<{ memberships: TeamMembership[] }>('/equipo/mias'),
    accept: (ngoId: string) => recount(req<{ membership: TeamMembership }>(`/equipo/mias/${ngoId}/aceptar`, { method: 'POST' })),
    leave: (ngoId: string) => recount(req<{ removed: boolean }>(`/equipo/mias/${ngoId}`, { method: 'DELETE' })),
    panel: (ngoId: string) => req<TeamPanel>(`/equipo/${ngoId}/panel`),
  },
  // Empleados de la empresa (§355): la empresa invita a cuentas de voluntario; la persona acepta o rechaza.
  employees: {
    list: () => req<{ employees: CompanyEmployee[] }>('/empleados'),
    invite: (email: string, position?: string) =>
      req<{ employee: CompanyEmployee }>('/empleados', { method: 'POST', body: JSON.stringify({ email, position }) }),
    setPosition: (id: string, position: string) =>
      req<{ employee: CompanyEmployee }>(`/empleados/${id}`, { method: 'PATCH', body: JSON.stringify({ position }) }),
    remove: (id: string) => req<{ removed: boolean }>(`/empleados/${id}`, { method: 'DELETE' }),
    mine: () => req<{ employments: CompanyEmployment[] }>('/empleados/mias'),
    accept: (companyId: string) => req<{ employment: CompanyEmployment }>(`/empleados/mias/${companyId}/aceptar`, { method: 'POST' }),
    leave: (companyId: string) => req<{ removed: boolean }>(`/empleados/mias/${companyId}`, { method: 'DELETE' }),
  },
  // El acuerdo de patrocinio (§263–§265): lo usan las dos partes, cada una sobre su lado.
  sponsorships: {
    get: (empresaId: string, projectId: string) =>
      req<{ agreement: SponsorshipAgreement }>(`/patrocinios/${empresaId}/${projectId}`),
    accept: (empresaId: string, projectId: string, version: number) =>
      req<{ agreement: SponsorshipAgreement }>(`/patrocinios/${empresaId}/${projectId}/aceptar`, { method: 'POST', body: JSON.stringify({ version }) }),
    reject: (empresaId: string, projectId: string) =>
      req<{ agreement: SponsorshipAgreement }>(`/patrocinios/${empresaId}/${projectId}/rechazar`, { method: 'POST' }),
    sendMessage: (empresaId: string, projectId: string, body: string) =>
      req<{ agreement: SponsorshipAgreement }>(`/patrocinios/${empresaId}/${projectId}/mensajes`, { method: 'POST', body: JSON.stringify({ body }) }),
    /** §324: las versiones de la más nueva a la más vieja, con sus cambios y quién las aceptó. */
    history: (empresaId: string, projectId: string) =>
      req<{ versions: SponsorshipVersion[] }>(`/patrocinios/${empresaId}/${projectId}/historial`),
    /** §327: el borrador de una parte como UNA versión. `version`: sobre la que se armó (si cambió, 409). */
    saveChanges: (empresaId: string, projectId: string, version: number, changes: SponsorshipChangeInput[]) =>
      req<{ agreement: SponsorshipAgreement }>(`/patrocinios/${empresaId}/${projectId}/cambios`, { method: 'POST', body: JSON.stringify({ version, changes }) }),
  },
  // Donaciones con Mercado Pago (§170–§172). `get` con `paymentId` concilia con Mercado Pago (lo que trae la URL de vuelta).
  donaciones: {
    create: (b: { project_id: string; amount: number }) =>
      req<{ donation_id: string; checkout_url: string }>('/donaciones', { method: 'POST', body: JSON.stringify(b) }),
    get: (id: string, paymentId?: string) =>
      req<{ donation: Donation }>(`/donaciones/${encodeURIComponent(id)}${paymentId ? `?payment_id=${encodeURIComponent(paymentId)}` : ''}`),
  },
  voluntarios: {
    // CV (§165–§166): PDF privado; `link` devuelve un link firmado que vence a los 10 minutos (pedirlo cada vez).
    cv: {
      upload: (form: FormData) => upload<{ has_cv: boolean }>('/voluntarios/me/cv', form, 'PUT'),
      remove: () => req<{ has_cv: boolean }>('/voluntarios/me/cv', { method: 'DELETE' }),
      link: (userId: string) => req<{ url: string; expires_at: string }>(`/voluntarios/${encodeURIComponent(userId)}/cv`),
    },
    habilidades: {
      list: () => req<{ habilidades: VolunteerSkill[] }>('/voluntarios/me/habilidades'),
      update: (habilidades: { habilidad_id: string; nivel?: string }[]) =>
        req<{ habilidades: VolunteerSkill[] }>('/voluntarios/me/habilidades', {
          method: 'PUT', body: JSON.stringify({ habilidades }),
        }),
    },
    getProfile: (userId: string) =>
      req<VolunteerProfileData>(`/voluntarios/${userId}`),
  },
  catalog: {
    habilidades: () => req<{ habilidades: SkillCatalogItem[] }>('/habilidades'),
  },
  // Números de la portada (GET /api/stats, público; §129).
  stats: () => req<PublicStats>('/stats'),
  messages: {
    conversations: () => req<{ conversations: Conversation[] }>('/messages/conversations'),
    thread: (userId: string) => req<{ messages: ChatMessage[]; other: Conversation['user'] }>(`/messages/thread/${userId}`),
    /** `clientId` (un UUID) identifica este envío: si se manda de nuevo con el mismo, la API devuelve el que ya guardó. */
    send: (to: string, body: string, clientId?: string) =>
      req<{ message: ChatMessage }>('/messages', { method: 'POST', body: JSON.stringify({ to, body, client_id: clientId }) }),
    markRead: (userId: string) => req(`/messages/thread/${userId}/read`, { method: 'PATCH' }),
  },
  notifications: {
    list: () => req<{ notifications: AppNotification[]; unread: number }>('/notifications'),
    /** Solo el número, para los contadores: se pide en cada pantalla. */
    unreadCount: () => req<{ unread: number }>('/notifications/unread-count'),
    markAllRead: () => recount(req('/notifications/read-all', { method: 'PATCH' })),
    markRead: (id: string) => recount(req(`/notifications/${id}/read`, { method: 'PATCH' })),
  },
  /** Notificaciones push de un dispositivo (§365). `key` es null si el servidor no las tiene configuradas. */
  push: {
    key: () => req<{ key: string | null }>('/push/key'),
    subscribe: (sub: PushSubscriptionJSON) => req<{ message: string }>('/push/subscriptions', { method: 'POST', body: JSON.stringify(sub) }),
    unsubscribe: (endpoint: string) => req<{ message: string }>('/push/subscriptions', { method: 'DELETE', body: JSON.stringify({ endpoint }) }),
  },
  faqs: {
    list: (categoria?: string) => req<{ faqs: Faq[] }>(`/faqs${categoria ? `?categoria=${categoria}` : ''}`),
    ask: (question: string, categoria?: string) =>
      req<AskFaqResponse>('/faqs/ask', { method: 'POST', body: JSON.stringify({ question, categoria }) }),
  },
  // Momentos: publicaciones con fotos de voluntariados (backend: routes/posts.js, PROJECT_ANALYSIS §43)
  posts: {
    list: (p: PostFilters & { limit?: number; offset?: number } = {}) => {
      const q = new URLSearchParams();
      for (const [k, v] of Object.entries(p)) if (v !== undefined && v !== null && v !== '') q.set(k, String(v));
      const qs = q.toString();
      return req<PostsPage>(`/posts${qs ? `?${qs}` : ''}`);
    },
    get: (id: string) => req<{ post: Post }>(`/posts/${id}`),
    eligibleProjects: () => req<{ projects: EligibleProject[] }>('/posts/eligible-projects'),
    create: (form: FormData) => upload<{ post: Post }>('/posts', form),
    like: (id: string) => req<{ liked: boolean; likes_count: number }>(`/posts/${id}/like`, { method: 'POST' }),
    unlike: (id: string) => req<{ liked: boolean; likes_count: number }>(`/posts/${id}/like`, { method: 'DELETE' }),
    remove: (id: string) => req<{ message: string }>(`/posts/${id}`, { method: 'DELETE' }),
  },

  follows: {
    followNgo: (ngoId: string) =>
      req<{ following: boolean; followers: number; message: string }>(`/follows/ngo/${ngoId}`, { method: 'POST' }),
    unfollowNgo: (ngoId: string) =>
      req<{ following: boolean; followers: number; message: string }>(`/follows/ngo/${ngoId}`, { method: 'DELETE' }),
    myNgos: () => req<{ ngos: NGO[] }>('/follows/ngo'),
    ngoStatus: (ngoId: string) => req<{ following: boolean }>(`/follows/ngo/${ngoId}/status`),

    followProject: (projectId: string) =>
      req<{ following: boolean; followers: number; message: string }>(`/follows/project/${projectId}`, { method: 'POST' }),
    unfollowProject: (projectId: string) =>
      req<{ following: boolean; followers: number; message: string }>(`/follows/project/${projectId}`, { method: 'DELETE' }),
    myProjects: () => req<{ projects: Project[] }>('/follows/project'),
    projectStatus: (projectId: string) => req<{ following: boolean }>(`/follows/project/${projectId}/status`),

    feed: (limit?: number, offset?: number) =>
      req<{ projects: FeedProject[]; total: number }>(`/follows/feed?limit=${limit || 20}&offset=${offset || 0}`),

    followVolunteer: (userId: string) =>
      req<{ following: boolean; followers: number; message: string }>(`/follows/volunteer/${userId}`, { method: 'POST' }),
    unfollowVolunteer: (userId: string) =>
      req<{ following: boolean; followers: number; message: string }>(`/follows/volunteer/${userId}`, { method: 'DELETE' }),
    myFollowing: () => req<{ volunteers: VolunteerPublic[] }>('/follows/volunteer/following'),
    myFollowers: () => req<{ volunteers: VolunteerPublic[] }>('/follows/volunteer/followers'),
    volunteerFollowStatus: (userId: string) => req<{ following: boolean }>(`/follows/volunteer/${userId}/status`),
    volunteerFollowers: (userId: string) => req<{ volunteers: VolunteerPublic[] }>(`/follows/volunteer/${userId}/followers`),
    volunteerFollowing: (userId: string) => req<{ volunteers: VolunteerPublic[] }>(`/follows/volunteer/${userId}/following`),
  },
};

// ── Types ─────────────────────────────────────────────────────────────────
export type UserRole = 'volunteer' | 'ngo' | 'company';

export interface User {
  id: string; name: string; email: string;
  role: UserRole; avatar?: string; bio?: string; location?: string; created_at?: string;
}
/** POST /auth/google (§314): la sesión, o los datos de Google para la pantalla de rol. */
export interface GoogleProfile { email: string; name: string | null; given_name: string | null; family_name: string | null }
export type GoogleLoginResult = { token: string; user: User } | { needs_registration: true; profile: GoogleProfile };
export interface Project extends ProjectSchedule {
  id: string; ngo_id: string; title: string; description: string;
  full_description?: string; image?: string; category: string;
  /** Qué parte de la foto se ve cuando la tarjeta la recorta (§297). Sin dato: al centro. */
  image_position?: ImagePosition;
  location: string; duration?: string; type: 'fugaz' | 'sostenido';
  status: 'active' | 'completed' | 'cancelled'; volunteers_needed: number;
  current_volunteers: number; funding_goal: number; current_funding: number;
  cost_per_person: number; hours_per_week?: number;
  roles_needed: string[]; requirements?: string[];
  /** §360: cada rol con sus lugares y aprobados. Solo GET /projects/:id, el alta y la edición. */
  roles?: ProjectRole[];
  /** §360: "Recibir postulaciones aunque esté completo" (se puede postular con el voluntariado o el rol completos). */
  accepts_when_full?: boolean;
  followers: number; ngo_name?: string; ngo_logo?: string; ngo_followers?: number; created_at?: string;
  latitude?: number | null; longitude?: number | null;
  modality?: 'presencial' | 'remoto' | 'hibrido';
  recommendation_score?: number; recommendation_reasons?: string[];
  avg_rating?: number | null; ratings_count?: number;
  /** §317: la ONG tiene la validación aprobada (insignia azul). Lo traen GET /projects, /projects/:id y /ngos/:id. */
  ngo_verified?: boolean;
  /** §217: la ONG recibe donaciones (su cuenta de Mercado Pago está activa). Lo traen los listados y el detalle. */
  accepts_donations?: boolean;
  /** §359: a qué se destina el dinero. Lo trae solo GET /projects/:id (ProjectDetail); al crear y editar se manda la
   *  lista entera, que reemplaza a la anterior (sin el campo, el PUT no la toca). */
  money_uses?: MoneyUse[];
}
/** Un destino del dinero de un voluntariado (§359): concepto de 2 a 80 caracteres y monto en pesos (> 0). */
export interface MoneyUse { concept: string; amount: number }
/** Un rol del voluntariado (§360): `slots` lugares y `filled` aprobados con ese rol. */
export interface ProjectRole { id: string; name: string; slots: number; filled: number }
/** Lo que mandan el alta y la edición (§360): cada rol como texto (1 lugar) o { name, slots }; con roles, el total es la
 *  suma de sus lugares (volunteers_needed no se mira). */
export type ProjectInput = Omit<Partial<Project>, 'roles_needed' | 'roles'> & {
  roles_needed?: (string | { name: string; slots: number })[];
};
/** Cuándo es el voluntariado (§315): "AAAA-MM-DD" y "HH:MM" (hora de Argentina), o null. Todo opcional. */
export interface ProjectSchedule {
  start_date?: string | null; end_date?: string | null; start_time?: string | null; end_time?: string | null;
}
export interface FeedProject extends Project {
  avg_rating?: number | null;
  ratings_count?: number;
  ratings?: Rating[];
  comments_count?: number;
  recent_comments?: AppComment[];
  my_enrollment_status?: 'pending' | 'approved' | 'rejected' | null;
  follow_source?: 'ngo_follow' | 'project_follow' | 'both';
  follow_label?: string;
}
export interface KPI {
  id: string; project_id: string; nombre: string;
  descripcion?: string; valor?: number;
  tipo_valor: string; unidad?: string; fecha?: string;
  created_at: string;
}

export interface PublicStats {
  active_projects: number; volunteers: number; ngos: number;
}

export interface SkillCatalogItem {
  id: string; nombre: string; descripcion?: string;
}
export interface VolunteerSkill {
  id: string; nombre: string; descripcion?: string;
  nivel: 'basico' | 'intermedio' | 'avanzado';
}

export interface ChatMessage {
  id: string; sender_id: string; receiver_id: string; body: string;
  read: boolean | 0 | 1; created_at: string;
  sender_name?: string; sender_avatar?: string;
}
export interface Conversation {
  /** `verified` (la insignia, T12) solo llega cuando el usuario es una ONG. */
  user: { id: string; name: string; avatar?: string; role: string; verified?: boolean };
  last_message: string; last_at: string | null; last_from_me: boolean; unread: number;
}

/** GET /ngos/me/mercadopago (§216). Nunca trae tokens. `origin: 'manual'` = cargada con el script, sin vencimiento. */
export interface MpAccount {
  mp_user_id: string; status: 'active' | 'needs_reconnect'; origin: 'oauth' | 'manual'; expires_at: string | null;
}
export interface MpAccountState { account: MpAccount | null; oauth_available: boolean }
export interface ProjectDetail extends Project {
  comments: AppComment[]; ratings: Rating[]; kpis: KPI[];
  avg_rating: number; my_enrollment?: Enrollment | null;
  /** true solo si quien pide es la ONG dueña (lo calcula GET /projects/:id). */
  can_manage?: boolean;
  /** §266: las empresas con el acuerdo de patrocinio aceptado (público: sin puntos ni montos). */
  sponsors?: { id: string; name: string; logo: string | null }[];
  /** La propuesta o el acuerdo de la empresa que mira; null para cualquier otro. */
  my_sponsorship?: { company_id: string; status: Patrocinio['estado'] } | null;
  /** §359: a qué se destina el dinero, en el orden que lo cargó la ONG ([] si no cargó nada). */
  money_uses: MoneyUse[];
}
export interface Enrollment {
  id: string; user_id: string; project_id: string;
  status: 'pending' | 'approved' | 'rejected'; message?: string;
  /** Teléfono de contacto que dejó al postularse (§291). Para la ONG, null si la postulación no está pendiente ni aprobada. */
  phone?: string | null;
  hours_logged?: number; created_at: string;
  /** GET /enrollments/my y /enrollments/project/:id (§261): la entrevista programada, si no la última; null si nunca hubo. */
  interview?: Interview | null;
  /** §360: el rol de la postulación (null = "Donde haga falta"). El nombre, en las listas de la ONG y en `my_enrollment`. */
  role_id?: string | null;
  role_name?: string | null;
}
/** Entrevista de la ONG con quien se postuló (§261). `date` es AAAA-MM-DD y `time` HH:MM, hora de Argentina. */
export interface Interview {
  id: string; enrollment_id: string; date: string; time: string;
  link: string | null; place: string | null; note: string | null;
  status: 'scheduled' | 'done' | 'cancelled';
}
/** Lo que manda el formulario de la entrevista (los campos vacíos no se mandan). */
export interface InterviewInput { date: string; time: string; link?: string; place?: string; note?: string }
/** GET /enrollments/my: la inscripción con datos del voluntariado, incluido cuándo es (§315). */
export interface EnrollmentWithProject extends Enrollment, ProjectSchedule {
  title: string; image?: string; category: string; type: string;
  location: string; project_status: string; ngo_name: string; ngo_logo?: string;
  /** La ONG tiene la validación aprobada (T12). */
  ngo_verified?: boolean;
}
/** GET /donaciones/:id (§171). `status` lo decide el backend tras consultar a Mercado Pago. */
export interface Donation {
  id: string; status: 'pending' | 'completed' | 'failed' | 'refunded';
  amount: number; currency: string; project_id: string | null; project_title: string | null;
}
export interface EnrollmentWithVolunteer extends Enrollment {
  volunteer_name: string; volunteer_email: string;
  volunteer_avatar?: string; volunteer_bio?: string;
  /** GET /enrollments/project/:id (§168): true si la ONG puede abrir el CV (inscripción pendiente o aprobada y hay CV). */
  has_cv?: boolean;
  /** Es de quien mira (coordina la ONG y además se postuló): la resuelve otra persona de la ONG. */
  is_mine?: boolean;
}
/** Encuadre de la foto del voluntariado (§297). */
export type ImagePosition = 'top' | 'center' | 'bottom';
/** Equipo de la ONG (§294). Coordinador: postulaciones, CV, entrevistas y horas. Comunicador: Momentos. */
export type TeamRole = 'coordinator' | 'communicator';
export type TeamStatus = 'invited' | 'active';
/** Quién es la persona invitada: se sabe recién cuando acepta. Antes, solo el mail que escribió quien la invitó. */
interface InvitedPerson { user_id?: string; name?: string; avatar?: string | null }
/** GET /equipo/miembros (lo ve el dueño). `id` es el de la membresía. */
export interface TeamMember extends InvitedPerson {
  id: string; email: string; role: TeamRole; status: TeamStatus; created_at: string;
}
/** GET /equipo/mias (lo ve el voluntario): sus invitaciones y equipos. */
export interface TeamMembership {
  ngo_id: string; ngo_name: string; ngo_logo: string | null; role: TeamRole; status: TeamStatus;
}
/** GET /empleados (lo ve la empresa, §355). `participations` y `total_hours` solo si el empleado aceptó. */
export interface CompanyEmployee extends InvitedPerson {
  id: string; email: string; position: string | null; status: TeamStatus; created_at: string;
  participations?: { project_id: string; title: string; ngo_name: string; hours: number }[];
  total_hours?: number;
}
/** GET /empleados/mias (lo ve el voluntario): sus invitaciones y empleos. */
export interface CompanyEmployment {
  company_id: string; company_name: string; company_logo: string | null; position: string | null; status: TeamStatus;
}
/** GET /equipo/:ngoId/panel. `pending_enrollments` solo para el coordinador. */
export interface TeamPanel {
  ngo: { id: string; name: string; logo: string | null };
  role: TeamRole;
  projects: {
    id: string; title: string; status: string; image: string | null;
    volunteers_needed: number; current_volunteers: number; pending: number;
  }[];
  pending_enrollments?: PendingEnrollment[];
}
/** Solicitud pendiente del panel de la ONG (GET /ngos/me): trae además el título del proyecto. */
export interface PendingEnrollment extends EnrollmentWithVolunteer {
  project_title: string;
}
/** GET /enrollments/ngo (§319): una postulación de cualquier estado, con el título del voluntariado. */
export interface NgoEnrollment extends Omit<EnrollmentWithVolunteer, 'status'> {
  status: Enrollment['status'] | 'cancelled';
  project_title: string;
}
/** Un voluntariado en Postulaciones (GET /enrollments/ngo y POST /projects/:id/slots, §360). */
export interface ManagedProject {
  id: string; title: string; status: Project['status']; volunteers_needed: number; current_volunteers: number;
  accepts_when_full: boolean; roles: ProjectRole[];
}
export interface NgoEnrollmentsPage {
  ngo: { id: string; name: string };
  projects: ManagedProject[];
  enrollments: NgoEnrollment[];
  /** Hay más postulaciones que el tope del backend (se ven las más nuevas). */
  truncated: boolean;
}
/** POST /enrollments/bulk (§319). `full`: el voluntariado se llenó y quedó como estaba; `cancelled`: el voluntariado está
 *  cancelado y no se puede aprobar; `stale`: cambió mientras tanto. */
export type BulkOutcome = 'applied' | 'unchanged' | 'full' | 'cancelled' | 'stale' | 'not_found';
export type BulkSummary = Record<BulkOutcome, number>;
export interface BulkDecision { results: { id: string; outcome: BulkOutcome }[]; summary: BulkSummary }
export interface NGO {
  id: string; user_id: string; name: string; logo?: string;
  cover_image?: string; category?: string; description?: string;
  mission?: string; founded?: string; location?: string; followers: number;
  /** §285: datos de transparencia que carga la ONG (públicos; no se verifican). */
  cuit?: string | null; transparency_url?: string | null;
  /** §317: validación aprobada (insignia azul). Solo lo trae GET /ngos/:id. */
  verified?: boolean;
}
/** Validación de la ONG (§317). `none`: nunca la pidió. `outdated`: estaba validada y cambió el nombre o el CUIT.
 *  `reason`: el motivo del rechazo, o qué cambió. */
export type NgoValidationStatus = 'none' | 'pending' | 'approved' | 'rejected' | 'outdated';
export type LegalType = 'civil_association' | 'foundation' | 'cooperative' | 'mutual' | 'other';
export type ValidationDoc = 'statute' | 'registration';
export type NgoValidation =
  | { status: 'none' }
  | { status: Exclude<NgoValidationStatus, 'none'>; cuit: string; legal_type: LegalType; reason: string | null;
      submitted_at: string; reviewed_at: string | null };
/** GET /admin/validaciones: la validación con la ONG. `cuit` es el que mandó; `profile_cuit`, el que tiene en el perfil;
 *  `same_cuit`, las otras ONG ya validadas con el que mandó. */
export type AdminValidation = Extract<NgoValidation, { cuit: string }> &
  { id: string; ngo_id: string; ngo_name: string; profile_cuit: string | null; same_cuit: { id: string; name: string }[] };
type SeenValidation = Pick<AdminValidation, 'id' | 'submitted_at'>;
/** Un link firmado a un PDF privado (CV, documentos de la validación): vence en minutos. */
export interface SignedLink { url: string; expires_at: string }
export interface Empresa {
  id: string; user_id: string; name: string; logo?: string;
  cover_image?: string; category?: string; description?: string;
  mission?: string; industry?: string; location?: string; followers: number;
  /** GET /empresas/:id (§266): los voluntariados que patrocina con el acuerdo aceptado. */
  sponsored_projects?: { id: string; title: string; image: string | null; ngo_name: string }[];
}
export interface Faq {
  id: string; categoria?: string; pregunta: string; respuesta: string;
}
export interface AskFaqResponse {
  matched: boolean;
  best?: Faq;
  alternatives?: Faq[];
  suggestions?: { id: string; pregunta: string }[];
}
/** GET /api/patrocinios/:empresaId/:projectId (§263): el acuerdo, solo para las dos partes. `amount` solo en `money`. */
export interface SponsorshipPoint {
  id: string; side: 'company' | 'ngo'; type: 'money' | 'supplies' | 'volunteers' | 'outreach' | 'other';
  detail: string; amount: number | null; created_at: string; updated_at: string;
  /** §324: quién lo agregó; y, si alguien lo editó (desde §324), quién y cuándo. null si la cuenta ya no existe. */
  created_by_name: string | null; edited_by_name: string | null; edited_at: string | null;
}
/** §327: un cambio del lote de POST …/cambios. `amount` solo en dinero. */
export type SponsorshipChangeInput =
  | ({ action: 'add' } & SponsorshipPointInput)
  | ({ action: 'edit'; point_id: string } & SponsorshipPointInput)
  | { action: 'remove'; point_id: string };
/** §324: un punto como quedó en el historial (antes o después de un cambio). */
export interface SponsorshipPointSnapshot { type: SponsorshipPoint['type']; detail: string; amount: number | null }
export interface SponsorshipChange {
  action: 'add' | 'edit' | 'remove'; point_id: string; side: 'company' | 'ngo';
  before: SponsorshipPointSnapshot | null; after: SponsorshipPointSnapshot | null;
}
/** §324: una versión del acuerdo. `side`/`author_name` null en una versión sin cambios de puntos (la propuesta). */
export interface SponsorshipVersion {
  version: number; side: 'company' | 'ngo' | null; author_name: string | null; created_at: string | null;
  changes: SponsorshipChange[];
  accepted_by: { side: 'company' | 'ngo'; author_name: string | null; accepted_at: string }[];
}
/** Lo que manda el formulario de un punto (`amount` solo en `money`). */
export interface SponsorshipPointInput { type: SponsorshipPoint['type']; detail: string; amount?: number }
export interface SponsorshipAgreement {
  company_id: string; project_id: string; company_name: string; ngo_name: string; project_title: string; project_status: string;
  status: 'propuesto' | 'aceptado' | 'rechazado'; version: number; message: string | null;
  my_side: 'company' | 'ngo'; points: SponsorshipPoint[];
  /** La cuenta de la otra parte, para escribirle por el chat. */
  other_user_id: string;
  /** §264: si cada parte aceptó la versión VIGENTE. */
  accepted: { company: boolean; ngo: boolean };
  /** §324: la última versión que aceptó cada parte, y cuándo aceptó la VIGENTE (null si no la aceptó). */
  accepted_versions: { company: number | null; ngo: number | null };
  accepted_at: { company: string | null; ngo: string | null };
  /** En qué versión arrancó esta propuesta: 1, o la que sigue a la última que la empresa retiró. */
  first_version: number;
  messages: SponsorshipMessage[];
}
export interface SponsorshipMessage { id: string; side: 'company' | 'ngo'; author_name: string; body: string; created_at: string }
export interface Patrocinio {
  empresa_id: string; project_id: string;
  estado: 'propuesto' | 'aceptado' | 'rechazado';
  /** La versión del acuerdo que muestra la lista. */
  version: number;
  /** Si quien mira (la empresa o la ONG) ya aceptó esa versión. */
  my_accepted: boolean;
  mensaje?: string; aporte: number; created_at: string; updated_at: string;
  project_title: string; project_image?: string; project_status?: string;
  // Presentes cuando lo devuelve GET /api/empresas/me/patrocinios (vista empresa)
  ngo_id?: string; ngo_name?: string; ngo_logo?: string;
  // Presentes cuando lo devuelve GET /api/ngos/me/patrocinios (vista ONG)
  empresa_name?: string; empresa_logo?: string; empresa_industry?: string;
  /** Lo que ofrece la empresa: el dinero, sumado, y cuántos puntos más. */
  offer_money?: number; offer_points?: number;
}
// Momentos (publicaciones con fotos). `created_at` es siempre ISO 8601 UTC; `can_delete` lo calcula el
// servidor según quién mira (el autor, o la ONG dueña del proyecto).
export interface PostPhoto { id: string; url: string; thumb_url: string; width: number | null; height: number | null }
export interface Post {
  id: string; caption: string | null; created_at: string;
  /** `verified` (§354): solo si el autor es una ONG; la insignia de ONG validada. */
  author: { id: string; name: string; avatar: string | null; role: 'volunteer' | 'ngo'; verified?: boolean };
  project: { id: string; title: string };
  photos: PostPhoto[]; likes_count: number; liked_by_me: boolean; can_delete: boolean;
}
export interface PostsPage { posts: Post[]; has_more: boolean }
/** Filtros de GET /api/posts. `ngo_id` es el id de la tabla `ngos` (el de `NGO.id`, no el del usuario de la ONG):
 *  trae las publicaciones de los proyectos de esa ONG, sea quien sea el autor. */
export interface PostFilters { project_id?: string; user_id?: string; ngo_id?: string }
export interface EligibleProject { id: string; title: string }

// GET /api/empresas/me/dashboard — KPIs de patrocinio de la empresa (backend: routes/empresas.js).
// `impact` mide el impacto de los PROYECTOS con patrocinio aceptado, no de personas de la empresa.
export interface CompanyDashboardProject {
  /** La empresa: con `project_id`, la dirección del acuerdo. */
  company_id: string;
  project_id: string; title: string; image: string | null; project_status: string;
  volunteers_needed: number; current_volunteers: number;
  ngo_id: string; ngo_name: string; ngo_logo: string | null;
  // Mismos valores que Patrocinio['estado']
  sponsorship_status: Patrocinio['estado'];
  /** Si la empresa ya aceptó la versión vigente del acuerdo. */
  my_accepted: boolean;
  decided_at: string;
  // Horas verificadas y voluntarios aprobados del proyecto (se muestran solo si está aceptado)
  hours_logged: number; volunteers_count: number;
}
export interface CompanyDashboard {
  stats: { sponsored_projects: number; pending_proposals: number; rejected_proposals: number };
  impact: { total_hours: number; volunteers_reached: number };
  projects: CompanyDashboardProject[];
}
export interface NGOStats {
  total_projects: number; active_projects: number;
  completed_projects: number; total_volunteers: number;
  total_funding: number; pending_enrollments: number;
}
/** §284: embudo de postulaciones de todos los voluntariados de la ONG (GET /ngos/me). */
export interface NGOFunnelCounts {
  applications: number; interviewed: number; approved: number; with_hours: number; rejected: number;
}
export interface AppComment {
  id: string; user_id: string; user_name: string;
  user_avatar?: string; comment: string; created_at: string;
  is_participant?: boolean | number;
}
export interface Rating {
  id: string; user_id: string; user_name: string;
  user_avatar?: string | null; // §133: lo mandan el detalle y el feed (null si no tiene foto)
  rating: number; comment?: string; created_at: string;
}
export interface AppNotification {
  id: string; type: string; title: string;
  body?: string; read: boolean; created_at: string;
  /** Los ids de lo que la originó (`project_id`, `follower_id`…). */
  data?: Record<string, unknown> | null;
  /** La ONG de la que habla (por `data.ngo_id` o la de `data.project_id`) y su insignia (T12); sin ONG, no llegan. */
  ngo_name?: string;
  ngo_verified?: boolean;
}

export interface VolunteerPublic {
  user_id: string; name: string; avatar?: string; bio?: string;
  location?: string; nombre?: string; apellido?: string;
  foto_perfil?: string; ubicacion?: string; followers: number;
}

export interface VolunteerProfileVolunteer {
  id: string; name: string; avatar?: string; bio?: string;
  location?: string; nombre?: string; apellido?: string;
  foto_perfil?: string; banner?: string; descripcion?: string;
  followers: number; following_count: number; created_at?: string;
}

export interface VolunteerParticipation {
  enrollment_id: string; status: string; horas_realizadas: number;
  project_id: string; titulo: string; project_image?: string;
  project_status: string; ubicacion: string; tipo: string;
  ngo_name: string; ngo_logo?: string;
  /** §354: la insignia de ONG validada. */
  ngo_verified?: boolean;
}

export interface VolunteerProfileData {
  volunteer: VolunteerProfileVolunteer;
  habilidades: VolunteerSkill[];
  stats: { approved_enrollments: number; total_horas: number };
  participaciones: VolunteerParticipation[];
}

/** Una dirección encontrada por el buscador del alta de voluntariados. */
export interface GeocodeResult { label: string; lat: number; lng: number }

export const GEOCODER_URL = 'https://nominatim.openstreetmap.org/search';
const GEOCODE_ERROR = 'No pudimos buscar la dirección. Marcá el lugar tocando el mapa.';

/** Busca una dirección en Nominatim (OpenStreetMap) para marcarla en el mapa. Es un servicio externo: no pasa por
 *  `req()` (ni BASE ni el token de la sesión, que no se le manda a un tercero). Su política pide como máximo un pedido
 *  por segundo y nada de autocompletar: se llama solo al tocar "Buscar en el mapa" (LocationPicker lo espacia). */
export async function geocodeAddress(q: string): Promise<GeocodeResult[]> {
  const qs = new URLSearchParams({ q: q.trim(), format: 'jsonv2', countrycodes: 'ar', limit: '5', 'accept-language': 'es' });
  let data: unknown;
  try {
    const res = await fetch(`${GEOCODER_URL}?${qs}`);
    if (!res.ok) throw new Error(String(res.status));
    data = await res.json();
  } catch {
    throw new Error(GEOCODE_ERROR);
  }
  if (!Array.isArray(data)) return [];
  return data
    .map((d: { display_name?: string; lat?: string; lon?: string }) =>
      ({ label: String(d.display_name ?? ''), lat: Number(d.lat), lng: Number(d.lon) }))
    .filter(r => Number.isFinite(r.lat) && Number.isFinite(r.lng));
}
