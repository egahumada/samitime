import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ICONS_DIR = path.resolve(__dirname, '../icons');

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function mixColor(bg, fg, alpha) {
  const inv = 1 - alpha;
  return [
    Math.round(bg[0] * inv + fg[0] * alpha),
    Math.round(bg[1] * inv + fg[1] * alpha),
    Math.round(bg[2] * inv + fg[2] * alpha),
    255,
  ];
}

function distToSegment(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const c1 = vx * wx + vy * wy;
  if (c1 <= 0) return Math.hypot(px - ax, py - ay);
  const c2 = vx * vx + vy * vy;
  if (c2 <= c1) return Math.hypot(px - bx, py - by);
  const b = c1 / c2;
  return Math.hypot(px - (ax + b * vx), py - (ay + b * vy));
}

function renderIcon(size, { maskable = false } = {}) {
  const DEEP_GREEN = [0x34, 0x4c, 0x43];
  const DEEP_DARK = [0x27, 0x3a, 0x33];
  const SAGE = [0x78, 0x9b, 0x83];
  const SOFT = [0xb8, 0xce, 0xb8];
  const CREAM = [0xf2, 0xee, 0xe3];

  const buf = Buffer.alloc(size * size * 4);
  const cx = size / 2;
  const cy = size / 2;
  const scale = maskable ? 0.76 : 1;
  const dialR = size * 0.32 * scale;
  const ringOuter = size * 0.275 * scale;
  const ringWidth = size * 0.028 * scale;
  const handWidth = size * 0.044 * scale;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const t = (x + y) / (2 * size);
      let color = [
        Math.round(DEEP_GREEN[0] * (1 - t) + DEEP_DARK[0] * t),
        Math.round(DEEP_GREEN[1] * (1 - t) + DEEP_DARK[1] * t),
        Math.round(DEEP_GREEN[2] * (1 - t) + DEEP_DARK[2] * t),
        255,
      ];

      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      const d = Math.hypot(dx, dy);

      // Cream dial circle
      const dialAlpha = Math.max(0, Math.min(1, dialR + 0.75 - d));
      if (dialAlpha > 0) {
        color = mixColor(color, CREAM, dialAlpha);
      }

      // Soft green inner ring
      const ringDist = Math.abs(d - ringOuter) - ringWidth / 2;
      const ringAlpha = Math.max(0, Math.min(1, 0.75 - ringDist));
      if (ringAlpha > 0 && d <= dialR) {
        color = mixColor(color, SOFT, ringAlpha);
      }

      // Cardinal dots
      const dotOffset = size * 0.275 * scale;
      const dotR = size * 0.02 * scale;
      const dots = [
        [cx, cy - dotOffset],
        [cx + dotOffset, cy],
        [cx, cy + dotOffset],
        [cx - dotOffset, cy],
      ];
      for (const [qx, qy] of dots) {
        const dd = Math.hypot(x + 0.5 - qx, y + 0.5 - qy);
        const da = Math.max(0, Math.min(1, dotR + 0.75 - dd));
        if (da > 0) color = mixColor(color, SAGE, da);
      }

      // Clock hands
      const dHour = distToSegment(x + 0.5, y + 0.5, cx, cy, cx, cy - size * 0.19 * scale);
      const dMin = distToSegment(x + 0.5, y + 0.5, cx, cy, cx + size * 0.14 * scale, cy + size * 0.08 * scale);
      const handDist = Math.min(dHour, dMin) - handWidth / 2;
      const handAlpha = Math.max(0, Math.min(1, 0.75 - handDist));
      if (handAlpha > 0) {
        color = mixColor(color, DEEP_GREEN, handAlpha);
      }

      // Center pivot
      const pivotR = size * 0.036 * scale;
      const pivotAlpha = Math.max(0, Math.min(1, pivotR + 0.75 - d));
      if (pivotAlpha > 0) {
        color = mixColor(color, SAGE, pivotAlpha);
      }

      const idx = (y * size + x) * 4;
      buf[idx] = color[0];
      buf[idx + 1] = color[1];
      buf[idx + 2] = color[2];
      buf[idx + 3] = 255;
    }
  }

  return encodePng(size, size, buf);
}

fs.mkdirSync(ICONS_DIR, { recursive: true });
fs.writeFileSync(path.join(ICONS_DIR, 'icon-180.png'), renderIcon(180));
fs.writeFileSync(path.join(ICONS_DIR, 'icon-192.png'), renderIcon(192));
fs.writeFileSync(path.join(ICONS_DIR, 'icon-512.png'), renderIcon(512));
fs.writeFileSync(path.join(ICONS_DIR, 'icon-maskable-512.png'), renderIcon(512, { maskable: true }));
console.log('Generated provisional SamiTime PWA icons in icons/');
