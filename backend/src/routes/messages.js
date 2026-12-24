// src/routes/messages.js
const express = require('express');
const db = require('../db');
const { requireAuth } = require('../middleware/auth');
const { randomUUID } = require('node:crypto');
const { createLimiter, take } = require('../lib/rateLimit');
const { tooMany } = require('../lib/authCommon');
const { verifiedSql } = require('../lib/ngoValidation');   // T12 (§347): la insignia de la ONG
const { displayNameSql } = require('../lib/accountName');

// La otra persona de un chat (bandeja y conversación). `verified` es la insignia de la ONG de ese usuario
// (ngos.user_id es UNIQUE): se calcula para todos y fmtChatUser lo deja salir solo cuando el usuario es una ONG.
const CHAT_USER_SELECT = `SELECT u.id, ${displayNameSql('u')} AS name, u.avatar, u.role,
  ${verifiedSql('(SELECT n.id FROM ngos n WHERE n.user_id = u.id)')} AS verified
  FROM users u`;
/** Lista blanca (regla 8). */
const fmtChatUser = (u) => ({
  id: u.id, name: u.name, avatar: u.avatar, role: u.role,
  ...(u.role === 'ngo' ? { verified: Boolean(u.verified) } : {}),
});

const router = express.Router();

const MAX_BODY_LEN = 2000;
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const MESSAGES_PER_USER = createLimiter({ max: 60, windowMs: 60 * 1000 });

/** Error causado por lo que mandó el usuario: su mensaje se le puede mostrar (400). Cualquier otro error es interno
 *  y nunca se le reenvía (REVISION B19). */
class MessageInputError extends Error {}

/**
 * Inserta un mensaje y devuelve { message, repeated }: la fila guardada (con datos del remitente) y si ya estaba.
 * `clientId` es el id que el cliente le puso a ese envío: si lo manda de nuevo porque se perdió la respuesta, no se
 * guarda otro y vuelve el que ya estaba. Sin él (un cliente de antes), cada pedido es un mensaje.
 * La usa POST / (y la exportan los tests). Hasta §100 también la usaba el listener de envío del
 * WebSocket, que se sacó: el socket es solo para recibir.
 */
async function insertMessage(senderId, receiverId, body, clientId = null) {
  // Antes un `to` que no era string (p. ej. un objeto) llegaba a la consulta y fallaba con un error interno.
  if (typeof receiverId !== 'string' || !receiverId) throw new MessageInputError('Destinatario inválido');
  if (body && typeof body !== 'string') throw new MessageInputError('El mensaje tiene que ser un texto');
  const trimmed = (body || '').trim();
  if (!trimmed) throw new MessageInputError('El mensaje no puede estar vacío');
  if (trimmed.length > MAX_BODY_LEN) throw new MessageInputError(`El mensaje es demasiado largo (máx. ${MAX_BODY_LEN} caracteres)`);
  if (senderId === receiverId) throw new MessageInputError('No podés enviarte mensajes a vos mismo');
  if (clientId !== null && (typeof clientId !== 'string' || !UUID.test(clientId))) throw new MessageInputError('client_id tiene que ser un UUID');

  const receiver = await db.get('SELECT id FROM users WHERE id=$1', [receiverId]);
  if (!receiver) throw new MessageInputError('Destinatario no encontrado');

  // id propio, y se relee ESA fila (regla 23). Con "el último mensaje por created_at" se podía devolver
  // otro, que además se le empujaba al destinatario por WebSocket (PROJECT_ANALYSIS §40).
  const id = randomUUID();
  await db.run(
    `INSERT INTO messages (id, sender_id, receiver_id, body, client_id) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (sender_id, client_id) DO NOTHING`,
    [id, senderId, receiverId, trimmed, clientId]
  );

  // El recién guardado o, en un reintento, el de la primera vez. Con el mismo client_id y otro texto u otro destinatario
  // no es un reintento: devolver el de antes haría creer que este salió.
  const message = await db.get(
    `SELECT m.id, m.sender_id, m.receiver_id, m.body, m.read, m.created_at,
            ${displayNameSql('u')} AS sender_name, u.avatar AS sender_avatar
     FROM messages m
     JOIN users u ON u.id = m.sender_id
     WHERE m.id=$1 OR (m.sender_id=$2 AND m.client_id=$3 AND m.receiver_id=$4 AND m.body=$5)`,
    [id, senderId, clientId, receiverId, trimmed]
  );
  if (!message) throw new MessageInputError('Ese client_id ya se usó en otro mensaje');
  return { message, repeated: message.id !== id };
}

// ── GET /api/messages/conversations ────────────────────────────────────────
// Lista las conversaciones del usuario logueado: la otra persona, el último mensaje y cuántos sin leer tiene de ella.
// El resumen lo hace Postgres: traer todos los mensajes para armarlo acá tardaba más cuanto más larga era la historia.
// Si dos mensajes empatan en la hora, el último es el de id más alto, el mismo que queda al final de /thread.
const CONVERSATIONS_SQL = `
  SELECT c.other_id, c.last_at, c.unread, m.body, m.sender_id
  FROM (
    SELECT CASE WHEN sender_id = $1 THEN receiver_id ELSE sender_id END AS other_id,
           MAX(created_at) AS last_at,
           COUNT(*) FILTER (WHERE receiver_id = $1 AND read IS NOT TRUE) AS unread
    FROM messages
    WHERE sender_id = $1 OR receiver_id = $1
    GROUP BY 1
  ) c
  CROSS JOIN LATERAL (
    SELECT body, sender_id FROM messages
    WHERE created_at = c.last_at
      AND ((sender_id = $1 AND receiver_id = c.other_id) OR (sender_id = c.other_id AND receiver_id = $1))
    ORDER BY id DESC
    LIMIT 1
  ) m
  ORDER BY c.last_at DESC, c.other_id`;

