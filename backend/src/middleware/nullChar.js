// src/middleware/nullChar.js — corta con un 400 el pedido que trae un carácter nulo (U+0000).
//
// Postgres no lo puede guardar ni buscar: la consulta falla y sería un 500. Va una sola vez para toda la API, antes de las
// rutas (src/index.js), y cubre la dirección y el JSON. Un formulario con archivos se lee recién adentro de su ruta: la que
// guarda alguno de sus campos lo repite detrás de multer (routes/posts.js).
const NULL_CHAR_ERROR = 'Hay un carácter que no se puede guardar. Borralo y probá de nuevo.';

/** ¿Hay un carácter nulo en algún texto de `value`, a cualquier profundidad, contando los nombres de los campos? */
function hasNullChar(value) {
  const pending = [value];   // sin recursión: un JSON de 100 KB puede traer miles de niveles
  while (pending.length > 0) {
    const item = pending.pop();
    if (typeof item === 'string' && item.includes('\0')) return true;
    if (item && typeof item === 'object') for (const [name, inner] of Object.entries(item)) pending.push(name, inner);
  }
  return false;
}

function rejectNullChar(req, res, next) {
  // En la dirección, `%00` solo puede ser ese carácter: el texto "%00" viaja como `%2500`.
  if (req.originalUrl.includes('%00') || hasNullChar(req.body)) return res.status(400).json({ error: NULL_CHAR_ERROR });
  next();
}

module.exports = { rejectNullChar };
