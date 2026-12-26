'use strict';
/*
 * Generates the WorkerPayroll app icons (PNG) with zero dependencies:
 *   public/icons/icon-192.png          (any, rounded corners)
 *   public/icons/icon-512.png          (any, rounded corners)
 *   public/icons/icon-maskable-512.png (maskable, full bleed)
 *   public/icons/apple-touch-icon.png  (180x180, full bleed)
 * Run: node scripts/make_icons.js
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const OUT_DIR = path.join(__dirname, '..', 'public', 'icons');
fs.mkdirSync(OUT_DIR, { recursive: true });

// ---------- PNG encoder (RGBA, 8-bit) ----------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}
function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter: none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 6;  // colour type: RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------- Glyph: stylised Indian Rupee (₹) ----------
function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy || 1;
  let t = ((px - ax) * dx + (py - ay) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * dx, cy = ay + t * dy;
  return Math.hypot(px - cx, py - cy);
}
// Coordinates in glyph space (0..1). Returns true when the point is inside the ₹ shape.
function inGlyph(x, y) {
  // top bar
  if (x >= 0.20 && x <= 0.80 && y >= 0.10 && y <= 0.185) return true;
  // second bar
  if (x >= 0.20 && x <= 0.72 && y >= 0.36 && y <= 0.445) return true;
  // vertical stem on the left (joins both bars)
  if (x >= 0.26 && x <= 0.345 && y >= 0.10 && y <= 0.46) return true;
  // bowl: right half of a thick ring joining the two bars
  const dx = x - 0.42, dy = y - 0.2725;
  if (dx >= 0) {
    const d = Math.hypot(dx, dy);
    if (d >= 0.0875 && d <= 0.1725) return true;
  }
  // diagonal leg (from the stem down to the bottom right)
  if (distToSegment(x, y, 0.30, 0.40, 0.74, 0.86) <= 0.045) return true;
  return false;
}
// Rounded-rectangle test in normalized 0..1 space
function insideRounded(x, y, radius) {
  if (x < 0 || x > 1 || y < 0 || y > 1) return false;
  const r = radius;
  const cx = Math.min(Math.max(x, r), 1 - r);
  const cy = Math.min(Math.max(y, r), 1 - r);
  if (x >= r && x <= 1 - r) return true;
  if (y >= r && y <= 1 - r) return true;
  return (x - cx) * (x - cx) + (y - cy) * (y - cy) <= r * r;
}

// ---------- Renderer ----------
function lerp(a, b, t) { return a + (b - a) * t; }
function renderIcon(size, opts) {
  const { rounded, glyphScale } = opts; // rounded: corner radius 0 = square; glyphScale: 0..1
  const rgba = Buffer.alloc(size * size * 4);
  const S = 3; // supersampling for smooth edges
  const top = [18, 128, 159];   // #12809f
  const bottom = [10, 91, 115]; // #0a5b73
  const white = [255, 255, 255];
  const cx = 0.5, cy = 0.5;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let sr = 0, sg = 0, sb = 0, inside = 0;
      for (let sy = 0; sy < S; sy++) {
        for (let sx = 0; sx < S; sx++) {
          const nx = (px + (sx + 0.5) / S) / size;
          const ny = (py + (sy + 0.5) / S) / size;
          if (rounded > 0 && !insideRounded(nx, ny, rounded)) continue;
          inside++;
          const gx = (nx - cx) / glyphScale + 0.5;
          const gy = (ny - cy) / glyphScale + 0.5;
          const isGlyph = gx >= 0 && gx <= 1 && gy >= 0 && gy <= 1 && inGlyph(gx, gy);
          const t = ny;
          let r = isGlyph ? white[0] : lerp(top[0], bottom[0], t);
          let g = isGlyph ? white[1] : lerp(top[1], bottom[1], t);
          let b = isGlyph ? white[2] : lerp(top[2], bottom[2], t);
          sr += r; sg += g; sb += b;
        }
      }
      const i = (py * size + px) * 4;
      const total = S * S;
      if (inside > 0) {
        rgba[i] = Math.round(sr / inside);
        rgba[i + 1] = Math.round(sg / inside);
        rgba[i + 2] = Math.round(sb / inside);
        rgba[i + 3] = Math.round((inside / total) * 255);
      } else {
        rgba[i] = rgba[i + 1] = rgba[i + 2] = rgba[i + 3] = 0;
      }
    }
  }
  return encodePng(size, size, rgba);
}

if (require.main === module) {
  const icons = [
    { file: 'icon-192.png', size: 192, opts: { rounded: 0.20, glyphScale: 0.84 } },
    { file: 'icon-512.png', size: 512, opts: { rounded: 0.20, glyphScale: 0.84 } },
    { file: 'icon-maskable-512.png', size: 512, opts: { rounded: 0, glyphScale: 0.72 } },
    { file: 'apple-touch-icon.png', size: 180, opts: { rounded: 0, glyphScale: 0.80 } },
  ];
  for (const ic of icons) {
    const buf = renderIcon(ic.size, ic.opts);
    fs.writeFileSync(path.join(OUT_DIR, ic.file), buf);
    console.log(`icon ${ic.file} ${ic.size}x${ic.size} (${buf.length} bytes)`);
  }
}

module.exports = { renderIcon, encodePng, inGlyph };
