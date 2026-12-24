// src/lib/deletions.js — que una transacción y un borrado que se cruzan se esperen, y no se traben.
//
// Dos transacciones que toman las mismas filas en distinto orden pueden quedar esperándose: al segundo Postgres corta una, y esa
// persona ve un error. El orden de todas es el del borrado de una cuenta (POST /auth/delete-account): la cuenta, las
// postulaciones, la ONG, el voluntariado y recién después lo que cuelga de ellos (roles, entrevistas, acuerdos, donaciones).
//
// Una clave foránea también toma la fila a la que apunta, pero recién al guardar: quien guarda algo con `user_id` o `autor_id`
// después de tomar otra cosa tiene que haber tomado esa cuenta al principio.

/** Va primero en la transacción: toma la cuenta, la ONG y el voluntariado que vengan, en ese orden. Si alguno se está borrando,
 *  espera a que termine; si no, hasta el final de la transacción nadie lo borra. */
async function waitForDeletions(tx, { user_id = null, ngo_id = null, project_id = null }) {
  if (user_id) await tx.get('SELECT 1 AS x FROM users WHERE id=$1 FOR KEY SHARE', [user_id]);
  if (ngo_id) await tx.get('SELECT 1 AS x FROM ngos WHERE id=$1 FOR KEY SHARE', [ngo_id]);
  if (project_id) await tx.get('SELECT 1 AS x FROM projects WHERE id=$1 FOR KEY SHARE', [project_id]);
}

/** En el borrado de una cuenta, justo antes de borrarla: toma sus acuerdos de patrocinio. Borrarla suelta primero lo que esa
 *  persona firmó y después borra el acuerdo; sin esto, si la otra parte también se va o la ONG borra el voluntariado, cada uno
 *  puede quedar con lo que le falta al otro. */
async function takeAgreements(tx, userId) {
  await tx.all(
    `SELECT 1 FROM empresa_voluntariados
     WHERE empresa_id IN (SELECT id FROM empresas WHERE user_id = $1)
        OR project_id IN (SELECT p.id FROM projects p JOIN ngos n ON n.id = p.ngo_id WHERE n.user_id = $1)
     ORDER BY empresa_id, project_id FOR UPDATE`, [userId]);
}

module.exports = { waitForDeletions, takeAgreements };
