// src/index.js
require('dotenv').config();
const express = require('express');
const cors    = require('cors');
const http    = require('http');
const db      = require('./db');
const { initWebSocket } = require('./ws');
const { describeEmailConfig } = require('./lib/email');
const { describeStorageConfig } = require('./lib/storage');
const { describePaymentsConfig } = require('./lib/payments');
const { describePushConfig } = require('./lib/push');
const { errorHandler, corsError } = require('./lib/errorHandler');
const { rejectNullChar } = require('./middleware/nullChar');
const { connectionMessage } = require('./lib/dbErrors');

const app = express();
// En producción (Render) hay un balanceador delante: con esto, req.ip sale de lo que anota él y no de su propia conexión.
// Los topes por dirección (§103) usan lib/clientIp.js, porque antes del balanceador también está Cloudflare.
if (process.env.NODE_ENV === 'production') app.set('trust proxy', 1);

// ── Cabeceras de seguridad ────────────────────────────────────────────────
// Antes que CORS, para que vayan en todas las respuestas, también en los errores. La API contesta siempre JSON: abierta como
// página no tiene nada que cargar ni por qué verse adentro de otra.
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Strict-Transport-Security': 'max-age=31536000',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
};
app.disable('x-powered-by');
app.use((_, res, next) => { res.set(SECURITY_HEADERS); next(); });

// ── CORS ──────────────────────────────────────────────────────────────────
const allowedOrigins = (process.env.CORS_ORIGINS || 'http://localhost:5173')
  .split(',').map(s => s.trim());

app.use(cors({
  origin: (origin, cb) => {
    if (!origin || allowedOrigins.includes(origin) || process.env.NODE_ENV !== 'production') {
      cb(null, true);
    } else {
      cb(corsError(origin)); // el manejador global responde 403 (antes 500 con el origen en el mensaje)
    }
  },
  credentials: true,
  maxAge: 7200,   // el permiso (OPTIONS) vale 2 horas, el máximo de Chrome: sin esto se pide de nuevo casi en cada pedido
}));

// Todo lo que manda la app es JSON, y lo más grande (un lote de cambios de un acuerdo) ronda los 60 KB. Los archivos van aparte, con multer.
app.use(express.json({ limit: '100kb' }));
app.use(rejectNullChar);

// ── Health check ──────────────────────────────────────────────────────────
// `commit`: el que desplegó Render (RENDER_GIT_COMMIT; null en local). El pipeline de deploy espera a verlo antes
// del smoke (PROJECT_ANALYSIS.md §193). El repo es público: el hash no expone nada.
// Con `?db=1` prueba además la base: 503 si no contesta. Va aparte porque Render reinicia la API si /health falla: con la
// base caída no arregla nada, y preguntarle a cada rato no dejaría dormir a Neon.
const health = () => ({ status: 'ok', timestamp: new Date(), commit: process.env.RENDER_GIT_COMMIT || null });
app.get('/health', async (req, res) => {
  try {
    if (req.query.db) await db.query('SELECT 1');
    res.json(health());
  } catch (err) {
    console.error('GET /health?db=1 error:', connectionMessage(err));
    res.status(503).json({ ...health(), status: 'error', error: 'La base de datos no responde' });
  }
});

// ── Rutas principales ─────────────────────────────────────────────────────
app.use('/api/auth',           require('./routes/auth'));
app.use('/api/projects',       require('./routes/projects'));
app.use('/api/projects',       require('./routes/projectPhoto'));   // PUT /:id/photo, la foto del voluntariado (§282)
app.use('/api/enrollments',    require('./routes/enrollments'));
app.use('/api/ngos/me/mercadopago', require('./routes/mercadopago'));   // antes que /api/ngos (§216)
app.use('/api/ngos/me/validacion', require('./routes/ngoValidacion'));  // ídem (§317)
app.use('/api/admin',          require('./routes/admin'));         // solo ADMIN_EMAILS (§317)
app.use('/api/ngos',           require('./routes/ngos'));
app.use('/api/empresas',       require('./routes/empresas'));
app.use('/api/faqs',           require('./routes/faqs'));
app.use('/api/notifications',  require('./routes/notifications'));
app.use('/api/push',           require('./routes/push'));           // notificaciones push (§365)
app.use('/api/voluntarios',    require('./routes/voluntarios'));
app.use('/api/messages',       require('./routes/messages'));
app.use('/api/follows',        require('./routes/follows'));
app.use('/api/posts',          require('./routes/posts'));
app.use('/api/donaciones',     require('./routes/donaciones'));
app.use('/api/patrocinios',    require('./routes/patrocinios'));    // acuerdo negociado (§263)
app.use('/api/equipo',         require('./routes/ngoTeam'));        // equipo de la ONG (§294)
app.use('/api/empleados',      require('./routes/companyEmployees')); // empleados de la empresa (§355)

