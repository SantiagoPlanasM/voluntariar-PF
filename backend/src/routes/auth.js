// src/routes/auth.js
const express = require('express');
const bcrypt = require('bcryptjs');
const { randomBytes } = require('node:crypto');
const db = require('../db');
const { signToken, requireAuth } = require('../middleware/auth');
const { closeLiveChannels } = require('../lib/sessions');
const { checkText, firstError } = require('../lib/inputs');
const { isUniqueViolation } = require('../lib/dbErrors');
const { createLimiter, take, countFailures } = require('../lib/rateLimit');
const { clientIp } = require('../lib/clientIp');
const { parsePhoto } = require('../lib/photoUpload');   // la foto en multipart, compartida con la del voluntariado (§282)
const { PROFILE_TABLE, setAvatar, discardPhoto } = require('../lib/avatar');
const storage = require('../lib/storage');   // por propiedad (storage.uploadImage), para poder reemplazarlo en tests
const email = require('../lib/email');       // por propiedad (email.sendEmail), ídem
const { accountDeletionEmail } = require('../lib/emailTemplates');
const { closingNotices, vacatedProjects, notifyPeople, notifyOwners, emailsOf } = require('../lib/projectNotices');
const { takeTurn, takeAgreements, forgetPerson } = require('../lib/deletions');
const { sendSpaced } = require('./enrollments');
const { forLog } = require('../lib/logSafe');   // S5145 (§202)
const { EMAIL_RE, validateEmail, validateName, validatePassword, tooMany, sha256, appUrl } = require('../lib/authCommon');   // §290
const { ACCOUNT_COLS, validateSignup, createAccount } = require('../lib/accounts');   // §314: compartido con Google
const { isAdmin } = require('../lib/ngoValidation');   // §317

const router = express.Router();

// ── Límite de intentos (aprobado por el usuario, PROJECT_ANALYSIS.md §103) ───────────────────────────────
// Login: solo cuentan los FALLIDOS. Por email+IP (no por email solo: cualquiera podría bloquearle la cuenta a otra
// persona) y, aparte, por IP (muchos emails desde el mismo lugar). Un login correcto limpia el de email+IP.
// Registro: por IP. Pasado el límite: 429 sin tocar la base ni bcrypt. En memoria y por proceso (lib/rateLimit).
const LOGIN_FAILS_PER_ACCOUNT = createLimiter({ max: 10, windowMs: 15 * 60 * 1000 });
const LOGIN_FAILS_PER_IP      = createLimiter({ max: 50, windowMs: 15 * 60 * 1000 });
const REGISTERS_PER_IP        = createLimiter({ max: 20, windowMs: 60 * 60 * 1000 });

// Hash de una contraseña cualquiera, para comparar contra algo cuando el email no existe (ver /login).
const DUMMY_HASH = bcrypt.hashSync('cuenta-inexistente', 10);

