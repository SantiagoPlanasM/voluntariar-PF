// src/lib/avatar.js — cambiar la foto de una cuenta y borrar de Cloudinary la que deja de usarse.
//
// users.avatar puede ser un archivo subido acá (PUT /auth/me/photo) o cualquier URL (PUT /auth/me). Por eso el archivo a
// borrar sale solo de users.avatar_provider_id, que se guarda al subirlo: la URL puede ser de la foto de otra cuenta.

const storage = require('./storage');   // por propiedad, para poder reemplazarlo en los tests
const { forLog } = require('./logSafe');

const PROFILE_TABLE = { ngo: 'ngos', company: 'empresas' };   // tablas fijas, nunca texto del cliente

/**
 * Cambia la foto de `user` ({ id, role }) dentro de la transacción `tx`. `publicId`: el archivo recién subido; sin él, la
 * foto es una URL. Devuelve { unused }, el archivo que dejó de usarse (o null), para borrarlo DESPUÉS del COMMIT con
 * discardPhoto; o null si la cuenta ya no existe. Toma la fila: de dos cambios a la vez, el segundo ve la foto del primero.
 */
async function setAvatar(tx, user, url, publicId = null) {
  const old = await tx.get('SELECT avatar, avatar_provider_id FROM users WHERE id=$1 FOR UPDATE', [user.id]);
  if (!old) return null;
  if (url === old.avatar) return { unused: null };
  await tx.run('UPDATE users SET avatar=$1, avatar_provider_id=$2, updated_at=CURRENT_TIMESTAMP WHERE id=$3', [url, publicId, user.id]);
  // Una foto subida por una ONG o una empresa es también su logo. Con una URL, el logo cambia solo si mostraba el archivo
  // que se va a borrar.
  const table = PROFILE_TABLE[user.role];
  if (table && (publicId || old.avatar_provider_id)) {
    await tx.run(
      `UPDATE ${table} SET foto_perfil=$1, updated_at=CURRENT_TIMESTAMP WHERE user_id=$2 AND ($3 OR foto_perfil=$4)`,
      [url, user.id, Boolean(publicId), old.avatar]
    );
  }
  return { unused: old.avatar_provider_id };
}

/** Borra de Cloudinary un archivo que ya no usa nadie, en lo posible: si falla queda en el log. `where`: quién lo pide. */
async function discardPhoto(publicId, where) {
  if (!publicId) return;
  await storage.deleteImage(publicId)
    .catch((err) => console.error(`${where}: no se pudo borrar una foto de Cloudinary:`, forLog(err.message)));
}

module.exports = { PROFILE_TABLE, setAvatar, discardPhoto };
