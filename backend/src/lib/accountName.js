// src/lib/accountName.js — con qué nombre aparece una cuenta ante los demás.
//
// Una ONG o una empresa, con el de su perfil (`ngos.nombre`, `empresas.nombre`); una persona, con el de su cuenta
// (`users.name`). Donde pueda aparecer una organización se usa esto y no `u.name`: la insignia va al lado del nombre que
// se validó, y un cambio de nombre en el perfil se ve en todos lados. Se calcula en cada consulta, no se guarda.

/** Expresión de SQL. `u`: el alias de `users` en la consulta (con un LEFT JOIN sin fila, da NULL). */
const displayNameSql = (u) => `COALESCE((SELECT dn.nombre FROM ngos dn WHERE dn.user_id = ${u}.id),
  (SELECT de.nombre FROM empresas de WHERE de.user_id = ${u}.id), ${u}.name)`;

module.exports = { displayNameSql };