// ── Rutas de catálogos (solo GET, datos base) ─────────────────────────────
app.get('/api/categorias', async (_, res) => {
  try {
    const rows = await db.all('SELECT id, nombre, descripcion, icono FROM categorias ORDER BY nombre', []);
    res.json({ categorias: rows });
  } catch { res.status(500).json({ error: 'Error al obtener categorías' }); }
});

app.get('/api/roles', async (_, res) => {
  try {
    const rows = await db.all('SELECT id, nombre, descripcion FROM roles ORDER BY nombre', []);
    res.json({ roles: rows });
  } catch { res.status(500).json({ error: 'Error al obtener roles' }); }
});

app.get('/api/habilidades', async (_, res) => {
  try {
    const rows = await db.all('SELECT id, nombre, descripcion FROM habilidades ORDER BY nombre', []);
    res.json({ habilidades: rows });
  } catch { res.status(500).json({ error: 'Error al obtener habilidades' }); }
});

// Números de la portada (PublicFeed). Antes estaban fijos en el frontend y mentían (§129).
// COUNT llega como string en Postgres: Number(x) || 0 (regla 13).
app.get('/api/stats', async (_, res) => {
  try {
    const row = await db.get(
      `SELECT (SELECT COUNT(*) FROM projects WHERE status = 'active') AS active_projects,
              (SELECT COUNT(*) FROM voluntarios) AS volunteers,
              (SELECT COUNT(*) FROM ngos) AS ngos`, []);
    res.json({
      active_projects: Number(row.active_projects) || 0,
      volunteers: Number(row.volunteers) || 0,
      ngos: Number(row.ngos) || 0,
    });
  } catch { res.status(500).json({ error: 'Error al obtener las estadísticas' }); }
});

// ── 404 ───────────────────────────────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({ error: `Ruta no encontrada: ${req.method} ${req.path}` });
});

// ── Error global ──────────────────────────────────────────────────────────
// Errores del cliente (JSON roto, cuerpo grande, CORS) con su código y mensaje en español; el resto,
// 500 genérico. Ver src/lib/errorHandler.js (REVISION B3).
app.use(errorHandler);

// ── Start ─────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3001;
const server = http.createServer(app);
initWebSocket(server); // chat en tiempo real, mismo puerto, path /ws

server.listen(PORT, () => {
  // En los tests, nada por stdout: el runner de node --test lee sus resultados por ahí (§273).
  if (process.env.NODE_ENV === 'test' || process.env.NODE_TEST_CONTEXT) return;
  console.log(`\n🚀 Sumate API → http://localhost:${PORT}`);
  console.log(`   WebSocket (chat) → ws://localhost:${PORT}/ws`);
  console.log(`   Entorno: ${process.env.NODE_ENV || 'development'}`);
  console.log(`   Email:   ${describeEmailConfig()}`);
  console.log(`   Fotos:   ${describeStorageConfig()}`);
  console.log(`   Pagos:   ${describePaymentsConfig()}`);
  console.log(`   Push:    ${describePushConfig()}\n`);
  // Sin base, la API arranca igual y cada pedido falla: que se vea acá y no recién en la primera pantalla.
  db.query('SELECT 1')
    .then(() => console.log('🐘 Conectado a PostgreSQL'))
    .catch((err) => console.error('❌ Sin conexión a la base:', connectionMessage(err)));
});

module.exports = app;
module.exports.server = server; // usado por los tests de integración para levantar/cerrar el server real