router.get('/conversations', requireAuth, async (req, res) => {
  try {
    const me = req.user.id;
    const chats = await db.all(CONVERSATIONS_SQL, [me]);
    if (chats.length === 0) return res.json({ conversations: [] });

    // Aparte y no con un JOIN: con la insignia adentro, Postgres estima la consulta tan cara que la compila antes de
    // correrla (JIT), y eso tarda más que la consulta.
    const users = await db.all(
      `${CHAT_USER_SELECT} WHERE u.id IN (${chats.map((_, i) => `$${i + 1}`).join(',')})`,
      chats.map((c) => c.other_id)
    );
    const userById = Object.fromEntries(users.map((u) => [u.id, fmtChatUser(u)]));

    const conversations = chats
      .filter((c) => userById[c.other_id])   // la cuenta se borró entre las dos consultas
      .map((c) => ({
        user: userById[c.other_id],
        last_message: c.body,
        last_at: c.last_at,
        last_from_me: c.sender_id === me,
        unread: Number(c.unread),   // COUNT llega como string (regla 13)
      }));
    res.json({ conversations });
  } catch (err) {
    console.error('GET /messages/conversations error:', err);
    res.status(500).json({ error: 'Error al obtener conversaciones' });
  }
});

// ── GET /api/messages/thread/:userId ───────────────────────────────────────
// Historial de mensajes con un usuario puntual (últimos 300, orden cronológico).
router.get('/thread/:userId', requireAuth, async (req, res) => {
  try {
    const otherId = req.params.userId;
    const other = await db.get(`${CHAT_USER_SELECT} WHERE u.id=$1`, [otherId]);
    if (!other) return res.status(404).json({ error: 'Usuario no encontrado' });

    // Los 300 MÁS NUEVOS (subconsulta DESC + LIMIT) y después en orden cronológico. Antes era
    // `ORDER BY created_at ASC LIMIT 300`: los 300 más viejos, así que en una conversación larga nunca
    // se veían los nuevos (REVISION B4). `id` desempata: no es cronológico, pero hace que el corte y el
    // orden sean siempre los mismos.
    const messages = await db.all(
      `SELECT * FROM (
         SELECT id, sender_id, receiver_id, body, read, created_at
         FROM messages
         WHERE (sender_id=$1 AND receiver_id=$2) OR (sender_id=$2 AND receiver_id=$1)
         ORDER BY created_at DESC, id DESC
         LIMIT 300
       ) AS latest
       ORDER BY created_at ASC, id ASC`,
      [req.user.id, otherId]
    );
    res.json({ messages, other: fmtChatUser(other) });
  } catch (err) {
    console.error('GET /messages/thread/:userId error:', err);
    res.status(500).json({ error: 'Error al obtener la conversación' });
  }
});

// ── POST /api/messages ──────────────────────────────────────────────────────
// Envía un mensaje. Persiste siempre en la base (fuente de verdad); si el
// destinatario tiene una conexión de WebSocket abierta, se lo empuja en
// tiempo real. Si no está conectado, lo va a ver la próxima vez que abra la
// conversación (o vía el badge de no leídos).
router.post('/', requireAuth, async (req, res) => {
  try {
    const { to, body, client_id: clientId } = req.body;
    if (!to) return res.status(400).json({ error: 'Falta el destinatario' });
    const { wait } = take([MESSAGES_PER_USER, req.user.id]);
    if (wait) return tooMany(res, wait, 'Mandaste muchos mensajes seguidos. Esperá un momento e intentá de nuevo.');

    const { message, repeated } = await insertMessage(req.user.id, to, body, clientId);
    if (repeated) return res.json({ message });   // ya se empujó cuando se guardó

    const { sendToUser } = require('../ws');
    sendToUser(to, { type: 'message', message });

    res.status(201).json({ message });
  } catch (err) {
    // Antes se decidía buscando palabras en el mensaje ('vacío', 'largo'…): frágil.
    if (err instanceof MessageInputError) return res.status(400).json({ error: err.message });
    console.error('POST /messages error:', err);
    res.status(500).json({ error: 'Error al enviar el mensaje' });
  }
});

// ── PATCH /api/messages/thread/:userId/read ────────────────────────────────
// Marca como leídos todos los mensajes que me mandó ese usuario.
router.patch('/thread/:userId/read', requireAuth, async (req, res) => {
  try {
    await db.run(
      `UPDATE messages SET read=true WHERE sender_id=$1 AND receiver_id=$2 AND read=false`,
      [req.params.userId, req.user.id]
    );
    res.json({ success: true });
  } catch (err) {
    console.error('PATCH /messages/thread/:userId/read error:', err);
    res.status(500).json({ error: 'Error al marcar como leído' });
  }
});

module.exports = router;
module.exports.insertMessage = insertMessage;
module.exports.MessageInputError = MessageInputError;
