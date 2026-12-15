// Genera los PNG de public/icons a partir del mismo dibujo que favicon.svg (§365), sin dependencias.
// Uso, si cambia el logo: node scripts/make-icons.mjs
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

const BLUE = [0x24, 0x57, 0xd6];
const WHITE = [255, 255, 255];
// La "S" del favicon: curvas de Bézier (inicio, dos controles, fin) en su grilla de 24, corrida 4 para centrarla en 32.
const CURVES = [
  [[17, 8.2], [17, 5.8], [14.8, 4.5], [12, 4.5]], [[12, 4.5], [9.2, 4.5], [7, 5.9], [7, 8.2]],
  [[7, 8.2], [7, 10.6], [9, 11.4], [12, 12]], [[12, 12], [15, 12.6], [17, 13.4], [17, 15.8]],
  [[17, 15.8], [17, 18.1], [14.8, 19.5], [12, 19.5]], [[12, 19.5], [9.2, 19.5], [7, 18.2], [7, 15.8]],
];
const STEPS = 12;                          // segmentos rectos por curva
const LINE = CURVES.flatMap(([a, b, c, d]) => Array.from({ length: STEPS + 1 }, (_, i) => {
  const t = i / STEPS, u = 1 - t;
  return [0, 1].map((k) => 4 + u ** 3 * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t ** 3 * d[k]);
}));
const HALF = 1.6;                          // medio trazo
const SS = 4;                              // muestras por lado de cada píxel (bordes suaves)

const toSegment = (x, y, [ax, ay], [bx, by]) => {
  const len2 = (bx - ax) ** 2 + (by - ay) ** 2;
  const t = len2 ? Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / len2)) : 0;
  return Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay));
};
const inS = (x, y) => LINE.some((p, i) => i > 0 && toSegment(x, y, LINE[i - 1], p) <= HALF);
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

/** radius: esquinas del fondo (null = sin fondo). scale: tamaño de la S respecto del SVG. */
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
        if (inS((x - 16) / scale + 16, (y - 16) / scale + 16)) color = WHITE;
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
  'maskable-512.png': [512, { radius: 0, scale: 0.85 }],   // Android lo recorta: fondo entero y la S en el centro
  'apple-touch-icon.png': [180, { radius: 0 }],            // iOS redondea las esquinas
  'badge-96.png': [96, { radius: null, scale: 1.5 }],      // barra de estado de Android: solo la silueta
};
for (const [name, [size, opts]] of Object.entries(files)) writeFileSync(new URL(name, dir), png(size, opts));
