// src/routes/projects.js
const express = require('express');
const db = require('../db');
const { requireAuth, optionalAuth, requireRole } = require('../middleware/auth');
const { randomUUID } = require('node:crypto');
const { toMillis } = require('../lib/time');
const { checkText, firstError, clampInt, toStrictInt } = require('../lib/inputs');
const { hasBadWord } = require('../lib/badWords');
const sellerAccounts = require('../lib/sellerAccounts');
const storage = require('../lib/storage');   // por propiedad (storage.deleteImage), para poder reemplazarlo en tests
const { verifiedSql } = require('../lib/ngoValidation');   // §317: la insignia de la ONG
const { SKILL_TO_ROLE, compatibleRoles, scoreProject, rankRecommendations } = require('../lib/recommender');
const { roleSlots, managedProjects, MANAGED_PROJECT_COLS, ENROLLMENT_ROLE_COLS, ENROLLMENT_ROLE_JOIN } = require('../lib/roleSlots');
const { projectAccess, canManageEnrollments } = require('../lib/ngoAccess');

const router = express.Router();

// ── Helpers ───────────────────────────────────────────────────────────────
// En Postgres, `pg` ya entrega las columnas json/jsonb (el json_agg del listado) como array:
// se devuelve tal cual. Antes se le hacía JSON.parse(array), fallaba y quedaba [] (REVISION B2).
const parseJson = (val) => { if (Array.isArray(val)) return val; try { return JSON.parse(val || '[]'); } catch { return []; } };

// Forma de una reseña (interface Rating de frontend/src/lib/api.ts). La usan GET /projects/:id y el feed
// (routes/follows.js): antes cada uno tenía su SELECT y el del feed no traía user_id (REVISION, pendiente de §112).
// Quien la use agrega su propio WHERE / ORDER BY.
// user_avatar: la foto de quien calificó, para las listas de reseñas (§133; null si no tiene).
const RATINGS_SELECT = `SELECT r.id, r.project_id, r.user_id, r.rating, r.comment, r.created_at, u.name AS user_name,
              u.avatar AS user_avatar
       FROM ratings r JOIN users u ON u.id = r.user_id`;

// Campos que algunos endpoints agregan a la fila ANTES de formatear (el feed, routes/follows.js).
const PROJECT_EXTRAS = ['ratings', 'recent_comments', 'comments_count', 'my_enrollment_status', 'follow_source', 'follow_label'];

