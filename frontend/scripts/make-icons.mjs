// Genera los PNG de public/icons a partir del mismo dibujo que favicon.svg (§365), sin dependencias.
// Uso, si cambia el logo: node scripts/make-icons.mjs
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

const BLUE = [0x24, 0x57, 0xd6];
const WHITE = [255, 255, 255];
const V = [[9, 10], [16, 22], [23, 10]];   // en la grilla de 32 del SVG
const HALF = 1.7;                          // medio trazo
const SS = 4;                              // muestras por lado de cada píxel (bordes suaves)

const toSegment = (x, y, [ax, ay], [bx, by]) => {
  const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)));
  return Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay));
};
const inV = (x, y) => Math.min(toSegment(x, y, V[0], V[1]), toSegment(x, y, V[1], V[2])) <= HALF;
const inRounded = (x, y, r) =>
  Math.hypot(Math.max(r - x, x - (32 - r), 0), Math.max(r - y, y - (32 - r), 0)) <= r;

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc(body), body.length + 4);
  return out;
};

/** radius: esquinas del fondo (null = sin fondo). scale: tamaño de la V respecto del SVG. */
function png(size, { radius, scale = 1 }) {
  const row = size * 4 + 1;
  const raw = Buffer.alloc(size * row);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let hits = 0;
      const rgb = [0, 0, 0];
      for (let i = 0; i < SS * SS; i++) {
        const x = ((px + ((i % SS) + 0.5) / SS) / size) * 32;
        const y = ((py + (Math.floor(i / SS) + 0.5) / SS) / size) * 32;
        let color = null;
        if (inV((x - 16) / scale + 16, (y - 16) / scale + 16)) color = WHITE;
        else if (radius !== null && (radius === 0 || inRounded(x, y, radius))) color = BLUE;
        if (color) {
          hits++;
          color.forEach((v, k) => { rgb[k] += v; });
        }
      }
      const at = py * row + 1 + px * 4;
      if (hits) rgb.forEach((v, k) => { raw[at + k] = Math.round(v / hits); });
      raw[at + 3] = Math.round((hits / (SS * SS)) * 255);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}

const dir = new URL('../public/icons/', import.meta.url);
mkdirSync(dir, { recursive: true });
const files = {
  'icon-192.png': [192, { radius: 9 }],
  'icon-512.png': [512, { radius: 9 }],
  'maskable-512.png': [512, { radius: 0, scale: 0.85 }],   // Android lo recorta: fondo entero y la V en el centro
  'apple-touch-icon.png': [180, { radius: 0 }],            // iOS redondea las esquinas
  'badge-96.png': [96, { radius: null, scale: 1.5 }],      // barra de estado de Android: solo la silueta
};
for (const [name, [size, opts]] of Object.entries(files)) writeFileSync(new URL(name, dir), png(size, opts));