// ── POST /api/auth/register ────────────────────────────────────────────────
router.post('/register', async (req, res) => {
  try {
    const { wait } = take([REGISTERS_PER_IP, clientIp(req)]);
    if (wait) return tooMany(res, wait);

    const { name, email, password, role = 'volunteer', apellido } = req.body;

    const nameErr  = validateName(name);
    const emailErr = validateEmail(email);
    const passErr  = validatePassword(password);
    if (nameErr)  return res.status(400).json({ error: nameErr });
    if (emailErr) return res.status(400).json({ error: emailErr });
    if (passErr)  return res.status(400).json({ error: passErr });
    // Apellido y rol (el nombre ya pasó): lib/accounts.js, compartido con el registro de Google (§314).
    const signupErr = validateSignup({ name, apellido, role });
    if (signupErr) return res.status(400).json({ error: signupErr });

    const normEmail = email.trim().toLowerCase();
    const existing = await db.get('SELECT id FROM users WHERE email=$1', [normEmail]);
    if (existing) return res.status(409).json({ error: 'Ya existe una cuenta con ese email' });

    const hashed = await bcrypt.hash(password, 10);
    let user;
    try {
      user = await createAccount({ name, email: normEmail, passwordHash: hashed, role, apellido });
    } catch (err) {
      // Dos registros simultáneos con el mismo email pasan los dos el SELECT de arriba: el UNIQUE deja entrar
      // a uno y el otro es un 409, no un 500.
      if (isUniqueViolation(err)) return res.status(409).json({ error: 'Ya existe una cuenta con ese email' });
      throw err;
    }

    res.status(201).json({ message: 'Cuenta creada', token: signToken(user), user });
  } catch (err) {
    console.error('register error:', err);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// ── POST /api/auth/login ───────────────────────────────────────────────────
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (typeof email !== 'string' || typeof password !== 'string' || !email || !password)
      return res.status(400).json({ error: 'Email y contraseña requeridos' });

    const emailErr = validateEmail(email);
    if (emailErr) return res.status(400).json({ error: emailErr });

    // Los errores de validación (arriba) no cuentan como intento; acá ya es un intento de verdad.
    const ip = clientIp(req);
    const accountKey = `${email.trim().toLowerCase()}|${ip}`;
    const at = Date.now();   // antes de leer la contraseña: ver closeSessions (lib/sessions.js)
    const { wait, value: user } = await countFailures([[LOGIN_FAILS_PER_ACCOUNT, accountKey], [LOGIN_FAILS_PER_IP, ip]], async () => {
      const row = await db.get(
        `SELECT password, ${ACCOUNT_COLS} FROM users WHERE email=$1`,
        [email.trim().toLowerCase()]
      );
      // Mismo mensaje y mismo trabajo exista o no la cuenta (REVISION B20, decisión del usuario): antes decía
      // 'No encontramos una cuenta…' o 'Contraseña incorrecta', y un email inexistente ni calculaba el hash, así
      // que el texto y el tiempo de respuesta permitían averiguar qué emails tienen cuenta.
      const { password: hash, ...account } = row ?? { password: DUMMY_HASH };
      return (await bcrypt.compare(password, hash)) && row ? account : null;
    });
    if (wait) return tooMany(res, wait);
    if (!user) return res.status(401).json({ error: 'Email o contraseña incorrectos' });
    LOGIN_FAILS_PER_ACCOUNT.reset(accountKey);

    res.json({ message: 'Sesión iniciada', token: signToken(user, { at }), user });
  } catch (err) {
    console.error('login error:', err);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// ── GET /api/auth/me ───────────────────────────────────────────────────────
router.get('/me', requireAuth, async (req, res) => {
  try {
    const user = await db.get(`SELECT ${ACCOUNT_COLS} FROM users WHERE id=$1`, [req.user.id]);
    if (!user) return res.status(404).json({ error: 'Usuario no encontrado' });

    // Perfil extendido según rol. Lista blanca (regla 8, §153): antes `SELECT *`, y una columna nueva de
    // estas tablas (un token, datos de facturación) salía sola. Son las mismas columnas que devolvía el
    // `SELECT *`, con sus nombres en español: la forma no cambió. Una columna nueva se agrega acá a propósito.
    let profile = null;
    if (user.role === 'volunteer') {
      profile = await db.get(
        `SELECT id, user_id, nombre, apellido, descripcion, ubicacion, foto_perfil, banner, cv_url, followers,
                created_at, updated_at
         FROM voluntarios WHERE user_id=$1`, [user.id]);
      // cv_url es el public_id de un PDF privado de Cloudinary: no se expone (regla 24); solo si hay CV (§165).
      if (profile) {
        const { cv_url: cvId, ...rest } = profile;
        profile = { ...rest, has_cv: Boolean(cvId) };
      }
    } else if (user.role === 'ngo') {
      profile = await db.get(
        `SELECT id, user_id, nombre, descripcion, foto_perfil, banner, mision, alias, ubicacion, founded, followers,
                created_at, updated_at
         FROM ngos WHERE user_id=$1`, [user.id]);
    } else if (user.role === 'company') {
      profile = await db.get(
        `SELECT id, user_id, nombre, descripcion, mision, ubicacion, foto_perfil, banner, industria, followers,
                created_at, updated_at
         FROM empresas WHERE user_id=$1`, [user.id]);
    }

    // Sin fila de perfil, db.get da undefined y la clave desaparecía del JSON: `null`, como dice la doc (§158).
    // §317/§356: `is_admin` (ADMIN_EMAILS + sesión con Google) solo decide si la interfaz muestra el panel; la API lo vuelve a controlar.
    res.json({ user, profile: profile ?? null, is_admin: await isAdmin(req.user) });
  } catch (err) {
    res.status(500).json({ error: 'Error interno' });
  }
});

// ── PUT /api/auth/me ───────────────────────────────────────────────────────
/** Guarda lo que vino en `changes`; lo que no vino (undefined) queda como estaba. Toma la fila al leerla: dos guardados a la
 *  vez no se pisan. Devuelve lo mismo que setAvatar: { unused }, o null si la cuenta ya no existe. */
async function saveProfile(tx, user, { name, bio, location, avatar }) {
  const current = await tx.get('SELECT name, bio, location FROM users WHERE id=$1 FOR UPDATE', [user.id]);
  if (!current) return null;
  await tx.run(
    'UPDATE users SET name=$1, bio=$2, location=$3, updated_at=CURRENT_TIMESTAMP WHERE id=$4',
    [
      name !== undefined ? name.trim() : current.name,
      bio !== undefined ? bio : current.bio,
      location !== undefined ? location : current.location,
      user.id,
    ]
  );
  return avatar === undefined ? { unused: null } : setAvatar(tx, user, avatar);
}

router.put('/me', requireAuth, async (req, res) => {
  try {
    const { name, bio, location, avatar } = req.body;
    // `name !== undefined` (y no `if (name)`): antes "" se salteaba la validación y dejaba el nombre vacío (B12).
    if (name !== undefined) {
      const nameErr = validateName(name);
      if (nameErr) return res.status(400).json({ error: nameErr });
    }
    const textErr = firstError(
      checkText(bio, { label: 'La bio', max: 500 }),
      checkText(location, { label: 'La ubicación', max: 150 }),
      checkText(avatar, { label: 'La foto', max: 1000 }),
    );
    if (textErr) return res.status(400).json({ error: textErr });

    const saved = await db.transaction((tx) => saveProfile(tx, req.user, { name, bio, location, avatar }));
    if (!saved) return res.status(404).json({ error: 'Usuario no encontrado' });
    await discardPhoto(saved.unused, 'PUT /auth/me');
    res.json({ user: await db.get(`SELECT ${ACCOUNT_COLS} FROM users WHERE id=$1`, [req.user.id]) });
  } catch (err) {
    console.error('PUT /auth/me error:', err);
    res.status(500).json({ error: 'Error interno' });
  }
});

// ── Contraseñas: PUT /me/password, POST /forgot-password y POST /reset-password ────────────────────────────
// En routes/authPassword.js desde §290. Se monta acá para que sigan bajo /api/auth sin tocar index.js.
router.use(require('./authPassword'));
router.use(require('./authGoogle'));   // §314: POST /google y /google/register

// ── PUT /api/auth/me/photo ─────────────────────────────────────────────────
// Foto de perfil subida como archivo (multipart, campo `photo`), a Cloudinary (lib/storage.js). Un solo endpoint
// para los tres roles: la foto va siempre a users.avatar (la que muestran chat, Momentos, comentarios y reseñas) y,
// si es ONG o empresa, también a ngos/empresas.foto_perfil (el logo de su perfil). voluntarios.foto_perfil no se
// toca: users.avatar es la única foto del voluntario (PLAN_FALTANTE.md, decisión F2).
// Orden de la regla 24 de AI_RULES: sesión → límite → validar todo (cabecera real incluida) → subir fuera de la
// transacción → guardar en una transacción → borrar lo que sobra: la foto anterior o, si no se pudo guardar, la subida.
// Como Momentos (el frontend comprime antes de subir). La lectura del multipart es lib/photoUpload (§282).
const PHOTO_CHANGES_PER_USER = createLimiter({ max: 10, windowMs: 60 * 60 * 1000 });   // cada subida gasta cuota
const TOO_MANY_PHOTOS = 'Cambiaste la foto muchas veces seguidas. Esperá un rato e intentá de nuevo.';

router.put('/me/photo', requireAuth, (req, res, next) => {
  const wait = PHOTO_CHANGES_PER_USER.blocked(req.user.id);   // sin leer el archivo; se cuenta justo antes de subir
  if (wait) return tooMany(res, wait, TOO_MANY_PHOTOS);
  if (!storage.isConfigured()) {
    return res.status(503).json({ error: 'La subida de fotos no está disponible por el momento' });
  }
  next();
}, parsePhoto, async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Elegí una foto' });
    if (!storage.detectImageType(req.file.buffer)) {
      return res.status(400).json({ error: 'El archivo no es una imagen válida (JPEG, PNG o WebP)' });
    }
    const table = PROFILE_TABLE[req.user.role];
    const exists = await db.get('SELECT id FROM users WHERE id=$1', [req.user.id]);
    const profile = table ? await db.get(`SELECT id FROM ${table} WHERE user_id=$1`, [req.user.id]) : true;
    if (!exists || !profile) return res.status(404).json({ error: 'Perfil no encontrado' });

    const { wait } = take([PHOTO_CHANGES_PER_USER, req.user.id]);
    if (wait) return tooMany(res, wait, TOO_MANY_PHOTOS);
    let uploaded;
    try {
      uploaded = await storage.uploadImage(req.file.buffer, 'perfiles');
    } catch (err) {
      console.error('PUT /auth/me/photo: falló la subida a Cloudinary:', forLog(err.message));
      return res.status(502).json({ error: 'No pudimos subir la foto. Probá de nuevo en un momento.' });
    }

    const url = storage.thumbUrl(uploaded.url);   // cuadrada, 480 px: alcanza para avatares y logos
    let saved;
    try {
      saved = await db.transaction((tx) => setAvatar(tx, req.user, url, uploaded.publicId));
    } catch (err) {
      console.error('PUT /auth/me/photo: no se pudo guardar:', err);
      await discardPhoto(uploaded.publicId, 'PUT /auth/me/photo');
      return res.status(500).json({ error: 'Error al guardar la foto' });
    }
    // Si la cuenta se borró mientras se subía, lo que sobra es lo recién subido.
    await discardPhoto(saved ? saved.unused : uploaded.publicId, 'PUT /auth/me/photo');
    if (!saved) return res.status(404).json({ error: 'Perfil no encontrado' });

    res.json({ user: await db.get(`SELECT ${ACCOUNT_COLS} FROM users WHERE id=$1`, [req.user.id]) });
  } catch (err) {
    console.error('PUT /auth/me/photo error:', err);
    res.status(500).json({ error: 'Error interno' });
  }
});

// ── Borrar la propia cuenta, con confirmación por email (PROJECT_ANALYSIS.md §177) ───────────────────────────
// 1) POST /me/delete-request (con sesión): genera un código de 256 bits, guarda SOLO su hash (sha256) con vencimiento
//    en 1 hora (ISO calculado en JS: no depende del motor ni de la zona) y lo manda por email como link a
//    APP_URL/cuenta/borrar?token=…. Un pedido nuevo invalida el anterior. Sin email no hay link: si Resend no está
//    configurado (503) o falla (502), no queda nada guardado.
// 2) POST /delete-account { token } (sin sesión: el link puede abrirse en otro dispositivo): si el código existe y no
//    venció, en UNA transacción corrige los contadores que la cascada no toca (seguidores de ONG, proyectos y
//    voluntarios; cupos de sus inscripciones aprobadas) y borra el usuario: el resto cae por ON DELETE CASCADE (perfil,
//    inscripciones, mensajes, notificaciones, Momentos, follows y, si es ONG, sus proyectos). Después del COMMIT se corta
//    su chat, se les avisa a quienes contaban con esa persona o con esa ONG (lib/projectNotices) y se borran, en lo posible,
//    sus archivos de Cloudinary: el CV, su foto, las de Momentos y, si es ONG, las de sus voluntariados y los PDF de su
//    validación.
const DELETION_TTL_MS = 60 * 60 * 1000;
const DELETION_REQUESTS_PER_USER = createLimiter({ max: 3, windowMs: 60 * 60 * 1000 });
const INVALID_LINK = 'El link no es válido o ya se usó. Pedí uno nuevo desde tu perfil.';

router.post('/me/delete-request', requireAuth, async (req, res) => {
  try {
    const { wait } = take([DELETION_REQUESTS_PER_USER, req.user.id]);
    if (wait) return tooMany(res, wait, 'Pediste borrar la cuenta muchas veces seguidas. Esperá un rato.');
    const user = await db.get('SELECT id, name, email FROM users WHERE id=$1', [req.user.id]);
    if (!user) return res.status(404).json({ error: 'Usuario no encontrado' });

    const token = randomBytes(32).toString('base64url');
    const tokenHash = sha256(token);
    await db.transaction(async (tx) => {
      await tx.run('DELETE FROM account_deletion_tokens WHERE user_id=$1', [user.id]);   // un pedido nuevo invalida el anterior
      await tx.run('INSERT INTO account_deletion_tokens (token_hash, user_id, expires_at) VALUES ($1,$2,$3)',
        [tokenHash, user.id, new Date(Date.now() + DELETION_TTL_MS).toISOString()]);
    });

    // El email va DESPUÉS del COMMIT (regla 21). Si no sale, el link no sirve: se descarta.
    const { subject, html } = accountDeletionEmail({ name: user.name, link: `${appUrl()}/cuenta/borrar?token=${token}` });
    const result = await email.sendEmail({ to: user.email, subject, html });
    if (!result?.ok) {
      await db.run('DELETE FROM account_deletion_tokens WHERE token_hash=$1', [tokenHash]);
      if (result?.skipped) {
        return res.status(503).json({ error: 'No podemos mandar emails por el momento, así que no se puede confirmar el borrado.' });
      }
      return res.status(502).json({ error: 'No pudimos mandar el email. Probá de nuevo en un rato.' });
    }
    res.json({ sent: true });
  } catch (err) {
    console.error('POST /auth/me/delete-request error:', err);
    res.status(500).json({ error: 'Error interno' });
  }
});

router.post('/delete-account', async (req, res) => {
  try {
    const token = req.body?.token;
    // base64url de 32 bytes = 43 caracteres. Cualquier otra cosa ni se busca.
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return res.status(400).json({ error: INVALID_LINK });
    const tokenHash = sha256(token);
    const row = await db.get('SELECT user_id, expires_at FROM account_deletion_tokens WHERE token_hash=$1', [tokenHash]);
    if (!row) return res.status(400).json({ error: INVALID_LINK });
    if (!(Date.parse(row.expires_at) > Date.now())) {
      await db.run('DELETE FROM account_deletion_tokens WHERE token_hash=$1', [tokenHash]);
      return res.status(400).json({ error: 'El link venció. Pedí uno nuevo desde tu perfil.' });
    }
    const userId = row.user_id;

    // Archivos a limpiar en Cloudinary DESPUÉS del COMMIT (la cascada borra las filas que los referencian).
    const cv = await db.get('SELECT cv_url FROM voluntarios WHERE user_id=$1', [userId]);
    const media = await db.all(
      `SELECT pm.provider_id FROM post_media pm
       JOIN posts po ON po.id = pm.post_id
       LEFT JOIN projects pr ON pr.id = po.project_id
       LEFT JOIN ngos n ON n.id = pr.ngo_id
       WHERE po.user_id = $1 OR n.user_id = $1`, [userId]);
    // §289: y la foto propia de cada voluntariado de la ONG (§282), que también se va en cascada.
    const projectPhotos = await db.all(
      `SELECT pr.foto_provider_id AS provider_id FROM projects pr JOIN ngos n ON n.id = pr.ngo_id
       WHERE n.user_id = $1 AND pr.foto_provider_id IS NOT NULL`, [userId]);
    // §317: los PDF de la validación de la ONG (privados), que también se van en cascada.
    const validationDocs = await db.all(
      `SELECT nv.estatuto_id, nv.constancia_id FROM ngo_validaciones nv JOIN ngos n ON n.id = nv.ngo_id WHERE n.user_id = $1`, [userId]);

    let deleted = false;
    let avatarId;
    let closing;   // si es una ONG: los avisos para las personas anotadas en sus voluntariados
    let vacated;   // si es una persona: los voluntariados que contaban con ella
    await db.transaction(async (tx) => {
      await takeTurn(tx);
      // La cuenta primero: nadie le ata nada nuevo (otra postulación, una entrevista) mientras se borra. Después sus
      // postulaciones y recién ahí los voluntariados, el mismo orden que una decisión de la ONG (applyDecision en
      // routes/enrollments.js): si hay una en curso, la espera y lee cómo quedó. Se toman y no se borran: se van al final, con
      // la cuenta. Borrarlas acá se lleva sus entrevistas, que quien cancela un voluntariado toma después de él.
      const account = await tx.get('SELECT avatar_provider_id FROM users WHERE id=$1 FOR UPDATE', [userId]);
      avatarId = account?.avatar_provider_id;   // leída acá y no antes: si se estaba cambiando la foto, es la que quedó
      closing = await closingNotices(tx, userId);
      const enrollments = await tx.all('SELECT project_id, status FROM enrollments WHERE user_id=$1 FOR UPDATE', [userId]);
      const approvedIn = enrollments.filter((e) => e.status === 'approved').map((e) => e.project_id);
      // Contadores que la cascada no corrige (los CHECK >= 0 se respetan: nunca baja de 0).
      await tx.run(`UPDATE ngos SET followers = followers - 1
                    WHERE followers > 0 AND id IN (SELECT ngo_id FROM ngo_follows WHERE user_id = $1)`, [userId]);
      await tx.run(`UPDATE projects SET followers = followers - 1
                    WHERE followers > 0 AND id IN (SELECT project_id FROM project_follows WHERE user_id = $1)`, [userId]);
      await tx.run(`UPDATE voluntarios SET followers = followers - 1
                    WHERE followers > 0 AND user_id IN (SELECT following_id FROM volunteer_follows WHERE follower_id = $1)`, [userId]);
      await tx.run('UPDATE projects SET cupos_ocupados = cupos_ocupados - 1 WHERE cupos_ocupados > 0 AND id = ANY($1)', [approvedIn]);
      vacated = await vacatedProjects(tx, approvedIn);
      await takeAgreements(tx, userId);
      await forgetPerson(tx, userId);
      const del = await tx.run('DELETE FROM users WHERE id=$1', [userId]);
      deleted = del.changes === 1;
    });
    if (!deleted) return res.status(400).json({ error: INVALID_LINK });
    await closeLiveChannels(userId);   // sus tokens ya no sirven (currentSession); esto corta el chat que tuviera abierto
    await Promise.all([notifyOwners(vacated), ...closing.map(notifyPeople)]);

    if (storage.isConfigured()) {
      const jobs = [];
      if (cv?.cv_url) jobs.push(storage.deletePdf(cv.cv_url));
      for (const v of validationDocs) jobs.push(storage.deletePdf(v.estatuto_id), storage.deletePdf(v.constancia_id));
      for (const m of [...media, ...projectPhotos, { provider_id: avatarId }]) if (m.provider_id) jobs.push(storage.deleteImage(m.provider_id));
      const results = await Promise.allSettled(jobs);
      const failed = results.filter((r) => r.status === 'rejected').length;
      if (failed) console.error(`POST /auth/delete-account: no se pudieron borrar ${failed} archivo(s) de Cloudinary`);
    }
    res.json({ deleted: true });

    void sendSpaced(closing.flatMap(emailsOf), (m) => email.sendEmail(m));   // de a uno y sin que la respuesta los espere; nunca rechaza
  } catch (err) {
    console.error('POST /auth/delete-account error:', err);
    res.status(500).json({ error: 'No pudimos borrar la cuenta. Probá de nuevo.' });
  }
});

module.exports = router;
// Exportadas aparte para poder testearlas de forma aislada, sin pegarle a la
// API completa (mismo patrón que insertMessage en routes/messages.js).
module.exports.validateEmail = validateEmail;
module.exports.EMAIL_RE = EMAIL_RE;
module.exports.validateName = validateName;
module.exports.validatePassword = validatePassword;
