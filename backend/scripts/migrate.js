// scripts/migrate.js
require('dotenv').config();
const db = require('../src/db');
const { connectionMessage } = require('../src/lib/dbErrors');

// Un pago de Mercado Pago acredita una sola fila de `donaciones`: con dos avisos del mismo pago a la vez, la base deja
// entrar a uno (los NULL no chocan). Si ya hubiera pagos repetidos, el índice no se puede crear: se dice cuáles son y se
// sigue, porque sin migración no arranca la API. Se vuelve a intentar en cada corrida.
async function createPaymentIndex() {
  const repeated = await db.all(
    `SELECT external_payment_id AS pago, COUNT(*) AS filas FROM donaciones WHERE external_payment_id IS NOT NULL
     GROUP BY external_payment_id HAVING COUNT(*) > 1 ORDER BY external_payment_id`);
  if (repeated.length > 0) {
    console.warn('  ⚠️  Falta el índice idx_donaciones_pago: hay pagos en más de una donación. Dejá una fila de cada uno y volvé a migrar: '
      + repeated.map((r) => `${r.pago} (${r.filas} filas)`).join(', '));
    return;
  }
  await db.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_donaciones_pago ON donaciones(external_payment_id)');
  console.log('  ✅ Índice: idx_donaciones_pago');
}

// Quien donó puede borrar su cuenta: la donación queda, con `user_id` en NULL. Es plata de una ONG: explica lo recaudado,
// y una devolución que llegue después tiene que poder restar. Una base de antes de 2026-12-23 la borraba con la cuenta.
// Es la única restricción que se cambia en vez de agregarse (excepción a la regla 12, decisión del dueño). Va en un solo
// ALTER, para que no quede a medias, y solo si hace falta.
async function keepDonationsWithoutUser() {
  const old = await db.get(
    `SELECT quote_ident(conname) AS name FROM pg_constraint
     WHERE contype = 'f' AND conrelid = 'donaciones'::regclass AND confrelid = 'users'::regclass AND confdeltype <> 'n'`);
  if (!old) return;
  await db.query(
    `ALTER TABLE donaciones ALTER COLUMN user_id DROP NOT NULL, DROP CONSTRAINT ${old.name},
       ADD FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL`);
  console.log('  ✅ Donaciones: quedan aunque se borre la cuenta de quien donó');
}

