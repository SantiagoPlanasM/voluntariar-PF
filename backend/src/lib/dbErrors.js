// src/lib/dbErrors.js
//
// ¿El error es una violación de UNIQUE / PRIMARY KEY? Pasa cuando dos pedidos simultáneos pasan el mismo
// chequeo previo ("¿ya existe?") y los dos intentan insertar: la base deja entrar a uno y rechaza al otro.
// Ese rechazo es un 409 para el cliente, no un 500. 23505 es el SQLSTATE unique_violation.
const isUniqueViolation = (err) => err?.code === '23505';

// ¿El error es una clave foránea que no encontró su fila? Pasa si la están borrando mientras se guarda algo que la nombra.
const isForeignKeyViolation = (err) => err?.code === '23503';

// Qué mostrar si no se puede usar la base. Sin nadie en el puerto, `pg` da un error con el mensaje vacío ("localhost"
// se prueba por IPv6 y por IPv4): se dice qué hacer. Nunca se muestra DATABASE_URL, que lleva la contraseña.
function connectionMessage(err) {
  if (err?.code === 'ECONNREFUSED') return 'no hay un Postgres levantado. En tu PC: docker compose up -d db';
  if (/timeout/i.test(err?.message)) return 'la base no contestó a tiempo';   // el límite de db/index.js
  return err?.message || err?.code || 'error desconocido';
}

module.exports = { isUniqueViolation, isForeignKeyViolation, connectionMessage };
