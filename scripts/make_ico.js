'use strict';
/*
 * Generates the app icons used outside the browser:
 *   desktop/WorkerPayroll.ico                                (Windows shortcut / exe icon, 16..256 px)
 *   android/res/mipmap-<density>/ic_launcher.png            (Android launcher icons 48..192 px)
 *   android/res/drawable/ic_stat_workerpayroll.png          (white notification small icon for Android)
 * Zero dependencies. Run: node scripts/make_ico.js
 */
const fs = require('fs');
const path = require('path');
const { renderIcon, encodePng, inGlyph } = require('./make_icons.js');

const ROOT = path.join(__dirname, '..');

// ---------- Windows .ico writer (PNG-compressed images) ----------
function buildIco(images) {
  const count = images.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(count, 4);
  const entries = [];
  let offset = 6 + count * 16;
  for (const img of images) {
    const e = Buffer.alloc(16);
    e[0] = img.size >= 256 ? 0 : img.size; // width (0 means 256)
    e[1] = img.size >= 256 ? 0 : img.size; // height
    e[2] = 0; // palette colours
    e[3] = 0; // reserved
    e.writeUInt16LE(1, 4); // colour planes
    e.writeUInt16LE(32, 6); // bits per pixel
    e.writeUInt32LE(img.png.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += img.png.length;
    entries.push(e);
  }
  return Buffer.concat([header, ...entries, ...images.map((i) => i.png)]);
}

const icoSizes = [16, 24, 32, 48, 64, 128, 256];
const icoImages = icoSizes.map((size) => ({
  size,
  png: renderIcon(size, { rounded: 0.20, glyphScale: 0.84 }),
}));
const desktopDir = path.join(ROOT, 'desktop');
fs.mkdirSync(desktopDir, { recursive: true });
const icoPath = path.join(desktopDir, 'WorkerPayroll.ico');
fs.writeFileSync(icoPath, buildIco(icoImages));
console.log(`desktop/WorkerPayroll.ico (${icoSizes.join(', ')} px, ${fs.statSync(icoPath).size} bytes)`);

// ---------- Android launcher icons ----------
const androidRes = path.join(ROOT, 'android', 'res');
const densities = [
  ['mdpi', 48],
  ['hdpi', 72],
  ['xhdpi', 96],
  ['xxhdpi', 144],
  ['xxxhdpi', 192],
];
for (const [density, size] of densities) {
  const dir = path.join(androidRes, 'mipmap-' + density);
  fs.mkdirSync(dir, { recursive: true });
  const png = renderIcon(size, { rounded: 0.20, glyphScale: 0.84 });
  fs.writeFileSync(path.join(dir, 'ic_launcher.png'), png);
  console.log(`android/res/mipmap-${density}/ic_launcher.png (${size}x${size}, ${png.length} bytes)`);
}

// ---------- Android notification small icon (white silhouette, transparent background) ----------
function renderWhiteGlyph(size, glyphScale) {
  const rgba = Buffer.alloc(size * size * 4);
  const SS = 4;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let hits = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const nx = (px + (sx + 0.5) / SS) / size;
          const ny = (py + (sy + 0.5) / SS) / size;
          const gx = (nx - 0.5) / glyphScale + 0.5;
          const gy = (ny - 0.5) / glyphScale + 0.5;
          if (gx >= 0 && gx <= 1 && gy >= 0 && gy <= 1 && inGlyph(gx, gy)) hits++;
        }
      }
      const i = (py * size + px) * 4;
      rgba[i] = 255;
      rgba[i + 1] = 255;
      rgba[i + 2] = 255;
      rgba[i + 3] = Math.round((hits / (SS * SS)) * 255);
    }
  }
  return encodePng(size, size, rgba);
}
const drawableDir = path.join(androidRes, 'drawable');
fs.mkdirSync(drawableDir, { recursive: true });
const notifIcon = renderWhiteGlyph(96, 0.72);
fs.writeFileSync(path.join(drawableDir, 'ic_stat_workerpayroll.png'), notifIcon);
console.log(`android/res/drawable/ic_stat_workerpayroll.png (96x96 white silhouette, ${notifIcon.length} bytes)`);