// Lista blanca: solo estos campos salen por la API (AI_RULES regla 8, REVISION B21). Antes empezaba con
// `...p` y devolvía TODAS las columnas de la fila (titulo, cupos, roles_json…): la próxima columna que se
// agregara a projects habría salido sola por los endpoints públicos. Un campo nuevo para el frontend se
// agrega acá Y en la interface Project de frontend/src/lib/api.ts.
// ── Validación de KPIs (POST y PUT) ─────────────────────────────────────
// Antes: `nombre` faltante en el PUT (NOT NULL), un `nombre` que no era string (`.trim()`) o un tipo fuera de la
// lista (CHECK) daban 500, y valores como `valor: 'mucho'` o un nombre de 1000 caracteres se GUARDABAN
// (PROJECT_ANALYSIS.md §88). El PUT no es parcial (deuda conocida): exige `nombre` igual que el alta.
// 'texto' ya no se acepta al crear ni editar (F3, decisión del usuario, §90): kpis.valor es numérica y un KPI
// de texto se guardaba vacío. El CHECK de la base lo sigue permitiendo para los que ya existían.
const KPI_TIPOS = ['numero', 'porcentaje', 'booleano'];
// 'AAAA-MM-DD' de una fecha que exista (2026-02-30 no). Se compara contra Date.UTC para no depender del huso horario.
function isIsoDate(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [y, m, d] = v.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function validateKpi({ nombre, descripcion, valor, tipo_valor, unidad, fecha }) {
  const err = firstError(
    checkText(nombre, { label: 'El nombre del KPI', max: 120, required: true }),
    checkText(descripcion, { label: 'La descripción', max: 500 }),
    checkText(unidad, { label: 'La unidad', max: 40 }),
  );
  if (err) return err;
  if (tipo_valor !== undefined && tipo_valor !== null && !KPI_TIPOS.includes(tipo_valor)) return 'Tipo de KPI inválido';
  if (valor !== undefined && valor !== null && valor !== '' && !Number.isFinite(Number(valor))) return 'El valor tiene que ser un número';
  // Antes se guardaba cualquier texto (§102). Vacía o ausente = sin fecha.
  if (fecha !== undefined && fecha !== null && fecha !== '' && !isIsoDate(fecha)) return 'La fecha tiene que tener el formato AAAA-MM-DD';
  return null;
}
// null/''/ausente → null; si no, el número (ya validado).
const kpiValor = (valor) => (valor === undefined || valor === null || valor === '' ? null : Number(valor));

// Columnas de un KPI que devuelve la API (todas las de hoy, pero elegidas: regla 8, REVISION B21).
const KPI_COLS = 'id, project_id, nombre, descripcion, valor, tipo_valor, unidad, fecha, created_at';

function fmt(p) {
  const out = {
    id:                 p.id,
    ngo_id:             p.ngo_id,
    status:             p.status,
    created_at:         p.created_at,
    ngo_name:           p.ngo_name,
    // §317: la insignia de la ONG. Solo en las consultas que la piden (si no, no viene: la interfaz no la muestra).
    ...(p.ngo_verified !== undefined ? { ngo_verified: Boolean(p.ngo_verified) } : {}),
    ngo_logo:           p.ngo_logo,
    title:              p.titulo,
    description:        p.descripcion,
    full_description:   p.descripcion_full,
    image:              p.foto_perfil,
    image_position:     POSITION_TO_API[p.foto_posicion] || 'center',   // encuadre de la foto (§297)
    category:           p.category_name || p.categoria || '',
    location:           p.ubicacion,
    modality:           p.modalidad || (p.ubicacion && (p.ubicacion.toLowerCase().includes('remoto') || p.ubicacion.toLowerCase().includes('virtual')) ? 'remoto' : 'presencial'),
    latitude:           p.latitud != null ? Number(p.latitud) : (p.latitude != null ? Number(p.latitude) : null),
    longitude:          p.longitud != null ? Number(p.longitud) : (p.longitude != null ? Number(p.longitude) : null),
    type:               p.tipo,
    volunteers_needed:  p.cupos        || 0,
    current_volunteers: p.cupos_ocupados || 0,
    funding_goal:       p.meta_financiera || 0,
    current_funding:    p.recaudado    || 0,
    cost_per_person:    p.costo        || 0,
    hours_per_week:     p.horas_semanales || null,
    // Cuándo (§315): "AAAA-MM-DD" y "HH:MM" (hora de Argentina), o null.
    start_date:         p.fecha_inicio ?? null,
    end_date:           p.fecha_fin ?? null,
    start_time:         p.hora_inicio ?? null,
    end_time:           p.hora_fin ?? null,
    duration:           p.duracion     || null,
    roles_needed:       parseJson(p.roles_json),
    // §360: cada rol con sus lugares y aprobados. Solo en el detalle, el alta y la edición (las listas no lo piden).
    ...(p.roles_detail ? { roles: p.roles_detail } : {}),
    // §360: "Recibir postulaciones aunque esté completo" (0/1 en SQLite, boolean en Postgres).
    accepts_when_full:  Boolean(p.recibe_si_completo),
    requirements:       parseJson(p.requisitos_json),
    followers:          p.followers != null ? Number(p.followers) : 0,
    ngo_followers:      p.ngo_followers != null ? Number(p.ngo_followers) : 0,
    avg_rating:         p.avg_rating != null && Number(p.avg_rating) > 0 ? Number(Number(p.avg_rating).toFixed(1)) : null,
    ratings_count:      p.ratings_count != null ? Number(p.ratings_count) : 0,
  };
  for (const k of PROJECT_EXTRAS) if (p[k] !== undefined) out[k] = p[k];
  return out;
}

// ── Validación ────────────────────────────────────────────────────────────
const PROJECT_TYPES = ['fugaz', 'sostenido'];
const TYPE_ERROR = 'Tipo inválido: tiene que ser fugaz o sostenido';
const MODALITIES = ['presencial', 'remoto', 'hibrido'];
// Topes (REVISION A3): por encima, Postgres desbordaba el INTEGER (500). Una semana tiene 168 horas.
const MAX_CUPOS = 100000;
const MAX_HORAS_SEMANALES = 168;

// Campos de texto del body (alta y edición): si vienen y no son null, tienen que ser string. Antes un número
// o un objeto reventaba en `.trim()`/`.toLowerCase()` (500) o se guardaba tal cual (REVISION A3).
// Largos máximos (B3; antes no había): el título, 80, lo que anuncia CreateVoluntariado ("n/80 caracteres"). El
// resto no tiene límite en el frontend: descripción 1000, descripción completa 5000, ubicación 150 (la de perfiles),
// duración 100 e imagen 1000 (la de logos y avatares). Solo se mira lo que viene en el body: en el PUT, un valor
// viejo más largo no impide editar otros campos.
const PROJECT_TEXT_FIELDS = [
  ['title', 'El título', 80], ['description', 'La descripción', 1000], ['location', 'La ubicación', 150],
  ['full_description', 'La descripción completa', 5000], ['image', 'La imagen', 1000], ['duration', 'La duración', 100],
];
const projectTextError = (b) => firstError(...PROJECT_TEXT_FIELDS.map(([k, label, max]) => checkText(b[k], { label, max })));

// Encuadre de la foto (§297): en la base en español, en la API en inglés (regla 11).
const POSITION_TO_DB = { top: 'arriba', center: 'centro', bottom: 'abajo' };
const POSITION_TO_API = { arriba: 'top', centro: 'center', abajo: 'bottom' };
/** El encuadre del cuerpo: si no viene, `current`; si viene, de la lista (Object.hasOwn y el tipo: ni 'toString' ni
 *  ['top'] son un encuadre). Devuelve { value } en español o { error }. Lo usan el alta y la edición. */
function parseImagePosition(b, current) {
  if (b.image_position === undefined) return { value: current };
  if (typeof b.image_position === 'string' && Object.hasOwn(POSITION_TO_DB, b.image_position)) return { value: POSITION_TO_DB[b.image_position] };
  return { error: 'image_position tiene que ser top, center o bottom' };
}

// modality y modalidad (alta y edición): si vienen y no están vacías, de la lista. Antes el PUT no lo miraba y un
// objeto daba 500 en SQLite (B3).
const modalityError = (b) => ([b.modality, b.modalidad].some((m) => m != null && m !== '' && !MODALITIES.includes(m))
  ? 'Modalidad inválida: tiene que ser presencial, remoto o hibrido' : null);

// Una coordenada del body: null o '' = sin coordenada; si no, número (o texto numérico) finito en [-lim, lim].
// Antes `parseFloat`: "abc" o {} quedaban null sin aviso y 500 se guardaba (B3).
function parseCoord(value, label, lim) {
  if (value === null || value === '') return { value: null };
  // Number('  ') es 0: un texto en blanco no es una coordenada.
  const n = typeof value === 'number' || (typeof value === 'string' && value.trim() !== '') ? Number(value) : Number.NaN;
  // NaN e ±Infinity no pasan el rango (NaN >= x es false), así que no hace falta Number.isFinite.
  return n >= -lim && n <= lim
    ? { value: n } : { error: `${label} tiene que ser un número entre -${lim} y ${lim}` };
}
const parseLat = (v) => parseCoord(v, 'La latitud', 90);
const parseLng = (v) => parseCoord(v, 'La longitud', 180);

// Un monto del body: null o '' = 0; si no, número finito >= 0 (antes un negativo daba 500 por el CHECK de la
// base y "abc" se guardaba como 0). Lo usan el alta y la edición.
function parseMoney(value, label) {
  if (value === null || value === '') return { value: 0 };
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? { value: n } : { error: `${label} tiene que ser un número mayor o igual a 0` };
}

// ── Cuándo es el voluntariado (§315) ──────────────────────────────────────
// Fecha de inicio y de fin, y hora de inicio y de fin, todas opcionales (decisión del usuario del 9/11). La hora es
// de Argentina. Reglas: la fecha de fin y las horas necesitan una fecha de inicio; la hora de fin, una de inicio; la
// fecha de fin no es anterior a la de inicio; en un mismo día, la hora de fin es posterior a la de inicio.
const SCHEDULE_KEYS = ['start_date', 'end_date', 'start_time', 'end_time'];
const SCHEDULE_COLS = { start_date: 'fecha_inicio', end_date: 'fecha_fin', start_time: 'hora_inicio', end_time: 'hora_fin' };
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

// Lo que viene en el body (null o '' = sin dato) y, en la edición, lo que ya estaba para lo que no viene.
function readSchedule(body, current = null) {
  const out = {};
  for (const k of SCHEDULE_KEYS) {
    const v = body[k];
    if (v === undefined) out[k] = current ? current[SCHEDULE_COLS[k]] ?? null : null;
    else out[k] = v === null || v === '' ? null : v;
  }
  return out;
}

function scheduleError({ start_date: sd, end_date: ed, start_time: st, end_time: et }) {
  if (sd !== null && !isIsoDate(sd)) return 'La fecha de inicio tiene que ser una fecha válida (AAAA-MM-DD)';
  if (ed !== null && !isIsoDate(ed)) return 'La fecha de fin tiene que ser una fecha válida (AAAA-MM-DD)';
  if (st !== null && (typeof st !== 'string' || !TIME_RE.test(st))) return 'La hora de inicio tiene que tener el formato HH:MM';
  if (et !== null && (typeof et !== 'string' || !TIME_RE.test(et))) return 'La hora de fin tiene que tener el formato HH:MM';
  if (ed !== null && sd === null) return 'La fecha de fin necesita una fecha de inicio';
  if (ed !== null && ed < sd) return 'La fecha de fin no puede ser anterior a la de inicio';
  if ((st !== null || et !== null) && sd === null) return 'La hora necesita una fecha de inicio';
  if (et !== null && st === null) return 'La hora de fin necesita una hora de inicio';
  if (et !== null && (ed === null || ed === sd) && et <= st) return 'La hora de fin tiene que ser posterior a la de inicio';
  return null;
}

function validateProject(body) {
  const { title, description, location, tipo, duracion, horas_semanales, volunteers_needed } = body;
  if (!PROJECT_TYPES.includes(tipo))                    return TYPE_ERROR;
  if (!title?.trim() || title.trim().length < 3)        return 'El título debe tener al menos 3 caracteres';
  if (!description?.trim() || description.trim().length < 10) return 'La descripción debe tener al menos 10 caracteres';
  if (!location?.trim())                                return 'La ubicación es obligatoria (podés poner "Remoto")';
  if (tipo === 'fugaz' && !duracion?.trim())            return 'La duración es obligatoria para proyectos fugaces';
  // Cupos y horas: enteros estrictos (toStrictInt; antes parseInt leía 3.7 como 3 y "1e21" como 1, B3).
  if (tipo === 'sostenido') {
    const h = toStrictInt(horas_semanales);
    if (!horas_semanales)                               return 'Las horas semanales deben ser un número positivo';
    if (Number.isNaN(h))                                return 'Las horas semanales tienen que ser un número entero';
    if (h < 1)                                          return 'Las horas semanales deben ser un número positivo';
    if (h > MAX_HORAS_SEMANALES)                        return `Las horas semanales pueden ser hasta ${MAX_HORAS_SEMANALES}`;
  }
  const v = toStrictInt(volunteers_needed);
  if (!volunteers_needed)                               return 'Los cupos deben ser un número positivo';
  if (Number.isNaN(v))                                  return 'Los cupos tienen que ser un número entero';
  if (v < 1)                                            return 'Los cupos deben ser un número positivo';
  if (v > MAX_CUPOS)                                    return `Los cupos pueden ser hasta ${MAX_CUPOS}`;
  return null;
}

// Lista de textos del body (roles_needed, requirements): ausente → []; tiene que ser un array de strings
// con largo entre min y max (los mismos límites que CreateVoluntariado.tsx) y a lo sumo maxItems.
// Devuelve la lista recortada y sin repetidos, o { error }. Antes un string se recorría letra por letra
// y un no-string rompía en .trim() después del INSERT del proyecto (REVISION B5).
function cleanTextList(val, { label, min, max, maxItems }) {
  if (val === undefined || val === null) return { list: [] };
  if (!Array.isArray(val)) return { error: `${label}: tiene que ser una lista` };
  if (val.length > maxItems) return { error: `${label}: máximo ${maxItems}` };
  const list = [];
  for (const item of val) {
    const t = typeof item === 'string' ? item.trim() : null;
    if (t === null || t.length < min || t.length > max)
      return { error: `${label}: cada uno tiene que tener entre ${min} y ${max} caracteres` };
    if (!list.includes(t)) list.push(t);
  }
  return { list };
}

// ── A qué se destina el dinero (§359) ─────────────────────────────────────
// money_uses del body: ausente o null → []; si no, una lista de hasta 10 { concept, amount }, con el concepto de 2 a
// 80 caracteres (recortado) y el monto un número finito > 0 (número o texto de número, como meta y costo en
// parseMoney, pero sin el 0). Los mismos límites que CreateVoluntariado (volunteering/projectForm). Devuelve
// { list: [{ concepto, monto }] } o { error }.
const MAX_MONEY_USES = 10;
const MONEY_USE_CONCEPT = { min: 2, max: 80 };
function parseMoneyUses(val) {
  if (val === undefined || val === null) return { list: [] };
  if (!Array.isArray(val)) return { error: 'A qué se destina el dinero: tiene que ser una lista' };
  if (val.length > MAX_MONEY_USES) return { error: `A qué se destina el dinero: máximo ${MAX_MONEY_USES} destinos` };
  const list = [];
  for (const item of val) {
    const concept = typeof item?.concept === 'string' ? item.concept.trim() : '';
    if (concept.length < MONEY_USE_CONCEPT.min || concept.length > MONEY_USE_CONCEPT.max)
      return { error: `Cada destino del dinero tiene que tener un concepto de entre ${MONEY_USE_CONCEPT.min} y ${MONEY_USE_CONCEPT.max} caracteres` };
    const { amount } = item;
    // Texto vacío o de espacios: Number('') es 0 y no pasa el > 0.
    const n = typeof amount === 'number' || typeof amount === 'string' ? Number(amount) : Number.NaN;
    if (!Number.isFinite(n) || n <= 0)
      return { error: 'El monto de cada destino del dinero tiene que ser un número mayor a 0' };
    list.push({ concepto: concept, monto: n });
  }
  return { list };
}

// Reemplaza los destinos de un proyecto por `list` (dentro de la transacción del alta o de la edición: `q` es tx).
async function saveMoneyUses(q, projectId, list) {
  await q.run('DELETE FROM project_destinos WHERE project_id=$1', [projectId]);
  for (const [orden, d] of list.entries())
    await q.run('INSERT INTO project_destinos (id, project_id, concepto, monto, orden) VALUES ($1,$2,$3,$4,$5)',
      [randomUUID(), projectId, d.concepto, d.monto, orden]);
}

// Los destinos de un proyecto, en el orden en que se cargaron, con los nombres de la API (regla 8: columnas elegidas).
// Number(): en Postgres un REAL llega como número, pero así no depende del tipo de la columna (regla 13).
async function loadMoneyUses(q, projectId) {
  const rows = await q.all('SELECT concepto, monto FROM project_destinos WHERE project_id=$1 ORDER BY orden', [projectId]);
  return rows.map((r) => ({ concept: r.concepto, amount: Number(r.monto) || 0 }));
}
// Roles del body (alta y edición, §360): cada uno un texto (1 lugar) o { name, slots } con `slots` entero entre 1 y
// MAX_CUPOS. Los nombres se validan como antes (cleanTextList: 2 a 40 caracteres, a lo sumo 20); un nombre repetido
// cuenta una vez, con los lugares del primero. Devuelve { list: [{ name, slots }] } o { error }.
function cleanRoleList(val) {
  if (val === undefined || val === null) return { list: [] };
  if (!Array.isArray(val)) return { error: 'Roles: tiene que ser una lista' };
  const items = val.map((r) => (typeof r === 'string' ? { name: r, slots: 1 } : r));
  const names = cleanTextList(items.map((r) => r?.name), { label: 'Roles', min: 2, max: 40, maxItems: 20 });
  if (names.error) return names;
  const list = [];
  for (const r of items) {
    const slots = toStrictInt(r.slots);
    if (!(slots >= 1 && slots <= MAX_CUPOS))
      return { error: `Los lugares de cada rol tienen que ser un número entero entre 1 y ${MAX_CUPOS}` };
    const name = r.name.trim();
    if (!list.some((x) => x.name === name)) list.push({ name, slots });
  }
  return { list };
}
const sumSlots = (list) => list.reduce((s, r) => s + r.slots, 0);

// "Recibir postulaciones aunque esté completo" (§360): si no viene, `current`; si viene, true o false.
function parseAcceptsWhenFull(b, current) {
  if (b.accepts_when_full === undefined) return { value: current };
  if (typeof b.accepts_when_full === 'boolean') return { value: b.accepts_when_full };
  return { error: 'accepts_when_full tiene que ser true o false' };
}
// BOOLEAN como literal (regla 13): better-sqlite3 no acepta un boolean como parámetro.
const boolSql = (v) => (v ? 'true' : 'false');

// Los roles se crean en el catálogo si no existen (ON CONFLICT: otra alta concurrente pudo crearlos recién) y se
// releen por nombre (es UNIQUE). Alta y edición.
async function insertRoles(tx, projectId, list) {
  for (const { name, slots } of list) {
    await tx.run('INSERT INTO roles (nombre) VALUES ($1) ON CONFLICT (nombre) DO NOTHING', [name]);
    const rol = await tx.get('SELECT id FROM roles WHERE nombre=$1', [name]);
    await tx.run('INSERT INTO project_roles (project_id, rol_id, cantidad) VALUES ($1,$2,$3)', [projectId, rol.id, slots]);
  }
}

// Se lanza dentro de la transacción del PUT para el ROLLBACK cuando un rol quedaría con menos lugares que aprobados.
class RoleBelowApprovedError extends Error {}

// Roles, requisitos y categoría de un proyecto, leídos de sus tablas, en la forma que espera fmt().
// `q` es db o tx. Lo usan GET /:id y PUT /:id (antes el PUT respondía con lo que mandaba el body).
async function loadAssoc(q, projectId) {
  const roles = await q.all(
    `SELECT ro.nombre FROM project_roles pr JOIN roles ro ON ro.id = pr.rol_id WHERE pr.project_id = $1`, [projectId]);
  const reqs = await q.all(`SELECT descripcion FROM requisitos WHERE project_id = $1`, [projectId]);
  const cat = await q.get(
    `SELECT c.nombre FROM project_categorias pc JOIN categorias c ON c.id = pc.categoria_id WHERE pc.project_id = $1 LIMIT 1`, [projectId]);
  return {
    roles_json: JSON.stringify(roles.map((r) => r.nombre)),
    requisitos_json: JSON.stringify(reqs.map((r) => r.descripcion)),
    category_name: cat?.nombre || '',
  };
}

// ── GET /api/projects ─────────────────────────────────────────────────────
router.get('/', optionalAuth, async (req, res) => {
  try {
    const { category, type, status, search, modality, modalidad, sort = 'featured' } = req.query;
    // Paginación (deuda conocida, §96): antes limit/offset iban con parseInt directo al SQL (`limit=abc` → LIMIT NaN,
    // 500 en Postgres) y sin tope. 500 es lo máximo que pide hoy el frontend (CompanyOwnProfile y Explore, §119).
    const limit = clampInt(req.query.limit, 20, 1, 500);
    const offset = clampInt(req.query.offset, 0, 0, Number.MAX_SAFE_INTEGER);
    const modFilter = modality || modalidad;

    let orderSql;
    if (sort === 'recent') {
      orderSql = 'p.created_at DESC, p.id';
    } else if (sort === 'rating') {
      orderSql = 'COALESCE(r.avg_rating, 0) DESC, COALESCE(r.ratings_count, 0) DESC, p.created_at DESC, p.id';
    } else {
      // sort === 'featured' (por defecto): score ponderado por estado activo, participantes, rating y followers
      // Prioridad máxima a los seguidores del voluntariado específico (p.followers * 8) + respaldo secundario por seguidores de la ONG (n.followers * 0.005)
      orderSql = `(
        CASE WHEN p.status = 'active' THEN 20 ELSE 0 END
        + (COALESCE(p.cupos_ocupados, 0) * 4)
        + (COALESCE(r.avg_rating, 0) * (CASE WHEN COALESCE(r.ratings_count, 0) >= 4 THEN 16 WHEN COALESCE(r.ratings_count, 0) >= 2 THEN 10 WHEN COALESCE(r.ratings_count, 0) >= 1 THEN 5 ELSE 0 END))
        + (COALESCE(p.followers, 0) * 8)
        + (CASE WHEN COALESCE(n.followers, 0) > 0 THEN (COALESCE(n.followers, 0) * 0.005) ELSE 0 END)
      ) DESC, p.created_at DESC, p.id`; // p.id: desempate, para que las páginas no se pisen (§96)
    }

    // Roles y requisitos como arrays de strings, la misma forma que arma la rama SQLite y GET /:id
    const rolesAgg = db.type === 'postgres'
      ? `COALESCE(json_agg(DISTINCT ro.nombre) FILTER (WHERE ro.nombre IS NOT NULL), '[]'::json) AS roles_json`
      : `'[]' AS roles_json`;

    const reqAgg = db.type === 'postgres'
      ? `COALESCE(json_agg(DISTINCT req.descripcion) FILTER (WHERE req.descripcion IS NOT NULL), '[]'::json) AS requisitos_json`
      : `'[]' AS requisitos_json`;

    let sql = `
      SELECT
        p.*,
        n.nombre    AS ngo_name,
        n.foto_perfil AS ngo_logo,
        ${verifiedSql('p.ngo_id')} AS ngo_verified,
        COALESCE(n.followers, 0) AS ngo_followers,
        c.nombre    AS category_name,
        COALESCE(r.avg_rating, 0) AS avg_rating,
        COALESCE(r.ratings_count, 0) AS ratings_count,
        ${rolesAgg},
        ${reqAgg}
      FROM projects p
      JOIN ngos n ON n.id = p.ngo_id
      LEFT JOIN project_categorias pc ON pc.project_id = p.id
      LEFT JOIN categorias c ON c.id = pc.categoria_id
      LEFT JOIN (
        SELECT project_id, AVG(rating) AS avg_rating, COUNT(*) AS ratings_count
        FROM ratings
        GROUP BY project_id
      ) r ON r.project_id = p.id
      LEFT JOIN project_roles pr ON pr.project_id = p.id
      LEFT JOIN roles ro ON ro.id = pr.rol_id
      LEFT JOIN requisitos req ON req.project_id = p.id
      WHERE 1=1
    `;
    const params = [];
    let i = 1;

    if (category && category !== 'Todos') {
      sql += ` AND c.nombre = $${i++}`; params.push(category);
    }
    if (type && type !== 'Todos') {
      sql += ` AND p.tipo = $${i++}`; params.push(type);
    }
    // Sin `status`, el catálogo no trae los cancelados (§256: desde que se cancelan desde el panel). Los finalizados sí.
    if (status) {
      sql += ` AND p.status = $${i++}`; params.push(status);
    } else {
      sql += ` AND p.status <> 'cancelled'`;
    }
    // ILIKE y no LIKE: en Postgres LIKE distingue mayúsculas ("maratón" no encontraba "Maratón" y
    // "%remoto%" no reconocía "Remoto"). translatePg lo vuelve LIKE en SQLite, que ya no distingue (solo ASCII). REVISION B8.
    if (modFilter && modFilter !== 'all' && modFilter !== 'Todos') {
      if (modFilter === 'remoto') {
        sql += ` AND (p.modalidad = 'remoto' OR p.ubicacion ILIKE '%remoto%' OR p.ubicacion ILIKE '%virtual%')`;
      } else if (modFilter === 'presencial') {
        sql += ` AND (p.modalidad = 'presencial' AND (p.ubicacion NOT ILIKE '%remoto%' AND p.ubicacion NOT ILIKE '%virtual%'))`;
      } else if (modFilter === 'hibrido') {
        sql += ` AND p.modalidad = 'hibrido'`;
      }
    }
    if (search && search.trim()) {
      const q = `%${search.trim()}%`;
      const si = i; const ti = i+1; const ni = i+2; const ci = i+3; const ui = i+4;
      sql += ` AND (p.titulo ILIKE $${si} OR p.descripcion ILIKE $${ti} OR n.nombre ILIKE $${ni} OR c.nombre ILIKE $${ci} OR p.ubicacion ILIKE $${ui})`;
      params.push(q, q, q, q, q); i += 5;
    }

    sql += ` GROUP BY p.id, n.nombre, n.foto_perfil, n.followers, c.nombre, r.avg_rating, r.ratings_count`;
    sql += ` ORDER BY ${orderSql} LIMIT $${i++} OFFSET $${i++}`;
    params.push(limit, offset);

    // SQLite no soporta JOINs con aggregation igual que PG → fallback simple
    let rows;
    if (db.type === 'postgres') {
      const result = await db.query(sql, params);
      rows = result.rows;
    } else {
      // SQLite: query simple sin agregación, roles y requisitos se cargan aparte
      let simpleSql = `
        SELECT p.*, n.nombre AS ngo_name, n.foto_perfil AS ngo_logo, ${verifiedSql('p.ngo_id')} AS ngo_verified,
               COALESCE(n.followers, 0) AS ngo_followers,
               '[]' AS roles_json, '[]' AS requisitos_json, NULL AS category_name,
               COALESCE(r.avg_rating, 0) AS avg_rating,
               COALESCE(r.ratings_count, 0) AS ratings_count
        FROM projects p
        JOIN ngos n ON n.id = p.ngo_id
        LEFT JOIN (
          SELECT project_id, AVG(rating) AS avg_rating, COUNT(*) AS ratings_count
          FROM ratings
          GROUP BY project_id
        ) r ON r.project_id = p.id
        WHERE 1=1
      `;
      const simpleParams = [];
      let si = 1;
      if (category && category !== 'Todos') {
        // En SQLite buscamos en tabla project_categorias
        simpleSql += ` AND p.id IN (SELECT project_id FROM project_categorias pc2 JOIN categorias c2 ON c2.id=pc2.categoria_id WHERE c2.nombre=$${si++})`;
        simpleParams.push(category);
      }
      if (type && type !== 'Todos')  { simpleSql += ` AND p.tipo=$${si++}`;   simpleParams.push(type); }
      if (status)                    { simpleSql += ` AND p.status=$${si++}`; simpleParams.push(status); }
      else                           { simpleSql += ` AND p.status <> 'cancelled'`; }
      if (modFilter && modFilter !== 'all' && modFilter !== 'Todos') {
        if (modFilter === 'remoto') {
          simpleSql += ` AND (p.modalidad = 'remoto' OR p.ubicacion ILIKE '%remoto%' OR p.ubicacion ILIKE '%virtual%')`;
        } else if (modFilter === 'presencial') {
          simpleSql += ` AND (p.modalidad = 'presencial' AND (p.ubicacion NOT ILIKE '%remoto%' AND p.ubicacion NOT ILIKE '%virtual%'))`;
        } else if (modFilter === 'hibrido') {
          simpleSql += ` AND p.modalidad = 'hibrido'`;
        }
      }
      if (search && search.trim()) {
        const q = `%${search.trim()}%`;
        // Mismos campos que la rama Postgres, categoría incluida (REVISION A7: antes acá faltaba). Esta rama no
        // hace JOIN con categorias, así que se busca con una subconsulta, como el filtro `category` de arriba.
        simpleSql += ` AND (p.titulo ILIKE $${si} OR p.descripcion ILIKE $${si+1} OR n.nombre ILIKE $${si+2}`
          + ` OR p.id IN (SELECT pc3.project_id FROM project_categorias pc3 JOIN categorias c3 ON c3.id=pc3.categoria_id WHERE c3.nombre ILIKE $${si+3})`
          + ` OR p.ubicacion ILIKE $${si+4})`;
        simpleParams.push(q, q, q, q, q); si += 5;
      }
      simpleSql += ` ORDER BY ${orderSql} LIMIT $${si++} OFFSET $${si++}`;
      simpleParams.push(limit, offset);
      rows = await db.all(simpleSql, simpleParams);

      // Enriquecer con roles, requisitos y categoría — en batch (antes era
      // N+1: hasta 3 queries por fila, es decir hasta 60 queries extra para
      // una página de 20 proyectos). Ahora son 3 queries fijas sin importar
      // cuántas filas traiga la página.
      const ids = rows.map(r => r.id);
      if (ids.length) {
        const ph = ids.map((_, i) => `$${i + 1}`).join(',');
        const [allRoles, allReqs, allCats] = await Promise.all([
          db.all(`SELECT pr.project_id, ro.nombre FROM project_roles pr JOIN roles ro ON ro.id=pr.rol_id WHERE pr.project_id IN (${ph})`, ids),
          db.all(`SELECT project_id, descripcion FROM requisitos WHERE project_id IN (${ph})`, ids),
          db.all(`SELECT pc.project_id, c.nombre FROM project_categorias pc JOIN categorias c ON c.id=pc.categoria_id WHERE pc.project_id IN (${ph})`, ids),
        ]);

        const rolesByProject = {}, reqsByProject = {}, catByProject = {};
        for (const r of allRoles) (rolesByProject[r.project_id] ||= []).push(r.nombre);
        for (const r of allReqs)  (reqsByProject[r.project_id]  ||= []).push(r.descripcion);
        for (const r of allCats)  if (!catByProject[r.project_id]) catByProject[r.project_id] = r.nombre; // primera categoría (mismo criterio que el LIMIT 1 anterior)

        for (const row of rows) {
          row.roles_json      = JSON.stringify(rolesByProject[row.id] || []);
          row.requisitos_json = JSON.stringify(reqsByProject[row.id]  || []);
          row.category_name   = catByProject[row.id] || '';
        }
      }
    }

    res.json({ projects: rows.map(fmt) });
  } catch (err) {
    console.error('GET /projects error:', err);
    res.status(500).json({ error: 'Error al obtener proyectos' });
  }
});

// ── GET /api/projects/recommended ─────────────────────────────────────────
// Recomendación basada en reglas (sin ML/IA), usando 8 señales disponibles
// en la plataforma para un scoring de 0-100 puntos explicable y portable.
//
// Señales: afinidad temática (30pts), match de habilidades (20pts),
// afinidad con ONG (15pts), actividad social (15pts), proximidad
// geográfica (10pts), urgencia de cupos (8pts), novedad (7pts),
// popularidad/rating (5pts), momentum (5pts).
//
// IMPORTANTE: esta ruta tiene que estar declarada ANTES de GET /:id — si
// fuera después, Express interpretaría "recommended" como si fuera el
// parámetro :id y esta ruta nunca se alcanzaría.

// El puntaje (9 señales, arranque en frío, diversidad) está en src/lib/recommender.js (§287); acá se juntan los datos.

router.get('/recommended', requireAuth, requireRole('volunteer'), async (req, res) => {
  try {
    // clampInt como los otros listados: antes `Math.min(parseInt(limit) || 10, 30)` dejaba pasar un negativo,
    // y `slice(0, -5)` devolvía todos los candidatos menos 5 (más de 30).
    const limit = clampInt(req.query.limit, 10, 1, 30);

    // ── 1) Historial del voluntario: categorías de interés ────────────
    // §280: una postulación aprobada pesa el doble (interés confirmado) que una pendiente o rechazada.
    const myEnrollments = await db.all(
      'SELECT project_id, status FROM enrollments WHERE user_id=$1',
      [req.user.id]
    );
    const enrolledIds = myEnrollments.map(r => r.project_id);
    const enrollmentWeight = Object.fromEntries(myEnrollments.map(r => [r.project_id, r.status === 'approved' ? 2 : 1]));

    const categoryFreq = {};
    if (enrolledIds.length) {
      const ph = enrolledIds.map((_, i) => `$${i + 1}`).join(',');
      const catRows = await db.all(
        `SELECT project_id, categoria_id FROM project_categorias WHERE project_id IN (${ph})`,
        enrolledIds
      );
      for (const { project_id, categoria_id } of catRows) {
        categoryFreq[categoria_id] = (categoryFreq[categoria_id] || 0) + enrollmentWeight[project_id];
      }
    }
    // Se decide acá, antes de sumar los seguidos: `based_on_history` habla de postulaciones.
    const hasHistory = Object.keys(categoryFreq).length > 0;

    // §280: seguir un voluntariado también es interés en su categoría (pesa como una postulación pendiente).
    const followedCats = await db.all(
      `SELECT pc.categoria_id FROM project_follows pf
       JOIN project_categorias pc ON pc.project_id = pf.project_id
       WHERE pf.user_id = $1`,
      [req.user.id]
    );
    for (const { categoria_id } of followedCats) categoryFreq[categoria_id] = (categoryFreq[categoria_id] || 0) + 1;
    const hasInterests = Object.keys(categoryFreq).length > 0;

    // ── 2) Ubicación del voluntario ───────────────────────────────────
    const userRow = await db.get('SELECT location FROM users WHERE id=$1', [req.user.id]);
    const myLocation = userRow?.location?.trim().toLowerCase() || null;

    // ── 3) ONGs seguidas (directas + indirectas vía project_follows) ──
    const [followedNgos, followedProjectNgos] = await Promise.all([
      db.all('SELECT ngo_id FROM ngo_follows WHERE user_id=$1', [req.user.id]),
      db.all(
        `SELECT DISTINCT p.ngo_id FROM project_follows pf
         JOIN projects p ON p.id = pf.project_id
         WHERE pf.user_id = $1`,
        [req.user.id]
      ),
    ]);
    const followedNgoSet = new Set(followedNgos.map(r => r.ngo_id));
    const interestedNgoIds = new Set([
      ...followedNgoSet,
      ...followedProjectNgos.map(r => r.ngo_id),
    ]);

    // ── 4) Habilidades del voluntario → roles compatibles ─────────────
    const mySkillRows = await db.all(
      `SELECT h.nombre FROM voluntario_habilidades vh
       JOIN habilidades h ON h.id = vh.habilidad_id
       WHERE vh.user_id = $1`,
      [req.user.id]
    );
    const myCompatibleRoles = compatibleRoles(mySkillRows.map(r => r.nombre));

    // ── 4b) Voluntarios que sigo (para señal social) ──────────────────
    const myFollowingRows = await db.all(
      'SELECT following_id FROM volunteer_follows WHERE follower_id=$1',
      [req.user.id]
    );
    const myFollowingIds = myFollowingRows.map(r => r.following_id);

    // ── 4c) Detectar historial y cold start ──────────────────────────
    const hasFollows = interestedNgoIds.size > 0;
    const hasSkills  = myCompatibleRoles.size > 0;
    const hasSocial  = myFollowingIds.length > 0;
    const isColdStart = !hasHistory && !hasFollows && !hasSkills && !hasSocial;

    // ── 5) Pool de candidatos (activos, con cupo, no inscripto) ───────
    let sql = `
      SELECT p.*, n.nombre AS ngo_name, n.foto_perfil AS ngo_logo, ${verifiedSql('p.ngo_id')} AS ngo_verified
      FROM projects p
      JOIN ngos n ON n.id = p.ngo_id
      WHERE p.status = 'active' AND p.cupos_ocupados < p.cupos
    `;
    const params = [];
    if (enrolledIds.length) {
      const ph = enrolledIds.map((_, i) => `$${i + 1}`).join(',');
      sql += ` AND p.id NOT IN (${ph})`;
      params.push(...enrolledIds);
    }
    // §280: 500 (el mismo tope de Explorar), no los 100 más nuevos: uno más viejo que encaja también compite.
    sql += ` ORDER BY p.created_at DESC LIMIT 500`;
    const candidates = await db.all(sql, params);

    if (!candidates.length) {
      return res.json({ recommendations: [], based_on_history: hasHistory, is_cold_start: isColdStart });
    }

    // ── 6) Datos auxiliares en batch (categorías, roles, ratings) ──────
    const candidateIds = candidates.map(c => c.id);
    const ph = candidateIds.map((_, i) => `$${i + 1}`).join(',');

    const [catRows, roleRows, ratingRows] = await Promise.all([
      db.all(
        `SELECT pc.project_id, pc.categoria_id, c.nombre
         FROM project_categorias pc JOIN categorias c ON c.id = pc.categoria_id
         WHERE pc.project_id IN (${ph})`,
        candidateIds
      ),
      db.all(
        `SELECT pr.project_id, ro.nombre
         FROM project_roles pr JOIN roles ro ON ro.id = pr.rol_id
         WHERE pr.project_id IN (${ph})
         ORDER BY ro.nombre`,
        candidateIds
      ),
      db.all(
        `SELECT project_id, AVG(rating) AS avg_rating, COUNT(*) AS count
         FROM ratings WHERE project_id IN (${ph})
         GROUP BY project_id`,
        candidateIds
      ),
    ]);

    // ── 6b) Enrollments de seguidos en candidatos (señal social) ───────
    const socialByProject = {};
    if (myFollowingIds.length > 0) {
      const fPh = myFollowingIds.map((_, i) => `$${i + 1}`).join(',');
      const cPh = candidateIds.map((_, i) => `$${myFollowingIds.length + i + 1}`).join(',');
      const socialRows = await db.all(
        `SELECT e.project_id, e.user_id, u.name
         FROM enrollments e
         JOIN users u ON u.id = e.user_id
         WHERE e.user_id IN (${fPh})
           AND e.status = 'approved'
           AND e.project_id IN (${cPh})`,
        [...myFollowingIds, ...candidateIds]
      );
      for (const r of socialRows) {
        (socialByProject[r.project_id] ||= []).push(r.name);
      }
    }

    const catsByProject = {};
    const catNameById = {};
    for (const r of catRows) {
      (catsByProject[r.project_id] ||= []).push(r.categoria_id);
      catNameById[r.categoria_id] = r.nombre;
    }

    const rolesByProject = {};
    for (const r of roleRows) {
      (rolesByProject[r.project_id] ||= []).push(r.nombre);
    }

    const ratingByProject = {};
    for (const r of ratingRows) {
      ratingByProject[r.project_id] = { avg: Number.parseFloat(r.avg_rating), count: Number.parseInt(r.count) };
    }


    // ── 8) Scoring y orden (src/lib/recommender.js) ───────────────────
    const ctx = {
      now: Date.now(), isColdStart, hasInterests, hasSkills, categoryFreq, catNameById, catsByProject, rolesByProject,
      ratingByProject, socialByProject, compatibleRoles: myCompatibleRoles, myLocation,
      followedNgos: followedNgoSet, interestedNgos: interestedNgoIds,
    };
    const scored = candidates.map(p => scoreProject(p, ctx));

    const top = rankRecommendations(scored, limit).map(({ project, score, reasons, tags }) => ({
      ...fmt({ ...project, category_name: catNameById[(catsByProject[project.id] || [])[0]] || '' }),
      recommendation_score: score,
      recommendation_reasons: reasons,
      recommendation_tags: tags,
    }));

    res.json({ recommendations: top, based_on_history: hasHistory, is_cold_start: isColdStart });
  } catch (err) {
    console.error('GET /projects/recommended error:', err);
    res.status(500).json({ error: 'Error al generar recomendaciones' });
  }
});

// ── GET /api/projects/:id ─────────────────────────────────────────────────
router.get('/:id', optionalAuth, async (req, res) => {
  try {
    const project = await db.get(
      `SELECT p.*, n.nombre AS ngo_name, n.foto_perfil AS ngo_logo, ${verifiedSql('p.ngo_id')} AS ngo_verified
       FROM projects p JOIN ngos n ON n.id = p.ngo_id WHERE p.id = $1`,
      [req.params.id]
    );
    if (!project) return res.status(404).json({ error: 'Proyecto no encontrado' });

    // Roles, requisitos y categoría; cada rol con sus lugares y aprobados (§360).
    Object.assign(project, await loadAssoc(db, req.params.id));
    project.roles_detail = await roleSlots(db, req.params.id);

    const comments = await db.all(
      `SELECT c.id, c.project_id, c.user_id, c.comment, c.created_at, u.name AS user_name, u.avatar AS user_avatar,
              CASE WHEN e.id IS NOT NULL THEN 1 ELSE 0 END AS is_participant
       FROM comments c
       JOIN users u ON u.id = c.user_id
       LEFT JOIN enrollments e ON e.user_id = c.user_id AND e.project_id = c.project_id AND e.status = 'approved'
       WHERE c.project_id = $1 ORDER BY c.created_at DESC`, [req.params.id]
    );
    const ratings = await db.all(
      `${RATINGS_SELECT}
       WHERE r.project_id = $1
       ORDER BY r.created_at DESC, r.id`, [req.params.id]
    );
    const avgRating = ratings.length
      ? ratings.reduce((s, r) => s + r.rating, 0) / ratings.length : 0;

    let myEnrollment = null;
    if (req.user) {
      myEnrollment = await db.get(
        `SELECT e.id, e.user_id, e.project_id, e.status, e.mensaje, e.horas_realizadas, e.created_at, e.updated_at,
                ${ENROLLMENT_ROLE_COLS}
         FROM enrollments e ${ENROLLMENT_ROLE_JOIN} WHERE e.user_id=$1 AND e.project_id=$2`,
        [req.user.id, req.params.id]
      );
    }

    const kpis = await db.all(
      `SELECT ${KPI_COLS} FROM kpis WHERE project_id=$1 ORDER BY created_at DESC`,
      [req.params.id]
    );

    // "Patrocinado por" (§266): solo las empresas con el acuerdo ACEPTADO, y solo id, nombre y logo (regla 8:
    // los puntos y los montos del acuerdo son privados de las partes).
    const sponsors = await db.all(
      `SELECT e.id, e.nombre AS name, e.foto_perfil AS logo FROM empresa_voluntariados ev
       JOIN empresas e ON e.id = ev.empresa_id
       WHERE ev.project_id = $1 AND ev.estado = 'aceptado' ORDER BY e.nombre`,
      [req.params.id]
    );

    // ¿Quien pide es la ONG dueña? Lo usa ProjectDetails para ofrecer "Ver en panel ONG" solo a ella (antes se
    // ofrecía a cualquier ONG y el panel daba 403; REVISION F16). Consulta aparte: n.user_id no hace falta en
    // la respuesta.
    const canManage = req.user?.role === 'ngo'
      && !!(await db.get('SELECT 1 AS ok FROM ngos WHERE id=$1 AND user_id=$2', [project.ngo_id, req.user.id]));

    res.json({
      project: {
        ...fmt(project),
        comments,
        ratings,
        kpis,
        sponsors,
        // §359: a qué se destina el dinero ([] si la ONG no cargó destinos).
        money_uses: await loadMoneyUses(db, req.params.id),
        avg_rating: Math.round(avgRating * 10) / 10,
        my_enrollment: myEnrollment,
        can_manage: canManage,
        // Marketplace (§217): solo una ONG con su cuenta de Mercado Pago vinculada y activa recibe donaciones.
        accepts_donations: await sellerAccounts.acceptsDonations(project.ngo_id),
      }
    });
  } catch (err) {
    console.error('GET /projects/:id error:', err);
    res.status(500).json({ error: 'Error al obtener proyecto' });
  }
});

// ── POST /api/projects ────────────────────────────────────────────────────
router.post('/', requireAuth, requireRole('ngo'), async (req, res) => {
  try {
    const ngo = await db.get('SELECT id FROM ngos WHERE user_id=$1', [req.user.id]);
    if (!ngo) return res.status(404).json({ error: 'Perfil ONG no encontrado' });

    const {
      title, description, full_description, image, category, location,
      type, duration, volunteers_needed, funding_goal, cost_per_person,
      hours_per_week, roles_needed, requirements,
      latitude, longitude, latitud, longitud, modality, modalidad
    } = req.body;

    // Sin type (o null) es un fugaz, y se valida como tal (antes se validaba sin tipo y se creaba un fugaz sin
    // duración). Los tipos de los textos, antes que nada: `.trim()`/`.toLowerCase()` de un no-texto daba 500 (A3).
    const tipo = type ?? 'fugaz';
    // §360: con roles, el total es la suma de sus lugares (volunteers_needed no se mira).
    const roles = cleanRoleList(roles_needed);
    const cupos = roles.list?.length ? sumSlots(roles.list) : volunteers_needed;
    const err = projectTextError(req.body) || validateProject({
      title, description, location,
      tipo, duracion: duration,
      horas_semanales: hours_per_week, volunteers_needed: cupos
    });
    if (err) return res.status(400).json({ error: err });
    const modErr = modalityError(req.body);
    if (modErr) return res.status(400).json({ error: modErr });
    const when = readSchedule(req.body);   // §315
    const whenErr = scheduleError(when);
    if (whenErr) return res.status(400).json({ error: whenErr });
    // Coordenadas: `latitude` o, si no viene (o es null), `latitud`; ausentes = sin coordenadas.
    const lat = parseLat(latitude ?? latitud ?? null);
    if (lat.error) return res.status(400).json({ error: lat.error });
    const lng = parseLng(longitude ?? longitud ?? null);
    if (lng.error) return res.status(400).json({ error: lng.error });
    const pos = parseImagePosition(req.body, 'centro');   // encuadre de la foto (§297)
    if (pos.error) return res.status(400).json({ error: pos.error });
    const meta = funding_goal === undefined ? { value: 0 } : parseMoney(funding_goal, 'La meta de financiamiento');
    if (meta.error) return res.status(400).json({ error: meta.error });
    const costo = cost_per_person === undefined ? { value: 0 } : parseMoney(cost_per_person, 'El costo por persona');
    if (costo.error) return res.status(400).json({ error: costo.error });

    const mod = modality || modalidad || (location.toLowerCase().includes('remoto') || location.toLowerCase().includes('virtual') ? 'remoto' : 'presencial');

    if (roles.error) return res.status(400).json({ error: roles.error });
    const reqs = cleanTextList(requirements, { label: 'Requisitos', min: 3, max: 100, maxItems: 20 });
    if (reqs.error) return res.status(400).json({ error: reqs.error });
    const uses = parseMoneyUses(req.body.money_uses);   // §359
    if (uses.error) return res.status(400).json({ error: uses.error });
    if (category != null && (typeof category !== 'string' || category.trim().length > 60))
      return res.status(400).json({ error: 'Categoría inválida' });
    const accepts = parseAcceptsWhenFull(req.body, false);   // §360
    if (accepts.error) return res.status(400).json({ error: accepts.error });
    const categoryName = category?.trim() || '';

    // El id se genera acá (UUID v4: mismo formato que el default de la base en ambos motores) y se
    // usa para releer la fila y para todas las asociaciones. Antes se hacía el INSERT y después
    // "SELECT ... WHERE ngo_id=$1 ORDER BY created_at DESC LIMIT 1": en SQLite created_at tiene
    // resolución de 1 segundo, así que dos altas de la misma ONG en el mismo segundo empataban,
    // devolvía el proyecto más viejo y le enganchaba categoría/roles/requisitos (PROJECT_ANALYSIS §40).
    const projectId = randomUUID();

    // Proyecto + categoría + roles + requisitos en UNA transacción (regla 21): antes eran queries sueltas
    // y un error a mitad dejaba el proyecto creado sin sus asociaciones (REVISION B5). Adentro, nada de
    // .catch(() => {}) para "ignorar duplicados": en Postgres un error aborta la transacción entera; los
    // duplicados se evitan antes (listas sin repetidos) o con ON CONFLICT DO NOTHING.
    const newProject = await db.transaction(async (tx) => {
      await tx.run(
        `INSERT INTO projects (id, ngo_id, titulo, descripcion, descripcion_full, foto_perfil,
          tipo, status, ubicacion, duracion, cupos, cupos_ocupados,
          meta_financiera, recaudado, costo, horas_semanales, latitud, longitud, modalidad, foto_posicion,
          fecha_inicio, fecha_fin, hora_inicio, hora_fin, recibe_si_completo)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'active',$8,$9,$10,0,$11,0,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,${boolSql(accepts.value)})`,
        [projectId, ngo.id, title.trim(), description.trim(), full_description?.trim() || null,
         image || null, tipo, location.trim(), duration?.trim() || null,
         toStrictInt(cupos), meta.value,
         costo.value,
         tipo === 'sostenido' ? toStrictInt(hours_per_week) : null,
         lat.value, lng.value, mod, pos.value,
         when.start_date, when.end_date, when.start_time, when.end_time]
      );

      // Categoría y roles: se crean en el catálogo si no existen (ON CONFLICT: otra alta concurrente
      // pudo crearlos recién) y se releen por nombre (es UNIQUE).
      if (categoryName) {
        await tx.run('INSERT INTO categorias (nombre) VALUES ($1) ON CONFLICT (nombre) DO NOTHING', [categoryName]);
        const cat = await tx.get('SELECT id FROM categorias WHERE nombre=$1', [categoryName]);
        await tx.run('INSERT INTO project_categorias (project_id, categoria_id) VALUES ($1,$2)', [projectId, cat.id]);
      }
      await insertRoles(tx, projectId, roles.list);
      for (const desc of reqs.list) {
        await tx.run('INSERT INTO requisitos (project_id, descripcion) VALUES ($1,$2)', [projectId, desc]);
      }
      await saveMoneyUses(tx, projectId, uses.list);

      return tx.get('SELECT * FROM projects WHERE id=$1', [projectId]);
    });

    // Lo que se guardó (recortado y sin repetidos), no lo que vino en el body.
    newProject.roles_json = JSON.stringify(roles.list.map((r) => r.name));
    newProject.roles_detail = await roleSlots(db, projectId);
    newProject.requisitos_json = JSON.stringify(reqs.list);
    newProject.category_name = categoryName;

    res.status(201).json({ project: fmt(newProject) });
  } catch (err) {
    console.error('POST /projects error:', err);
    res.status(500).json({ error: 'Error al crear proyecto' });
  }
});

// ── PUT /api/projects/:id ─────────────────────────────────────────────────
router.put('/:id', requireAuth, requireRole('ngo'), async (req, res) => {
  try {
    const ngo = await db.get('SELECT id FROM ngos WHERE user_id=$1', [req.user.id]);
    const project = await db.get('SELECT * FROM projects WHERE id=$1 AND ngo_id=$2', [req.params.id, ngo?.id]);
    if (!project) return res.status(404).json({ error: 'Proyecto no encontrado o sin permiso' });

    // PARCIAL (deuda conocida resuelta con OK del usuario, PROJECT_ANALYSIS.md §95): un campo que no viene
    // (undefined) conserva su valor. Antes se pisaba: título/descripción/ubicación a NULL (500 por NOT NULL),
    // status a 'active' (reactivaba un proyecto terminado), montos a 0, horas y textos opcionales a NULL.
    const b = req.body || {};
    const has = (k) => b[k] !== undefined;

    const textErr = projectTextError(b);
    if (textErr) return res.status(400).json({ error: textErr });
    // Un `type` fuera de la lista (o null) lo rechaza validateProject, más abajo, con el mismo mensaje que el alta.
    // Antes un status fuera de la lista reventaba en el CHECK de la base (500). REVISION B11.
    if (b.status != null && !['active', 'completed', 'cancelled'].includes(b.status))
      return res.status(400).json({ error: 'Estado inválido: tiene que ser active, completed o cancelled' });

    // Roles (§360): si vienen se validan como en el alta y REEMPLAZAN a los actuales, y con roles el total es la suma de
    // sus lugares. Si no vienen, no se tocan; y si el voluntariado tiene roles, el total no se escribe suelto.
    const roles = has('roles_needed') ? cleanRoleList(b.roles_needed) : null;
    if (roles?.error) return res.status(400).json({ error: roles.error });
    if (!roles && b.volunteers_needed != null
      && await db.get('SELECT 1 AS x FROM project_roles WHERE project_id=$1 LIMIT 1', [project.id])) {
      return res.status(400).json({ error: 'Con roles, el cupo total es la suma de los lugares de cada rol: cambiá los lugares de los roles' });
    }
    const accepts = parseAcceptsWhenFull(b, Boolean(project.recibe_si_completo));
    if (accepts.error) return res.status(400).json({ error: accepts.error });

    // El resultado (lo que viene + lo que ya estaba) tiene que cumplir lo mismo que un alta.
    const m = {
      titulo:      has('title') ? b.title : project.titulo,
      descripcion: has('description') ? b.description : project.descripcion,
      ubicacion:   has('location') ? b.location : project.ubicacion,
      tipo:        has('type') ? b.type : project.tipo,
      duracion:    has('duration') ? (b.duration?.trim() || null) : project.duracion,
      horas:       has('hours_per_week') ? b.hours_per_week : project.horas_semanales,
      // Capacidad: omitida o null se CONSERVA (antes `parseInt(undefined) || 0` la pisaba con 0).
      cupos:       roles?.list.length ? sumSlots(roles.list)
        : b.volunteers_needed != null ? b.volunteers_needed : project.cupos,
    };
    const invalid = validateProject({ title: m.titulo, description: m.descripcion, location: m.ubicacion, tipo: m.tipo,
      duracion: m.duracion, horas_semanales: m.horas, volunteers_needed: m.cupos });
    if (invalid) return res.status(400).json({ error: invalid });
    const newCupos = toStrictInt(m.cupos);
    const modErr = modalityError(b);
    if (modErr) return res.status(400).json({ error: modErr });
    // Cuándo (§315): lo que viene + lo que ya estaba, con las mismas reglas que el alta.
    const when = readSchedule(b, project);
    const whenErr = scheduleError(when);
    if (whenErr) return res.status(400).json({ error: whenErr });
    // Coordenadas: si vienen (`latitude` o, si no, `latitud`) se validan como en el alta y null/'' las borra; si
    // no viene ninguna, se conserva la actual.
    const coord = (en, es, current, parse) => (b[en] !== undefined ? parse(b[en])
      : b[es] !== undefined ? parse(b[es]) : { value: current });
    const lat = coord('latitude', 'latitud', project.latitud, parseLat);
    if (lat.error) return res.status(400).json({ error: lat.error });
    const lng = coord('longitude', 'longitud', project.longitud, parseLng);
    if (lng.error) return res.status(400).json({ error: lng.error });

    // Montos: si vienen, número finito >= 0 (null = 0); si no, se conservan.
    const money = (k, current, label) => (has(k) ? parseMoney(b[k], label) : { value: current });
    const meta = money('funding_goal', project.meta_financiera, 'La meta de financiamiento');
    if (meta.error) return res.status(400).json({ error: meta.error });
    const costo = money('cost_per_person', project.costo, 'El costo por persona');
    if (costo.error) return res.status(400).json({ error: costo.error });
    // Encuadre de la foto (§297): si viene, de la lista; si no, se conserva.
    const pos = parseImagePosition(b, project.foto_posicion || 'centro');
    if (pos.error) return res.status(400).json({ error: pos.error });

    // Requisitos y categoría: si vienen se validan como en el alta (REVISION B5) y REEMPLAZAN a los actuales; si no
    // vienen, no se tocan. Antes no se guardaban y la respuesta los inventaba del body. Los roles, más arriba.
    const reqs = has('requirements') ? cleanTextList(b.requirements, { label: 'Requisitos', min: 3, max: 100, maxItems: 20 }) : null;
    if (reqs?.error) return res.status(400).json({ error: reqs.error });
    // §359: si viene, reemplaza la lista entera (null o [] la vacían); si no viene, no se toca.
    const uses = has('money_uses') ? parseMoneyUses(b.money_uses) : null;
    if (uses?.error) return res.status(400).json({ error: uses.error });
    if (has('category') && b.category !== null && (typeof b.category !== 'string' || b.category.trim().length > 60))
      return res.status(400).json({ error: 'Categoría inválida' });

    const mod = b.modality || b.modalidad || project.modalidad ||
              (m.ubicacion && (m.ubicacion.toLowerCase().includes('remoto') || m.ubicacion.toLowerCase().includes('virtual')) ? 'remoto' : 'presencial');

    // Proyecto + asociaciones en UNA transacción (regla 21): si algo falla, no queda nada a medias.
    const result = await db.transaction(async (tx) => {
      // `AND cupos_ocupados <= $9`: no se puede bajar la capacidad por debajo de las inscripciones ya
      // aprobadas (AI_RULES regla 20), atómico en el propio UPDATE (§40).
      const upd = await tx.run(
        `UPDATE projects SET titulo=$1, descripcion=$2, descripcion_full=$3, foto_perfil=$4,
         ubicacion=$5, tipo=$6, status=$7, duracion=$8, cupos=$9, meta_financiera=$10,
         costo=$11, horas_semanales=$12, latitud=$13, longitud=$14, modalidad=$15, foto_posicion=$16,
         fecha_inicio=$18, fecha_fin=$19, hora_inicio=$20, hora_fin=$21,
         recibe_si_completo=${boolSql(accepts.value)}, updated_at=CURRENT_TIMESTAMP
         WHERE id=$17 AND cupos_ocupados <= $9`,
        [m.titulo.trim(), m.descripcion.trim(),
         has('full_description') ? (b.full_description?.trim() || null) : project.descripcion_full,
         has('image') ? (b.image || null) : project.foto_perfil,
         m.ubicacion.trim(), m.tipo, b.status != null ? b.status : project.status, m.duracion,
         newCupos, meta.value, costo.value,
         m.tipo === 'sostenido' ? toStrictInt(m.horas) : null,
         lat.value, lng.value, mod, pos.value,
         req.params.id,
         when.start_date, when.end_date, when.start_time, when.end_time]
      );
      if (upd.changes === 0) return { capacity: true };

      if (has('category')) {
        await tx.run('DELETE FROM project_categorias WHERE project_id=$1', [req.params.id]);
        const name = b.category?.trim() || '';
        if (name) {
          await tx.run('INSERT INTO categorias (nombre) VALUES ($1) ON CONFLICT (nombre) DO NOTHING', [name]);
          const cat = await tx.get('SELECT id FROM categorias WHERE nombre=$1', [name]);
          await tx.run('INSERT INTO project_categorias (project_id, categoria_id) VALUES ($1,$2)', [req.params.id, cat.id]);
        }
      }
      if (roles) {
        await tx.run('DELETE FROM project_roles WHERE project_id=$1', [req.params.id]);
        await insertRoles(tx, req.params.id, roles.list);
        // Invariante por rol (§360): ningún rol con menos lugares que aprobados. El UPDATE de arriba ya tomó la fila del
        // proyecto, así que una aprobación simultánea espera y este conteo la ve (lib/roleSlots.js). Las postulaciones de
        // un rol que se sacó no se reescriben: se leen sin rol (tocarlas acá podía trabarse con una aprobación).
        const below = (await roleSlots(tx, req.params.id)).find((r) => r.filled > r.slots);
        if (below) throw new RoleBelowApprovedError(
          `No podés bajar los lugares de "${below.name}" a ${below.slots}: ya hay ${below.filled} aprobados con ese rol.`);
      }
      if (reqs) {
        await tx.run('DELETE FROM requisitos WHERE project_id=$1', [req.params.id]);
        for (const desc of reqs.list)
          await tx.run('INSERT INTO requisitos (project_id, descripcion) VALUES ($1,$2)', [req.params.id, desc]);
      }
      if (uses) await saveMoneyUses(tx, req.params.id, uses.list);
      return { capacity: false };
    }).catch((err) => {
      if (err instanceof RoleBelowApprovedError) return { roleError: err.message };
      throw err;
    });

    if (result.roleError) return res.status(400).json({ error: result.roleError });
    if (result.capacity) {
      // O el proyecto desapareció, o la nueva capacidad quedaría por debajo de las aprobadas.
      const fresh = await db.get('SELECT cupos_ocupados FROM projects WHERE id=$1', [req.params.id]);
      if (!fresh) return res.status(404).json({ error: 'Proyecto no encontrado o sin permiso' });
      return res.status(400).json({
        error: `No podés bajar la capacidad a ${newCupos}: ya hay ${fresh.cupos_ocupados} voluntarios aprobados.`,
      });
    }

    // La respuesta sale de la base (lo guardado), no del body.
    const updated = await db.get('SELECT * FROM projects WHERE id=$1', [req.params.id]);
    Object.assign(updated, await loadAssoc(db, req.params.id));
    updated.roles_detail = await roleSlots(db, req.params.id);
    res.json({ project: fmt(updated) });
  } catch (err) {
    console.error('PUT /projects error:', err);
    res.status(500).json({ error: 'Error al actualizar proyecto' });
  }
});

// ── POST /api/projects/:id/slots { role_id? } ────────────────────────────
// §360, "Sumar un cupo" desde Postulaciones: +1 al total y, si el voluntariado tiene roles, +1 al rol elegido (con roles
// hace falta el rol: el total es la suma). La dueña o la coordinación (lo mismo que gestiona las postulaciones). Los dos
// UPDATE son atómicos (`n = n + 1`) y van en una transacción; el del proyecto primero, que toma su fila (lib/roleSlots.js).
class SlotError extends Error {}
router.post('/:id/slots', requireAuth, requireRole('ngo', 'volunteer'), async (req, res) => {
  try {
    const pa = await projectAccess(req.user.id, req.params.id);
    if (!pa || !canManageEnrollments(pa.access)) return res.status(404).json({ error: 'Voluntariado no encontrado o sin permiso' });
    const roleId = req.body?.role_id ?? null;
    if (roleId !== null && typeof roleId !== 'string') return res.status(400).json({ error: 'Ese rol no es de este voluntariado' });

    const result = await db.transaction(async (tx) => {
      const up = await tx.run('UPDATE projects SET cupos = cupos + 1, updated_at=CURRENT_TIMESTAMP WHERE id=$1 AND cupos < $2',
        [req.params.id, MAX_CUPOS]);
      if (up.changes === 0) throw new SlotError(`Los cupos pueden ser hasta ${MAX_CUPOS}`);
      if (roleId) {
        const r = await tx.run('UPDATE project_roles SET cantidad = cantidad + 1 WHERE project_id=$1 AND rol_id=$2', [req.params.id, roleId]);
        if (r.changes === 0) throw new SlotError('Ese rol no es de este voluntariado');
      } else if (await tx.get('SELECT 1 AS x FROM project_roles WHERE project_id=$1 LIMIT 1', [req.params.id])) {
        throw new SlotError('Elegí a qué rol sumarle el cupo');
      }
      return null;
    }).catch((err) => {
      if (err instanceof SlotError) return err.message;
      throw err;
    });
    if (result) return res.status(400).json({ error: result });

    const rows = await db.all(`SELECT ${MANAGED_PROJECT_COLS} FROM projects WHERE id=$1`, [req.params.id]);
    res.json({ project: (await managedProjects(db, rows))[0] });
  } catch (err) {
    console.error('POST /projects/:id/slots error:', err);
    res.status(500).json({ error: 'Error al sumar el cupo' });
  }
});

// ── DELETE /api/projects/:id ──────────────────────────────────────────────
router.delete('/:id', requireAuth, requireRole('ngo'), async (req, res) => {
  try {
    const ngo = await db.get('SELECT id FROM ngos WHERE user_id=$1', [req.user.id]);
    const p = await db.get('SELECT id, foto_provider_id FROM projects WHERE id=$1 AND ngo_id=$2', [req.params.id, ngo?.id]);
    if (!p) return res.status(404).json({ error: 'Proyecto no encontrado o sin permiso' });
    // §289: los ids de Cloudinary se leen antes de borrar (los Momentos y sus fotos se van en cascada).
    const media = await db.all(
      'SELECT pm.provider_id FROM post_media pm JOIN posts po ON po.id = pm.post_id WHERE po.project_id=$1', [p.id]);
    await db.run('DELETE FROM projects WHERE id=$1', [p.id]);

    // Los archivos, después de borrar la fila y sin frenar la respuesta por un error (como el borrado de cuenta).
    if (storage.isConfigured()) {
      const ids = [p.foto_provider_id, ...media.map((m) => m.provider_id)].filter(Boolean);
      const results = await Promise.allSettled(ids.map((id) => storage.deleteImage(id)));
      const failed = results.filter((r) => r.status === 'rejected').length;
      if (failed) console.error(`DELETE /projects/:id: no se pudieron borrar ${failed} archivo(s) de Cloudinary`);
    }
    res.json({ message: 'Proyecto eliminado' });
  } catch (err) { res.status(500).json({ error: 'Error al eliminar' }); }
});

// ── POST /api/projects/:id/comments ──────────────────────────────────────

router.post('/:id/comments', requireAuth, async (req, res) => {
  try {
    const { comment } = req.body;
    // Primero el tipo y el tope (mismo tope que el comentario de una reseña): un número, objeto, array o booleano
    // reventaba en `.trim()` y daba 500. `null`/ausente pasan acá y caen en "Comentario muy corto" de abajo.
    const textErr = checkText(comment, { label: 'El comentario', max: 1000 });
    if (textErr) return res.status(400).json({ error: textErr });
    if (!comment?.trim() || comment.trim().length < 3)
      return res.status(400).json({ error: 'Comentario muy corto' });
    if (hasBadWord(comment))
      return res.status(400).json({ error: 'El comentario contiene palabras no permitidas' });

    // Proyecto inexistente: 404. Antes el INSERT fallaba por la FK y respondía 500 (REVISION B18).
    const project = await db.get('SELECT id FROM projects WHERE id=$1', [req.params.id]);
    if (!project) return res.status(404).json({ error: 'Proyecto no encontrado' });

    // id propio: ver POST / (PROJECT_ANALYSIS §40). Antes se releía "el último comentario de este
    // usuario en este proyecto" por created_at, que en SQLite empata dentro del mismo segundo.
    const commentId = randomUUID();
    await db.run(
      `INSERT INTO comments (id, project_id, user_id, comment) VALUES ($1,$2,$3,$4)`,
      [commentId, req.params.id, req.user.id, comment.trim()]
    );
    const saved = await db.get(
      `SELECT c.*, u.name AS user_name, u.avatar AS user_avatar,
              CASE WHEN e.id IS NOT NULL THEN 1 ELSE 0 END AS is_participant
       FROM comments c
       JOIN users u ON u.id = c.user_id
       LEFT JOIN enrollments e ON e.user_id = c.user_id AND e.project_id = c.project_id AND e.status = 'approved'
       WHERE c.id=$1`,
      [commentId]
    );
    res.status(201).json({ comment: saved });
  } catch (err) { res.status(500).json({ error: 'Error al comentar' }); }
});

// ── POST /api/projects/:id/ratings ────────────────────────────────────────
router.post('/:id/ratings', requireAuth, async (req, res) => {
  try {
    const { comment } = req.body;
    // Entero de 1 a 5 (también llega como "4" desde un form). Antes "abc" pasaba la validación ("abc" < 1 es
    // false) y reventaba en el CHECK; 3.5 lo guardaba SQLite y en Postgres (INTEGER) daba 500. REVISION B10.
    // toStrictInt (lib/inputs.js) es la misma regla, compartida con los cupos y horas de proyectos (B3).
    const rating = toStrictInt(req.body.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5)
      return res.status(400).json({ error: 'La calificación tiene que ser un número entero del 1 al 5' });
    if (comment != null && (typeof comment !== 'string' || comment.length > 1000))
      return res.status(400).json({ error: 'El comentario tiene que ser un texto de hasta 1000 caracteres' });
    // Mismo filtro que los comentarios del proyecto (PROJECT_ANALYSIS §104); antes las reseñas no pasaban por él.
    if (comment && hasBadWord(comment))
      return res.status(400).json({ error: 'El comentario contiene palabras no permitidas' });

    // Validación de participación aprobada para calificar
    const enrollment = await db.get(
      'SELECT id FROM enrollments WHERE user_id=$1 AND project_id=$2 AND status=$3',
      [req.user.id, req.params.id, 'approved']
    );
    if (!enrollment) {
      return res.status(403).json({ error: 'Solo voluntarios que hayan participado con inscripción aprobada pueden calificar' });
    }

    // Upsert atómico sobre UNIQUE(user_id, project_id) (está en el esquema desde el principio). Antes era
    // "SELECT ¿ya calificó?" + UPDATE o INSERT: dos primeras calificaciones simultáneas pasaban las dos el
    // SELECT, la segunda chocaba con el UNIQUE y respondía 500 (PROJECT_ANALYSIS §154). Re-calificar pisa
    // nota y comentario y conserva id y created_at, como el UPDATE de antes. Mismo SQL en los dos motores.
    await db.run(
      `INSERT INTO ratings (project_id, user_id, rating, comment) VALUES ($1,$2,$3,$4)
       ON CONFLICT (user_id, project_id) DO UPDATE SET rating = excluded.rating, comment = excluded.comment`,
      [req.params.id, req.user.id, rating, comment]
    );
    res.json({ message: 'Calificación guardada' });
  } catch (err) { res.status(500).json({ error: 'Error al calificar' }); }
});

module.exports = router;
// Exportadas aparte para poder testearlas de forma aislada (mismo patrón
// que insertMessage en routes/messages.js).
module.exports.validateProject = validateProject;
// fmt (title/description/latitude/longitude/modality, etc.) también se
// exporta para que otros routers que devuelven proyectos (ej. follows.js)
// reusen la misma función en vez de mantener una copia — evita que las dos
// queden desincronizadas cuando se agrega un campo nuevo acá.
module.exports.fmt = fmt;
module.exports.RATINGS_SELECT = RATINGS_SELECT;
module.exports.SKILL_TO_ROLE = SKILL_TO_ROLE;   // para el test que exige un rol por habilidad del catálogo (§280)

// ── GET /api/projects/:id/kpis ────────────────────────────────────────────
router.get('/:id/kpis', async (req, res) => {
  try {
    const kpis = await db.all(
      `SELECT ${KPI_COLS} FROM kpis WHERE project_id=$1 ORDER BY created_at DESC`,
      [req.params.id]
    );
    res.json({ kpis });
  } catch (err) { res.status(500).json({ error: 'Error al obtener KPIs' }); }
});

// ── POST /api/projects/:id/kpis ───────────────────────────────────────────
router.post('/:id/kpis', requireAuth, requireRole('ngo'), async (req, res) => {
  try {
    const ngo = await db.get('SELECT id FROM ngos WHERE user_id=$1', [req.user.id]);
    const project = await db.get('SELECT id FROM projects WHERE id=$1 AND ngo_id=$2', [req.params.id, ngo?.id]);
    if (!project) return res.status(403).json({ error: 'Sin permiso sobre este proyecto' });

    const { nombre, descripcion, valor, tipo_valor = 'numero', unidad, fecha } = req.body;
    const invalid = validateKpi(req.body);
    if (invalid) return res.status(400).json({ error: invalid });

    // id propio: ver POST / (PROJECT_ANALYSIS §40).
    const kpiId = randomUUID();
    await db.run(
      `INSERT INTO kpis (id, project_id, nombre, descripcion, valor, tipo_valor, unidad, fecha)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [kpiId, req.params.id, nombre.trim(), descripcion?.trim() || null,
       kpiValor(valor),
       tipo_valor, unidad?.trim() || null, fecha || null]
    );

    const kpi = await db.get(`SELECT ${KPI_COLS} FROM kpis WHERE id=$1`, [kpiId]);
    res.status(201).json({ kpi });
  } catch (err) {
    console.error('POST /kpis error:', err);
    res.status(500).json({ error: 'Error al crear KPI' });
  }
});

// ── PUT /api/projects/:id/kpis/:kpiId ────────────────────────────────────
router.put('/:id/kpis/:kpiId', requireAuth, requireRole('ngo'), async (req, res) => {
  try {
    const ngo = await db.get('SELECT id FROM ngos WHERE user_id=$1', [req.user.id]);
    const project = await db.get('SELECT id FROM projects WHERE id=$1 AND ngo_id=$2', [req.params.id, ngo?.id]);
    if (!project) return res.status(403).json({ error: 'Sin permiso' });

    const { nombre, descripcion, valor, tipo_valor, unidad, fecha } = req.body;
    const invalid = validateKpi(req.body);
    if (invalid) return res.status(400).json({ error: invalid });
    const upd = await db.run(
      `UPDATE kpis SET nombre=$1, descripcion=$2, valor=$3, tipo_valor=$4, unidad=$5, fecha=$6
       WHERE id=$7 AND project_id=$8`,
      [nombre.trim(), descripcion?.trim() || null,
       kpiValor(valor),
       tipo_valor, unidad?.trim() || null, fecha || null,
       req.params.kpiId, req.params.id]
    );
    // Si el KPI no es de ESTE proyecto (o no existe) el UPDATE no toca nada: 404. Antes se releía por id
    // sin filtrar y se respondía 200 con el KPI de otra ONG (REVISION B18).
    if (upd.changes === 0) return res.status(404).json({ error: 'KPI no encontrado en este proyecto' });
    const kpi = await db.get(`SELECT ${KPI_COLS} FROM kpis WHERE id=$1 AND project_id=$2`, [req.params.kpiId, req.params.id]);
    res.json({ kpi });
  } catch (err) { res.status(500).json({ error: 'Error al actualizar KPI' }); }
});

// ── DELETE /api/projects/:id/kpis/:kpiId ─────────────────────────────────
router.delete('/:id/kpis/:kpiId', requireAuth, requireRole('ngo'), async (req, res) => {
  try {
    const ngo = await db.get('SELECT id FROM ngos WHERE user_id=$1', [req.user.id]);
    const project = await db.get('SELECT id FROM projects WHERE id=$1 AND ngo_id=$2', [req.params.id, ngo?.id]);
    if (!project) return res.status(403).json({ error: 'Sin permiso' });
    const del = await db.run('DELETE FROM kpis WHERE id=$1 AND project_id=$2', [req.params.kpiId, req.params.id]);
    if (del.changes === 0) return res.status(404).json({ error: 'KPI no encontrado en este proyecto' });
    res.json({ message: 'KPI eliminado' });
  } catch (err) { res.status(500).json({ error: 'Error al eliminar KPI' }); }
});