async function migrate() {
  console.log('🔧 Ejecutando migraciones...');

  const UUID_PK = 'TEXT PRIMARY KEY DEFAULT gen_random_uuid()';
  const NOW     = 'TIMESTAMPTZ DEFAULT NOW()';

  const tables = [

    // ── 1. USUARIOS — base de autenticación ───────────────────────────────
    `CREATE TABLE IF NOT EXISTS users (
      id          ${UUID_PK},
      name        TEXT NOT NULL,
      email       TEXT NOT NULL UNIQUE,
      password    TEXT NOT NULL,
      role        TEXT NOT NULL DEFAULT 'volunteer'
                    CHECK(role IN ('volunteer','ngo','company')),
      avatar      TEXT,
      bio         TEXT,
      location    TEXT,
      created_at  ${NOW},
      updated_at  ${NOW}
    )`,

    // ── 2. CATEGORÍAS — tabla normalizada ─────────────────────────────────
    `CREATE TABLE IF NOT EXISTS categorias (
      id          ${UUID_PK},
      nombre      TEXT NOT NULL UNIQUE,
      descripcion TEXT,
      icono       TEXT,
      created_at  ${NOW}
    )`,

    // ── 3. HABILIDADES ────────────────────────────────────────────────────
    `CREATE TABLE IF NOT EXISTS habilidades (
      id          ${UUID_PK},
      nombre      TEXT NOT NULL UNIQUE,
      descripcion TEXT,
      created_at  ${NOW}
    )`,

    // ── 4. ONGs ───────────────────────────────────────────────────────────
    `CREATE TABLE IF NOT EXISTS ngos (
      id              ${UUID_PK},
      user_id         TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      nombre          TEXT NOT NULL,
      descripcion     TEXT,
      foto_perfil     TEXT,
      banner          TEXT,
      mision          TEXT,
      alias           TEXT UNIQUE,
      ubicacion       TEXT,
      founded         TEXT,
      followers       INTEGER DEFAULT 0 CHECK(followers >= 0),
      created_at      ${NOW},
      updated_at      ${NOW}
    )`,

    // ── 5. EMPRESAS ───────────────────────────────────────────────────────
    `CREATE TABLE IF NOT EXISTS empresas (
      id              ${UUID_PK},
      user_id         TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      nombre          TEXT NOT NULL,
      descripcion     TEXT,
      mision          TEXT,
      ubicacion       TEXT,
      foto_perfil     TEXT,
      banner          TEXT,
      industria       TEXT,
      followers       INTEGER DEFAULT 0 CHECK(followers >= 0),
      created_at      ${NOW},
      updated_at      ${NOW}
    )`,

    // ── 6. VOLUNTARIOS — perfil extendido ─────────────────────────────────
    `CREATE TABLE IF NOT EXISTS voluntarios (
      id              ${UUID_PK},
      user_id         TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      nombre          TEXT NOT NULL,
      apellido        TEXT NOT NULL,
      descripcion     TEXT,
      ubicacion       TEXT,
      foto_perfil     TEXT,
      banner          TEXT,
      cv_url          TEXT,
      created_at      ${NOW},
      updated_at      ${NOW}
    )`,

    // ── 7. EMPLEADOS DE ONG ───────────────────────────────────────────────
    `CREATE TABLE IF NOT EXISTS empleados (
      id              ${UUID_PK},
      ngo_id          TEXT NOT NULL REFERENCES ngos(id) ON DELETE CASCADE,
      nombre          TEXT NOT NULL,
      apellido        TEXT NOT NULL,
      email           TEXT NOT NULL,
      foto_perfil     TEXT,
      rol             TEXT NOT NULL DEFAULT 'coordinador'
                        CHECK(rol IN ('coordinador','comunicador','admin','otro')),
      created_at      ${NOW}
    )`,

    // ── 8. VOLUNTARIADOS ─────────────────────────────────────────────────
    `CREATE TABLE IF NOT EXISTS projects (
      id                  ${UUID_PK},
      ngo_id              TEXT NOT NULL REFERENCES ngos(id) ON DELETE CASCADE,
      titulo              TEXT NOT NULL,
      descripcion         TEXT NOT NULL,
      descripcion_full    TEXT,
      foto_perfil         TEXT,
      banner              TEXT,
      alias               TEXT UNIQUE,
      tipo                TEXT NOT NULL DEFAULT 'fugaz'
                            CHECK(tipo IN ('fugaz','sostenido')),
      status              TEXT NOT NULL DEFAULT 'active'
                            CHECK(status IN ('active','completed','cancelled')),
      ubicacion           TEXT NOT NULL,
      fecha_inicio        TEXT,
      fecha_fin           TEXT,
      cupos               INTEGER NOT NULL DEFAULT 0 CHECK(cupos >= 0),
      cupos_ocupados      INTEGER NOT NULL DEFAULT 0 CHECK(cupos_ocupados >= 0),
      meta_financiera     REAL DEFAULT 0 CHECK(meta_financiera >= 0),
      recaudado           REAL DEFAULT 0 CHECK(recaudado >= 0),
      costo               REAL DEFAULT 0 CHECK(costo >= 0),
      horas_semanales     INTEGER CHECK(horas_semanales IS NULL OR horas_semanales > 0),
      duracion            TEXT,
      followers           INTEGER DEFAULT 0 CHECK(followers >= 0),
      latitud             REAL,
      longitud            REAL,
      modalidad           TEXT DEFAULT 'presencial',
      created_at          ${NOW},
      updated_at          ${NOW}
    )`,

    // ── 9. REQUISITOS — tabla normalizada (reemplaza JSON) ────────────────
    `CREATE TABLE IF NOT EXISTS requisitos (
      id              ${UUID_PK},
      project_id      TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      descripcion     TEXT NOT NULL,
      cantidad        INTEGER DEFAULT 1 CHECK(cantidad > 0),
      tipo            TEXT DEFAULT 'general',
      created_at      ${NOW}
    )`,

    // ── 10. ROLES DE VOLUNTARIADO (tabla normalizada) ─────────────────────
    `CREATE TABLE IF NOT EXISTS roles (
      id          ${UUID_PK},
      nombre      TEXT NOT NULL UNIQUE,
      descripcion TEXT,
      created_at  ${NOW}
    )`,

    // ── 11. KPIs ─────────────────────────────────────────────────────────
    `CREATE TABLE IF NOT EXISTS kpis (
      id              ${UUID_PK},
      project_id      TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      nombre          TEXT NOT NULL,
      descripcion     TEXT,
      valor           REAL,
      tipo_valor      TEXT DEFAULT 'numero'
                        CHECK(tipo_valor IN ('numero','porcentaje','texto','booleano')),
      unidad          TEXT,
      fecha           TEXT,
      created_at      ${NOW}
    )`,

    // ── 12. INSCRIPCIONES (enrollments) ───────────────────────────────────
    `CREATE TABLE IF NOT EXISTS enrollments (
      id              ${UUID_PK},
      user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      project_id      TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      status          TEXT NOT NULL DEFAULT 'pending'
                        CHECK(status IN ('pending','approved','rejected','cancelled')),
      mensaje         TEXT,
      horas_realizadas REAL DEFAULT 0 CHECK(horas_realizadas >= 0),
      created_at      ${NOW},
      updated_at      ${NOW},
      UNIQUE(user_id, project_id)
    )`,

    // ── 13. DONACIONES ────────────────────────────────────────────────────
    `CREATE TABLE IF NOT EXISTS donaciones (
      id              ${UUID_PK},
      user_id         TEXT REFERENCES users(id) ON DELETE SET NULL,
      project_id      TEXT REFERENCES projects(id) ON DELETE SET NULL,
      ngo_id          TEXT REFERENCES ngos(id) ON DELETE SET NULL,
      monto           REAL NOT NULL CHECK(monto > 0),
      fecha           ${NOW},
      estado          TEXT NOT NULL DEFAULT 'completada'
                        CHECK(estado IN ('pendiente','completada','fallida','reembolsada')),
      created_at      ${NOW}
    )`,

    // ── 14. REUNIONES VIRTUALES ───────────────────────────────────────────
    `CREATE TABLE IF NOT EXISTS reuniones (
      id              ${UUID_PK},
      empleado_id     TEXT REFERENCES empleados(id) ON DELETE SET NULL,
      user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      project_id      TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      fecha           TEXT NOT NULL,
      horario         TEXT NOT NULL,
      link            TEXT,
      estado          TEXT NOT NULL DEFAULT 'programada'
                        CHECK(estado IN ('programada','realizada','cancelada')),
      created_at      ${NOW}
    )`,

    // ── 15. COMENTARIOS ───────────────────────────────────────────────────
    `CREATE TABLE IF NOT EXISTS comments (
      id          ${UUID_PK},
      project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      comment     TEXT NOT NULL,
      created_at  ${NOW}
    )`,

    // ── 16. CALIFICACIONES ────────────────────────────────────────────────
    `CREATE TABLE IF NOT EXISTS ratings (
      id          ${UUID_PK},
      project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      rating      INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
      comment     TEXT,
      created_at  ${NOW},
      UNIQUE(user_id, project_id)
    )`,

    // ── 17. NOTIFICACIONES ────────────────────────────────────────────────
    `CREATE TABLE IF NOT EXISTS notifications (
      id          ${UUID_PK},
      user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type        TEXT NOT NULL,
      title       TEXT NOT NULL,
      body        TEXT,
      read        BOOLEAN DEFAULT false,
      data        JSONB,
      created_at  ${NOW}
    )`,

    // ── 17b. MENSAJES — chat 1 a 1 ─────────────────────────────────────────
    `CREATE TABLE IF NOT EXISTS messages (
      id           ${UUID_PK},
      sender_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      receiver_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      body         TEXT NOT NULL,
      read         BOOLEAN DEFAULT false,
      created_at   ${NOW}
    )`,

    // ── 17c. FAQS — Chatbot simple sin IA ──────────────────────────────────
    // Agregada 2026-09 (roadmap punto 9). Sin embeddings ni proveedor de IA:
    // el matching se hace por keywords en el controlador (routes/faqs.js).
    `CREATE TABLE IF NOT EXISTS faqs (
      id          ${UUID_PK},
      categoria   TEXT,
      pregunta    TEXT NOT NULL,
      respuesta   TEXT NOT NULL,
      keywords    TEXT NOT NULL,
      orden       INTEGER DEFAULT 0,
      activo      BOOLEAN DEFAULT true,
      created_at  ${NOW}
    )`,

    // ══ TABLAS INTERMEDIAS N:M ════════════════════════════════════════════

    // ── 18. ONG × Categoría ───────────────────────────────────────────────
    `CREATE TABLE IF NOT EXISTS ngo_categorias (
      ngo_id      TEXT NOT NULL REFERENCES ngos(id) ON DELETE CASCADE,
      categoria_id TEXT NOT NULL REFERENCES categorias(id) ON DELETE CASCADE,
      PRIMARY KEY (ngo_id, categoria_id)
    )`,

    // ── 18b. Empresa × Categoría ─────────────────────────────────────────
    // Agregada 2026-09: materialización del rol `company` (antes solo tenía
    // perfil en `empresas`, sin categorías de interés como sí tiene `ngos`
    // vía `ngo_categorias`). Aditiva — no toca ninguna tabla existente.
    `CREATE TABLE IF NOT EXISTS empresa_categorias (
      empresa_id   TEXT NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
      categoria_id TEXT NOT NULL REFERENCES categorias(id) ON DELETE CASCADE,
      PRIMARY KEY (empresa_id, categoria_id)
    )`,

    // ── 19. Voluntariado × Categoría ──────────────────────────────────────
    `CREATE TABLE IF NOT EXISTS project_categorias (
      project_id   TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      categoria_id TEXT NOT NULL REFERENCES categorias(id) ON DELETE CASCADE,
      PRIMARY KEY (project_id, categoria_id)
    )`,

    // ── 20. Voluntariado × Roles necesitados ──────────────────────────────
    `CREATE TABLE IF NOT EXISTS project_roles (
      project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      rol_id      TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
      cantidad    INTEGER DEFAULT 1 CHECK(cantidad > 0),
      PRIMARY KEY (project_id, rol_id)
    )`,

    // ── 21. Voluntario × Habilidades ──────────────────────────────────────
    `CREATE TABLE IF NOT EXISTS voluntario_habilidades (
      user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      habilidad_id  TEXT NOT NULL REFERENCES habilidades(id) ON DELETE CASCADE,
      nivel         TEXT DEFAULT 'basico'
                      CHECK(nivel IN ('basico','intermedio','avanzado')),
      PRIMARY KEY (user_id, habilidad_id)
    )`,

    // ── 22. Empresa × Voluntariado (patrocinio RSE) ────────────────────────
    `CREATE TABLE IF NOT EXISTS empresa_voluntariados (
      empresa_id  TEXT NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
      project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      aporte      REAL DEFAULT 0 CHECK(aporte >= 0),
      created_at  ${NOW},
      PRIMARY KEY (empresa_id, project_id)
    )`,

    // ── 23. Seguidores de ONGs ────────────────────────────────────────────
    `CREATE TABLE IF NOT EXISTS ngo_follows (
      user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      ngo_id      TEXT NOT NULL REFERENCES ngos(id) ON DELETE CASCADE,
      created_at  ${NOW},
      PRIMARY KEY (user_id, ngo_id)
    )`,

    // ── 24. Seguidores de Proyectos ───────────────────────────────────────
    `CREATE TABLE IF NOT EXISTS project_follows (
      user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      created_at  ${NOW},
      PRIMARY KEY (user_id, project_id)
    )`,

    // ── 25. Seguidores entre Voluntarios ──────────────────────────────────
    `CREATE TABLE IF NOT EXISTS volunteer_follows (
      follower_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      following_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at   ${NOW},
      PRIMARY KEY (follower_id, following_id),
      CHECK (follower_id != following_id)
    )`,

    // ── 26. Publicaciones ("Momentos") ────────────────────────────────────
    // Fotos que suben quienes participaron de un voluntariado (o la ONG dueña), estilo Instagram.
    // FK reales con CASCADE (no la tabla `media` polimórfica del roadmap): al borrar un post, un
    // proyecto o un usuario no quedan fotos ni likes huérfanos. Ver PROJECT_ANALYSIS.md §43.
    `CREATE TABLE IF NOT EXISTS posts (
      id          ${UUID_PK},
      user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      caption     TEXT,
      created_at  ${NOW}
    )`,

    // ── 27. Fotos de una publicación ──────────────────────────────────────
    // provider_id = public_id de Cloudinary (para poder borrar el archivo); NO se expone por la API.
    `CREATE TABLE IF NOT EXISTS post_media (
      id          ${UUID_PK},
      post_id     TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      url         TEXT NOT NULL,
      provider_id TEXT NOT NULL,
      position    INTEGER NOT NULL DEFAULT 0,
      width       INTEGER,
      height      INTEGER,
      created_at  ${NOW}
    )`,

    // ── 28. Likes de publicaciones ────────────────────────────────────────
    `CREATE TABLE IF NOT EXISTS post_likes (
      post_id     TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at  ${NOW},
      PRIMARY KEY (post_id, user_id)
    )`,

    // ── 29. Links para borrar la propia cuenta (2026-10-16, PROJECT_ANALYSIS.md §177) ─────
    // Se guarda SOLO el hash (sha256) del código que va en el email. `expires_at` es un ISO calculado en JS, no la
    // hora de la base: así la comparación no depende del motor ni de la zona horaria.
    `CREATE TABLE IF NOT EXISTS account_deletion_tokens (
      token_hash  TEXT PRIMARY KEY,
      user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at  TEXT NOT NULL,
      created_at  ${NOW}
    )`,

    // ── 30. Cuenta de Mercado Pago de cada ONG (Marketplace, 2026-10-18, PROJECT_ANALYSIS.md §216) ────────────────
    // Los tokens van CIFRADOS (lib/tokenCrypto.js, AES-256-GCM con el ngo_id como dato asociado): nunca en claro.
    // `mp_user_id` UNIQUE: una cuenta de Mercado Pago es de una sola ONG, así un aviso de pago se atribuye sin dudas.
    // `origen` 'manual' = cargada con scripts/vincular-mp-manual.js (sin refresh token ni vencimiento conocido).
    // `version` sube en cada cambio de tokens: la renovación hace compare-and-swap sobre ella (§217).
    // `expires_at` es un ISO calculado en JS, como en account_deletion_tokens.
    `CREATE TABLE IF NOT EXISTS ngo_cuentas_mp (
      ngo_id                TEXT PRIMARY KEY REFERENCES ngos(id) ON DELETE CASCADE,
      mp_user_id            TEXT NOT NULL UNIQUE,
      access_token_cifrado  TEXT NOT NULL,
      refresh_token_cifrado TEXT,
      expires_at            TEXT,
      estado                TEXT NOT NULL DEFAULT 'activa' CHECK(estado IN ('activa','requiere_reconexion')),
      origen                TEXT NOT NULL DEFAULT 'oauth' CHECK(origen IN ('oauth','manual')),
      version               INTEGER NOT NULL DEFAULT 1,
      created_at            ${NOW},
      updated_at            ${NOW}
    )`,

    // ── 31. `state` del OAuth de Mercado Pago (§216): SOLO el hash, de un solo uso, 10 minutos, a lo sumo uno por ONG.
    `CREATE TABLE IF NOT EXISTS mp_oauth_states (
      state_hash  TEXT PRIMARY KEY,
      ngo_id      TEXT NOT NULL REFERENCES ngos(id) ON DELETE CASCADE,
      expires_at  TEXT NOT NULL,
      created_at  ${NOW}
    )`,

    // ── 32. Links de "¿Olvidaste tu contraseña?" (2026-10-29, PROJECT_ANALYSIS.md §275) ─────
    // Igual que account_deletion_tokens: SOLO el hash (sha256) del código del email, vence en 1 hora (ISO calculado en
    // JS) y sirve una vez. Un pedido nuevo borra los anteriores del mismo usuario.
    `CREATE TABLE IF NOT EXISTS password_reset_tokens (
      token_hash  TEXT PRIMARY KEY,
      user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at  TEXT NOT NULL,
      created_at  ${NOW}
    )`,
  ];

  // ── Crear tablas ──────────────────────────────────────────────────────────
  for (const sql of tables) {
    await db.query(sql);
    // Extraer nombre de tabla para el log
    const match = sql.match(/CREATE TABLE IF NOT EXISTS (\w+)/i);
    console.log(`  ✅ Tabla: ${match ? match[1] : '?'}`);
  }

  // ── Migraciones aditivas de columnas (ALTER TABLE) ─────────────────────────
  // Cada columna se agrega solo si todavía no existe: `migrate.js` se puede correr las veces que sea.
  console.log('\n🧩 Migraciones aditivas...');

  // Solo en el schema actual (el del search_path): si otro schema de la misma base
  // ya tiene la columna, igual hay que agregarla acá (PROJECT_ANALYSIS.md §50).
  async function columnExists(table, column) {
    const row = await db.get(
      `SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name=$1 AND column_name=$2`,
      [table, column]
    );
    return !!row;
  }

  async function addColumnIfNotExists(table, column, definition) {
    if (await columnExists(table, column)) return;
    await db.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    console.log(`  ✅ Columna agregada: ${table}.${column}`);
  }

  // Agregadas 2026-09 para el Sistema de Patrocinio (empresa ↔ proyecto):
  // `empresa_voluntariados` solo tenía `aporte`, sin forma de distinguir una
  // propuesta pendiente de una aceptada o rechazada.
  await addColumnIfNotExists('empresa_voluntariados', 'estado',
    `TEXT NOT NULL DEFAULT 'propuesto' CHECK(estado IN ('propuesto','aceptado','rechazado'))`);
  await addColumnIfNotExists('empresa_voluntariados', 'mensaje', 'TEXT');
  await addColumnIfNotExists('empresa_voluntariados', 'updated_at', NOW);

  // Agregadas 2026-09 para geolocalización y modalidad de voluntariados:
  await addColumnIfNotExists('projects', 'latitud', 'REAL');
  await addColumnIfNotExists('projects', 'longitud', 'REAL');
  // §285 (2026-10-29): datos de transparencia que carga la ONG (públicos a propósito; no es una verificación).
  await addColumnIfNotExists('ngos', 'cuit', 'TEXT');                // XX-XXXXXXXX-X, con dígito verificador válido
  await addColumnIfNotExists('ngos', 'transparencia_url', 'TEXT');   // https:// a balances, estatuto o memoria
  // §282 (2026-10-29): el id de Cloudinary de la foto del voluntariado, para borrar la anterior al reemplazarla.
  // NULL = sin foto subida acá (o una URL externa vieja). Nunca sale en la API.
  await addColumnIfNotExists('projects', 'foto_provider_id', 'TEXT');
  await addColumnIfNotExists('projects', 'modalidad', "TEXT DEFAULT 'presencial'");
  // §291 (2026-10-30): teléfono de contacto opcional de la postulación (lo pidió FONBEC). Dato personal: la ONG lo ve
  // solo con la postulación pendiente o aprobada. NULL = no lo dejó.
  await addColumnIfNotExists('enrollments', 'telefono', 'TEXT');
  // §297 (2026-10-30): qué parte de la foto se ve cuando la tarjeta la recorta (la elige la ONG).
  await addColumnIfNotExists('projects', 'foto_posicion', "TEXT DEFAULT 'centro' CHECK(foto_posicion IN ('arriba','centro','abajo'))");

  // Agregada 2026-09: contador de seguidores en voluntarios (mismo patrón que ngos.followers)
  await addColumnIfNotExists('voluntarios', 'followers', 'INTEGER DEFAULT 0');

  // Agregadas 2026-10-16 para las donaciones con Mercado Pago (PROJECT_ANALYSIS.md §170, BACKEND_ROADMAP §1.4).
  // OJO: `donaciones.estado` tiene DEFAULT 'completada': todo INSERT de una donación pone 'pendiente' explícito.
  await addColumnIfNotExists('donaciones', 'external_id', 'TEXT');            // id de la preferencia de Checkout Pro
  await addColumnIfNotExists('donaciones', 'external_payment_id', 'TEXT');    // id del pago que la acreditó
  await addColumnIfNotExists('donaciones', 'external_status', 'TEXT');        // último estado informado por Mercado Pago
  await addColumnIfNotExists('donaciones', 'moneda', "TEXT DEFAULT 'ARS'");
  // Agregada 2026-10-18 (Marketplace, PROJECT_ANALYSIS.md §217): la cuenta de Mercado Pago (mp_user_id de la ONG) con
  // la que se creó la preferencia. NULL = cobrada con la cuenta de la aplicación (donaciones de antes de §217). La
  // conciliación y el webhook solo aceptan un pago leído con ESA misma cuenta.
  await addColumnIfNotExists('donaciones', 'cobrador_mp_user_id', 'TEXT');
  // Agregada 2026-12-22 (dos pagos aprobados de la misma donación): cada pago tiene su fila. NULL = la donación que creó
  // la persona; en las demás, a cuál corresponde ese otro pago.
  await addColumnIfNotExists('donaciones', 'donacion_original_id', 'TEXT REFERENCES donaciones(id) ON DELETE SET NULL');
  // Agregadas 2026-10-29 (entrevistas, PROJECT_ANALYSIS.md §261, docs/archivo/PLAN_ENTREVISTAS.md): una entrevista es una
  // reunión atada a una postulación. Cancelar la postulación la borra (DELETE), y con ella sus entrevistas.
  await addColumnIfNotExists('reuniones', 'enrollment_id', 'TEXT REFERENCES enrollments(id) ON DELETE CASCADE');
  await addColumnIfNotExists('reuniones', 'lugar', 'TEXT');
  await addColumnIfNotExists('reuniones', 'nota', 'TEXT');
  await addColumnIfNotExists('reuniones', 'updated_at', NOW);
  // Agregada 2026-11-09 (login con Google, PROJECT_ANALYSIS.md §314): el `sub` de la cuenta de Google vinculada (su id
  // estable; el mail puede cambiar). NULL = sin Google. Único: una cuenta de Google entra a una sola cuenta.
  await addColumnIfNotExists('users', 'google_sub', 'TEXT');
  // Agregada 2026-12-01 (cerrar sesiones, PROJECT_ANALYSIS.md §358): desde cuándo valen los tokens de la cuenta, en ms
  // (BIGINT: en Postgres llega como string). NULL = nunca se cerraron. Lo usa lib/sessions.js.
  await addColumnIfNotExists('users', 'sesiones_desde', 'BIGINT');
  // Agregada 2026-12-23: el id de Cloudinary de la foto de perfil subida (la de `avatar`), para borrarla cuando deja de
  // usarse. NULL = la foto es una URL, o se subió antes de esta fecha. Como los demás ids de archivos, nunca sale por la API.
  await addColumnIfNotExists('users', 'avatar_provider_id', 'TEXT');
  // Agregadas 2026-11-09 (cuándo es un voluntariado, PROJECT_ANALYSIS.md §315): hora de inicio y de fin ("HH:MM", hora
  // de Argentina), opcionales. Van con projects.fecha_inicio / fecha_fin, que existían desde el principio sin uso.
  await addColumnIfNotExists('projects', 'hora_inicio', 'TEXT');
  await addColumnIfNotExists('projects', 'hora_fin', 'TEXT');
  // Agregada 2026-11-10 (validación de ONG, PROJECT_ANALYSIS.md §317; DESIGN.md "Validación de ONGs"): una por ONG.
  // estatuto_id / constancia_id son public_id de PDF PRIVADOS de Cloudinary (como el CV): nunca salen por la API.
  // "Validada" es solo la insignia; se calcula con EXISTS (lib/ngoValidation.js), no se guarda en ngos.
  await db.query(`CREATE TABLE IF NOT EXISTS ngo_validaciones (
      id            ${UUID_PK},
      ngo_id        TEXT NOT NULL UNIQUE REFERENCES ngos(id) ON DELETE CASCADE,
      cuit          TEXT NOT NULL,
      personeria    TEXT NOT NULL CHECK(personeria IN ('asociacion_civil','fundacion','cooperativa','mutual','otra')),
      estatuto_id   TEXT NOT NULL,
      constancia_id TEXT NOT NULL,
      estado        TEXT NOT NULL DEFAULT 'en_revision' CHECK(estado IN ('en_revision','aprobada','rechazada')),
      motivo        TEXT,
      revisado_por  TEXT REFERENCES users(id) ON DELETE SET NULL,
      revisado_at   TEXT,
      created_at    ${NOW},
      updated_at    ${NOW}
    )`);
  // Agregadas 2026-10-29 (patrocinio como acuerdo negociado, PROJECT_ANALYSIS.md §263, docs/archivo/PLAN_PATROCINIO.md):
  // `version` sube con cada cambio de los puntos; cada parte acepta una versión (etapa 2).
  await addColumnIfNotExists('empresa_voluntariados', 'version', 'INTEGER NOT NULL DEFAULT 1');
  await addColumnIfNotExists('empresa_voluntariados', 'acepta_empresa_version', 'INTEGER');
  await addColumnIfNotExists('empresa_voluntariados', 'acepta_ong_version', 'INTEGER');
  await db.query(`CREATE TABLE IF NOT EXISTS patrocinio_puntos (
      id          ${UUID_PK},
      empresa_id  TEXT NOT NULL,
      project_id  TEXT NOT NULL,
      lado        TEXT NOT NULL CHECK(lado IN ('empresa','ong')),
      tipo        TEXT NOT NULL CHECK(tipo IN ('dinero','insumos','voluntarios','difusion','otro')),
      detalle     TEXT NOT NULL,
      monto       REAL CHECK(monto IS NULL OR monto > 0),
      autor_id    TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at  ${NOW},
      updated_at  ${NOW},
      FOREIGN KEY (empresa_id, project_id) REFERENCES empresa_voluntariados(empresa_id, project_id) ON DELETE CASCADE
    )`);
  // Etapa 2 (§264): la charla del acuerdo, y proponer cuenta como que la empresa acepta la versión vigente. Las
  // propuestas pendientes de antes de §264 no tienen esa aceptación: se les pone (solo una vez: después ya no es NULL).
  await db.query(`CREATE TABLE IF NOT EXISTS patrocinio_mensajes (
      id          ${UUID_PK},
      empresa_id  TEXT NOT NULL,
      project_id  TEXT NOT NULL,
      lado        TEXT NOT NULL CHECK(lado IN ('empresa','ong')),
      autor_id    TEXT REFERENCES users(id) ON DELETE SET NULL,
      cuerpo      TEXT NOT NULL,
      created_at  ${NOW},
      FOREIGN KEY (empresa_id, project_id) REFERENCES empresa_voluntariados(empresa_id, project_id) ON DELETE CASCADE
    )`);
  await db.query(`UPDATE empresa_voluntariados SET acepta_empresa_version = version
                  WHERE estado = 'propuesto' AND acepta_empresa_version IS NULL`);
  // §324 (2026-11-11, rediseño del acuerdo): quién cambió qué. `editor_id` es quién editó el punto por última vez;
  // `patrocinio_cambios` guarda cada cambio de un punto con su versión y el punto antes y después (sin FK a
  // patrocinio_puntos: el registro de un punto borrado se queda); `patrocinio_aceptaciones`, cada aceptación de una
  // versión. Los acuerdos de antes no tienen historial previo: arranca con el primer cambio después de esto.
  await addColumnIfNotExists('patrocinio_puntos', 'editor_id', 'TEXT REFERENCES users(id) ON DELETE SET NULL');
  await db.query(`CREATE TABLE IF NOT EXISTS patrocinio_cambios (
      id             ${UUID_PK},
      empresa_id     TEXT NOT NULL,
      project_id     TEXT NOT NULL,
      version        INTEGER NOT NULL,
      accion         TEXT NOT NULL CHECK(accion IN ('agrega','edita','quita')),
      punto_id       TEXT NOT NULL,
      lado           TEXT NOT NULL CHECK(lado IN ('empresa','ong')),
      tipo_antes     TEXT,
      detalle_antes  TEXT,
      monto_antes    REAL,
      tipo_despues   TEXT,
      detalle_despues TEXT,
      monto_despues  REAL,
      autor_id       TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at     ${NOW},
      FOREIGN KEY (empresa_id, project_id) REFERENCES empresa_voluntariados(empresa_id, project_id) ON DELETE CASCADE
    )`);
  // §328: la posición del cambio dentro de su versión. Los de un lote caen en el mismo milisegundo y el desempate por
  // id (al azar) los desordenaba en el historial.
  await addColumnIfNotExists('patrocinio_cambios', 'orden', 'INTEGER NOT NULL DEFAULT 0');
  await db.query(`CREATE TABLE IF NOT EXISTS patrocinio_aceptaciones (
      id          ${UUID_PK},
      empresa_id  TEXT NOT NULL,
      project_id  TEXT NOT NULL,
      lado        TEXT NOT NULL CHECK(lado IN ('empresa','ong')),
      version     INTEGER NOT NULL,
      autor_id    TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at  ${NOW},
      FOREIGN KEY (empresa_id, project_id) REFERENCES empresa_voluntariados(empresa_id, project_id) ON DELETE CASCADE
    )`);
  // 2026-12-22: hasta qué versión llegó la última propuesta que la empresa retiró de cada voluntariado (retirar borra el
  // acuerdo con todo lo suyo). La propuesta siguiente sigue desde ahí: con un número repetido, la ONG que tenía abierta la
  // retirada aceptaría la nueva sin haberla visto.
  await db.query(`CREATE TABLE IF NOT EXISTS patrocinio_retiros (
      empresa_id  TEXT NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
      project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      version     INTEGER NOT NULL,
      PRIMARY KEY (empresa_id, project_id)
    )`);
  // §293 (2026-10-30, docs/PLAN_EQUIPOS.md): el equipo de la ONG. Un usuario voluntario es miembro de una o varias ONG,
  // con un rol en cada una; cuenta solo si aceptó la invitación (estado 'activo'). La cuenta dueña sigue siendo
  // ngos.user_id: acá no está. Quién puede qué lo responde src/lib/ngoAccess.js.
  await db.query(`CREATE TABLE IF NOT EXISTS ngo_miembros (
      id            ${UUID_PK},
      ngo_id        TEXT NOT NULL REFERENCES ngos(id) ON DELETE CASCADE,
      user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      rol           TEXT NOT NULL CHECK(rol IN ('coordinador','comunicador')),
      estado        TEXT NOT NULL DEFAULT 'invitado' CHECK(estado IN ('invitado','activo')),
      invitado_por  TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at    ${NOW},
      updated_at    ${NOW},
      UNIQUE(ngo_id, user_id)
    )`);
  // §355 (docs/PLAN_EQUIPOS.md, paso 3): los empleados de una empresa. Un usuario voluntario, invitado por la empresa,
  // con un cargo opcional; cuenta solo si aceptó (estado 'activo'). Todavía no reserva cupos (paso 4).
  await db.query(`CREATE TABLE IF NOT EXISTS empresa_voluntarios (
      id            ${UUID_PK},
      empresa_id    TEXT NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
      user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      cargo         TEXT,
      estado        TEXT NOT NULL DEFAULT 'invitado' CHECK(estado IN ('invitado','activo')),
      invitado_por  TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at    ${NOW},
      updated_at    ${NOW},
      UNIQUE(empresa_id, user_id)
    )`);
  // §359 (2026-12-01, DESIGN.md → Página del voluntariado, "Transparencia"): a qué se destina el dinero de un
  // voluntariado. Una fila por destino (concepto y monto en pesos), en el orden que la cargó la ONG. La lista se
  // reemplaza entera al editar (routes/projects.js); se borra con el voluntariado.
  await db.query(`CREATE TABLE IF NOT EXISTS project_destinos (
      id          ${UUID_PK},
      project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      concepto    TEXT NOT NULL,
      monto       REAL NOT NULL CHECK(monto > 0),
      orden       INTEGER NOT NULL DEFAULT 0,
      created_at  ${NOW}
    )`);
  // §360 (2026-12-01): cupos por rol. `enrollments.rol_id` es el rol que eligió quien se postuló o que le asignó la ONG
  // (null = "Donde haga falta"); cuenta solo si el rol sigue en `project_roles` del voluntariado. Y si el voluntariado
  // recibe postulaciones aunque esté completo (quedan pendientes hasta que haya lugar).
  await addColumnIfNotExists('enrollments', 'rol_id', 'TEXT REFERENCES roles(id) ON DELETE SET NULL');
  await addColumnIfNotExists('projects', 'recibe_si_completo', 'BOOLEAN NOT NULL DEFAULT false');
  // §365 (2026-12-15): dispositivos con notificaciones push. Uno por fila: la URL del servicio de push del navegador y
  // las claves para cifrarle (lib/push.js). Nombres en inglés, como `notifications`. Se borran con la cuenta.
  await db.query(`CREATE TABLE IF NOT EXISTS push_subscriptions (
      id          ${UUID_PK},
      user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      endpoint    TEXT NOT NULL UNIQUE,
      p256dh      TEXT NOT NULL,
      auth        TEXT NOT NULL,
      created_at  ${NOW}
    )`);
  // Agregada 2026-12-23: el id que le pone el cliente a cada mensaje del chat que manda. Si la respuesta se pierde y lo
  // manda de nuevo, el índice no deja guardar otro con el mismo id de la misma persona. NULL = el cliente no lo mandó
  // (los NULL no chocan).
  await addColumnIfNotExists('messages', 'client_id', 'TEXT');
  await db.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_client ON messages(sender_id, client_id)');
  // Con roles, el total es la suma de sus lugares. Los voluntariados de antes tienen cada rol con cantidad 1 (el
  // default): se emparejan una vez. Si la suma pasa el total, el total sube (nunca baja de los aprobados); si no llega,
  // la diferencia va al primer rol por nombre. Ya parejos (todo lo que guarda la API desde §360), no cambia nada.
  const sumaRoles = 'SELECT SUM(x.cantidad) FROM project_roles x WHERE x.project_id';
  await db.query(`UPDATE projects SET cupos = (${sumaRoles} = projects.id)
                  WHERE (${sumaRoles} = projects.id) > cupos`);
  await db.query(`UPDATE project_roles SET cantidad = cantidad
                    + (SELECT p.cupos FROM projects p WHERE p.id = project_roles.project_id)
                    - (${sumaRoles} = project_roles.project_id)
                  WHERE (${sumaRoles} = project_roles.project_id)
                        < (SELECT p.cupos FROM projects p WHERE p.id = project_roles.project_id)
                    AND rol_id = (SELECT pr.rol_id FROM project_roles pr JOIN roles r ON r.id = pr.rol_id
                                  WHERE pr.project_id = project_roles.project_id ORDER BY r.nombre LIMIT 1)`);

  // ── Índices ───────────────────────────────────────────────────────────────
  console.log('\n🔍 Creando índices...');
  const indexes = [
    // Búsquedas frecuentes en proyectos
    `CREATE INDEX IF NOT EXISTS idx_projects_ngo      ON projects(ngo_id)`,
    `CREATE INDEX IF NOT EXISTS idx_projects_status   ON projects(status)`,
    `CREATE INDEX IF NOT EXISTS idx_projects_tipo     ON projects(tipo)`,
    `CREATE INDEX IF NOT EXISTS idx_projects_ubicacion ON projects(ubicacion)`,
    // Inscripciones
    `CREATE INDEX IF NOT EXISTS idx_enrollments_user    ON enrollments(user_id)`,
    `CREATE INDEX IF NOT EXISTS idx_enrollments_project ON enrollments(project_id)`,
    `CREATE INDEX IF NOT EXISTS idx_enrollments_status  ON enrollments(status)`,
    // Comentarios y ratings
    `CREATE INDEX IF NOT EXISTS idx_comments_project  ON comments(project_id)`,
    `CREATE INDEX IF NOT EXISTS idx_ratings_project   ON ratings(project_id)`,
    // Notificaciones
    `CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id)`,
    `CREATE INDEX IF NOT EXISTS idx_notifications_read ON notifications(read)`,
    // La lista: los últimos 50 de una persona salen ya ordenados, sin leer los demás.
    `CREATE INDEX IF NOT EXISTS idx_notifications_user_created ON notifications(user_id, created_at DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user ON push_subscriptions(user_id)`,   // §365
    // Mensajes (chat 1 a 1)
    `CREATE INDEX IF NOT EXISTS idx_messages_sender     ON messages(sender_id)`,
    `CREATE INDEX IF NOT EXISTS idx_messages_receiver   ON messages(receiver_id)`,
    `CREATE INDEX IF NOT EXISTS idx_messages_created    ON messages(created_at)`,
    // FAQs (chatbot)
    `CREATE INDEX IF NOT EXISTS idx_faqs_categoria       ON faqs(categoria)`,
    `CREATE INDEX IF NOT EXISTS idx_faqs_activo          ON faqs(activo)`,
    // Requisitos y KPIs
    `CREATE INDEX IF NOT EXISTS idx_requisitos_project ON requisitos(project_id)`,
    `CREATE INDEX IF NOT EXISTS idx_kpis_project       ON kpis(project_id)`,
    `CREATE INDEX IF NOT EXISTS idx_project_destinos_project ON project_destinos(project_id)`,   // §359
    // Donaciones
    `CREATE INDEX IF NOT EXISTS idx_donaciones_user    ON donaciones(user_id)`,
    `CREATE INDEX IF NOT EXISTS idx_donaciones_project ON donaciones(project_id)`,
    `CREATE INDEX IF NOT EXISTS idx_donaciones_external ON donaciones(external_id)`,
    `CREATE INDEX IF NOT EXISTS idx_donaciones_original ON donaciones(donacion_original_id)`,
    // Reuniones
    `CREATE INDEX IF NOT EXISTS idx_reuniones_project  ON reuniones(project_id)`,
    `CREATE INDEX IF NOT EXISTS idx_reuniones_user     ON reuniones(user_id)`,
    // Las listas de postulaciones buscan la entrevista de cada una: sin esto se recorre la tabla una vez por postulación.
    `CREATE INDEX IF NOT EXISTS idx_reuniones_enrollment ON reuniones(enrollment_id)`,
    // Una sola entrevista programada por postulación (§261); las canceladas y realizadas no cuentan.
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_reuniones_una_programada ON reuniones(enrollment_id) WHERE estado = 'programada'`,
    // Empleados
    `CREATE INDEX IF NOT EXISTS idx_empleados_ngo      ON empleados(ngo_id)`,
    // Patrocinios (Empresa × Proyecto)
    `CREATE INDEX IF NOT EXISTS idx_empresa_vol_estado ON empresa_voluntariados(estado)`,
    `CREATE INDEX IF NOT EXISTS idx_patrocinio_puntos_acuerdo ON patrocinio_puntos(empresa_id, project_id)`,
    `CREATE INDEX IF NOT EXISTS idx_patrocinio_mensajes_acuerdo ON patrocinio_mensajes(empresa_id, project_id)`,
    `CREATE INDEX IF NOT EXISTS idx_patrocinio_cambios_acuerdo ON patrocinio_cambios(empresa_id, project_id, version)`,
    `CREATE INDEX IF NOT EXISTS idx_patrocinio_aceptaciones_acuerdo ON patrocinio_aceptaciones(empresa_id, project_id, version)`,
    // Seguidores entre Voluntarios
    `CREATE INDEX IF NOT EXISTS idx_vol_follows_follower  ON volunteer_follows(follower_id)`,
    `CREATE INDEX IF NOT EXISTS idx_vol_follows_following ON volunteer_follows(following_id)`,
    // Publicaciones
    `CREATE INDEX IF NOT EXISTS idx_posts_created         ON posts(created_at)`,
    `CREATE INDEX IF NOT EXISTS idx_posts_project         ON posts(project_id)`,
    `CREATE INDEX IF NOT EXISTS idx_posts_user            ON posts(user_id)`,
    `CREATE INDEX IF NOT EXISTS idx_post_media_post       ON post_media(post_id)`,
    `CREATE INDEX IF NOT EXISTS idx_post_likes_user       ON post_likes(user_id)`,
    `CREATE INDEX IF NOT EXISTS idx_account_deletion_user ON account_deletion_tokens(user_id)`,
    `CREATE INDEX IF NOT EXISTS idx_password_reset_user   ON password_reset_tokens(user_id)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_sub ON users(google_sub)`,   // §314 (los NULL no chocan)
    `CREATE INDEX IF NOT EXISTS idx_mp_oauth_states_ngo   ON mp_oauth_states(ngo_id)`,
  ];

  for (const idx of indexes) {
    await db.query(idx);
    const match = idx.match(/INDEX IF NOT EXISTS (\w+)/i);
    console.log(`  ✅ Índice: ${match ? match[1] : '?'}`);
  }

  await createPaymentIndex();
  await keepDonationsWithoutUser();

  // ── Datos base (categorías y roles predefinidos) ───────────────────────────
  console.log('\n🌱 Insertando datos base...');

  const categorias = [
    { nombre: 'Medio Ambiente', descripcion: 'Proyectos de conservación, reforestación y cuidado ambiental', icono: '🌿' },
    { nombre: 'Educación',      descripcion: 'Apoyo escolar, talleres y capacitaciones', icono: '📚' },
    { nombre: 'Alimentación',   descripcion: 'Bancos de alimentos, comedores y huertos comunitarios', icono: '🍎' },
    { nombre: 'Salud',          descripcion: 'Campañas de salud, asistencia médica y bienestar', icono: '❤️' },
    { nombre: 'Tecnología',     descripcion: 'Inclusión digital, desarrollo y educación tecnológica', icono: '💻' },
    { nombre: 'Animales',       descripcion: 'Rescate, adopción y bienestar animal', icono: '🐾' },
    { nombre: 'Arte y Cultura', descripcion: 'Expresión artística, patrimonio y cultura comunitaria', icono: '🎨' },
    { nombre: 'Deportes',       descripcion: 'Deporte social, inclusión y actividad física', icono: '⚽' },
  ];

  for (const c of categorias) {
    const exists = await db.get('SELECT id FROM categorias WHERE nombre=$1', [c.nombre]);
    if (!exists) {
      await db.run(
        `INSERT INTO categorias (nombre, descripcion, icono) VALUES ($1,$2,$3)`,
        [c.nombre, c.descripcion, c.icono]
      );
    }
  }
  console.log(`  ✅ ${categorias.length} categorías`);

  const roles = [
    { nombre: 'Coordinador',           descripcion: 'Organiza y coordina grupos de voluntarios' },
    { nombre: 'Educador',              descripcion: 'Dicta clases o talleres' },
    { nombre: 'Comunicador',           descripcion: 'Gestiona redes sociales y prensa' },
    { nombre: 'Técnico',               descripcion: 'Tareas técnicas especializadas' },
    { nombre: 'Voluntario general',    descripcion: 'Tareas generales de campo' },
    { nombre: 'Fotógrafo',             descripcion: 'Registro visual del evento' },
    { nombre: 'Conductor',             descripcion: 'Traslado de materiales o personas' },
    { nombre: 'Cocinero',              descripcion: 'Preparación de alimentos' },
    { nombre: 'Médico / Enfermero',    descripcion: 'Atención médica en terreno' },
    { nombre: 'Programador',           descripcion: 'Desarrollo de software o apps' },
  ];

  for (const r of roles) {
    const exists = await db.get('SELECT id FROM roles WHERE nombre=$1', [r.nombre]);
    if (!exists) {
      await db.run(
        `INSERT INTO roles (nombre, descripcion) VALUES ($1,$2)`,
        [r.nombre, r.descripcion]
      );
    }
  }
  console.log(`  ✅ ${roles.length} roles`);

  const habilidades = [
    'Jardinería', 'Cocina', 'Fotografía', 'Programación', 'Diseño gráfico',
    'Enseñanza', 'Idiomas', 'Primeros auxilios', 'Conducción', 'Carpintería',
    'Electricidad', 'Comunicación', 'Administración', 'Contabilidad', 'Redes sociales',
  ];

  for (const h of habilidades) {
    const exists = await db.get('SELECT id FROM habilidades WHERE nombre=$1', [h]);
    if (!exists) {
      await db.run(`INSERT INTO habilidades (nombre) VALUES ($1)`, [h]);
    }
  }
  console.log(`  ✅ ${habilidades.length} habilidades`);

  const faqs = [
    { categoria: 'voluntario', pregunta: '¿Cómo me inscribo a un voluntariado?',
      respuesta: 'Entrá al proyecto que te interesa y tocá "Inscribirme". La ONG revisa tu inscripción y te avisamos por notificación cuando la aprueba o rechaza.',
      keywords: 'inscribir,inscribo,inscribirme,anotarme,participar,unirme,sumarme', orden: 1 },
    { categoria: 'voluntario', pregunta: '¿Cómo cancelo mi inscripción?',
      respuesta: 'Entrá a "Mis voluntariados" y tocá "···" en ese voluntariado. Si la ONG todavía no te respondió, elegí "Cancelar postulación"; si ya te aceptó, "Darme de baja".',
      keywords: 'cancelar,cancelo,baja,anular,desinscribir', orden: 2 },
    { categoria: 'voluntario', pregunta: '¿Cómo edito mi perfil?',
      respuesta: 'Andá a tu perfil y tocá "Editar perfil" para cambiar tu foto, tu nombre, "Sobre mí", tu ubicación y tus habilidades.',
      keywords: 'perfil,editar,modificar,foto,datos', orden: 3 },
    { categoria: 'ngo', pregunta: '¿Cómo creo un nuevo voluntariado?',
      respuesta: 'Desde el panel de tu ONG, tocá "Crear voluntariado" (en el celular, "Crear") y completá los pasos: Lo básico, Cuándo y dónde, Personas, Dinero y Revisar. El de Dinero es opcional.',
      keywords: 'crear,creo,publicar,armar,cargar,proyecto', orden: 1 },
    { categoria: 'ngo', pregunta: '¿Cómo apruebo o rechazo inscripciones?',
      respuesta: 'En el detalle de cada proyecto vas a ver la lista de inscriptos pendientes, con botones para aprobar o rechazar cada uno.',
      keywords: 'aprobar,apruebo,rechazar,rechazo,pendiente,revisar', orden: 2 },
    { categoria: 'ngo', pregunta: '¿Qué es un patrocinio de empresa?',
      respuesta: 'Es cuando una empresa propone apoyar uno de tus proyectos. Vas a ver las propuestas en "Patrocinios", donde podés aceptarlas o rechazarlas.',
      keywords: 'patrocinio,empresa,sponsor,auspicio', orden: 3 },
    { categoria: 'general', pregunta: '¿Sumate tiene costo?',
      respuesta: 'No, usar la plataforma es gratis tanto para voluntarios como para ONGs.',
      keywords: 'costo,precio,gratis,pagar,plata', orden: 1 },
    { categoria: 'general', pregunta: '¿Cómo contacto a una ONG o empresa?',
      respuesta: 'Podés escribirle directamente por el chat de Sumate desde su perfil, o desde el detalle del proyecto.',
      keywords: 'contactar,contacto,mensaje,chat,escribir,comunicarme', orden: 2 },
  ];

  // §366 (2026-12-15): la app pasó a llamarse Sumate. Las FAQs se buscan por su pregunta: se renombra la fila antes, para
  // que una base ya migrada no quede con las dos.
  await db.run(`UPDATE faqs SET pregunta='¿Sumate tiene costo?' WHERE pregunta='¿Voluntariar tiene costo?'`, []);

  // Si la FAQ ya existe se actualiza solo la respuesta: una base ya migrada (producción) se quedaba con el texto
  // viejo aunque cambiara acá (D24, §246). No hay forma de editar FAQs desde la app, así que el código es la fuente;
  // `activo` y lo demás de la fila no se tocan.
  for (const f of faqs) {
    const exists = await db.get('SELECT id, respuesta FROM faqs WHERE pregunta=$1', [f.pregunta]);
    if (!exists) {
      await db.run(
        `INSERT INTO faqs (categoria, pregunta, respuesta, keywords, orden) VALUES ($1,$2,$3,$4,$5)`,
        [f.categoria, f.pregunta, f.respuesta, f.keywords, f.orden]
      );
    } else if (exists.respuesta !== f.respuesta) {
      await db.run('UPDATE faqs SET respuesta=$1 WHERE id=$2', [f.respuesta, exists.id]);
    }
  }
  console.log(`  ✅ ${faqs.length} FAQs`);

  console.log('\n✅ Migraciones completadas');
  process.exit(0);
}

migrate().catch(err => {
  console.error('❌ Error en migraciones:', connectionMessage(err));
  process.exit(1);
});
