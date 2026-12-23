// src/lib/clientIp.js — la dirección de quien hace el pedido, para los topes por dirección (lib/rateLimit).
//
// En Render todo pasa por Cloudflare y después por su balanceador: `req.ip` puede ser la de uno de ellos, y un tope por
// dirección juntaría a personas distintas. Cloudflare agrega la de quien pide en `CF-Connecting-IP`, y rechaza (403) un pedido
// que ya la traiga (https://render.com/articles/host-pocketbase-on-render). Fuera de Render no hay quien cuide esa cabecera:
// ahí no se mira.

/** @param {import('express').Request} req */
const clientIp = (req) => (process.env.RENDER && req.get('cf-connecting-ip')) || req.ip;

module.exports = { clientIp };
