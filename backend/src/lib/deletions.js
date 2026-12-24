// src/lib/deletions.js — lo que acompaña al borrado de una cuenta: que quien se cruza con él espere y no se trabe, y que su
// nombre no quede en los avisos de otra gente.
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

/** Lo primero en el borrado de una cuenta: de a uno. Cada borrado toca filas de otra gente (los seguidores de quien seguía, los
 *  avisos que la nombran) y después las propias: dos personas que se siguen y se van a la vez se trabarían. El turno es de este
 *  esquema (el número de una tabla suya): los tests comparten la base. */
const takeTurn = (tx) => tx.get(`SELECT pg_advisory_xact_lock('account_deletion_tokens'::regclass::oid::bigint)`);

/** En el borrado de una cuenta, justo antes de borrarla: toma sus acuerdos de patrocinio. Borrarla suelta primero lo que esa
 *  persona firmó y después borra el acuerdo; sin esto, si la ONG borra el voluntariado en ese momento, cada uno puede quedar
 *  con lo que le falta al otro. */
async function takeAgreements(tx, userId) {
  await tx.all(
    `SELECT 1 FROM empresa_voluntariados
     WHERE empresa_id IN (SELECT id FROM empresas WHERE user_id = $1)
        OR project_id IN (SELECT p.id FROM projects p JOIN ngos n ON n.id = p.ngo_id WHERE n.user_id = $1)
     ORDER BY empresa_id, project_id FOR UPDATE`, [userId]);
}

/** En el borrado de una cuenta: los avisos de otra gente que la nombran (llevan su id en `data`) se van con ella. El de una
 *  baja queda, sin decir quién era: avisa que hay un lugar libre. */
async function forgetPerson(tx, userId) {
  await tx.run(
    `UPDATE notifications SET title = 'Una persona se dio de baja', data = data - 'user_id'
     WHERE type = 'enrollment_cancelled' AND data->>'user_id' = $1`, [userId]);
  await tx.run(`DELETE FROM notifications WHERE data->>'user_id' = $1 OR data->>'follower_id' = $1`, [userId]);
}

module.exports = { waitForDeletions, takeTurn, takeAgreements, forgetPerson };
