// Generates build/icon.png (1024×1024). electron-builder turns it into .icns/.ico.
// Run: npm run icon
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';

const N = 1024, SS = 3;
const img = new Float64Array(N * N * 4);

const M = 100, R = 185; // macOS-style margin and corner radius
function inRoundRect(x, y) {
  const x0 = M, y0 = M, x1 = N - M, y1 = N - M;
  const cx = Math.min(Math.max(x, x0 + R), x1 - R), cy = Math.min(Math.max(y, y0 + R), y1 - R);
  return x >= x0 && x <= x1 && y >= y0 && y <= y1 && Math.hypot(x - cx, y - cy) <= R;
}
function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.max(Math.abs(px - (ax + t * dx)), Math.abs(py - (ay + t * dy))); // square caps
}
// Floor plan: room with a door gap and an inner wall, plus a dimension line.
const W = 34;
const walls = [
  [300, 300, 724, 300], [724, 300, 724, 620], [724, 620, 520, 620], [420, 620, 300, 620], [300, 620, 300, 300],
  [520, 300, 520, 470],
];
const dims = [[300, 735, 724, 735], [300, 705, 300, 765], [724, 705, 724, 765]];
const ticks = [[285, 750, 315, 720], [709, 750, 739, 720]];

function sample(x, y) {
  if (!inRoundRect(x, y)) return null;
  const t = (y - M) / (N - 2 * M);
  let c = [0x2f + (0x0a - 0x2f) * t, 0x8c + (0x4f - 0x8c) * t, 0xff + (0xd0 - 0xff) * t];
  for (const [ax, ay, bx, by] of walls) if (segDist(x, y, ax, ay, bx, by) <= W / 2) c = [255, 255, 255];
  for (const [ax, ay, bx, by] of [...dims, ...ticks]) {
    const dx = bx - ax, dy = by - ay;
    const tt = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
    if (Math.hypot(x - (ax + tt * dx), y - (ay + tt * dy)) <= 6) c = [205, 228, 255];
  }
  return c;
}

for (let y = 0; y < N; y++) {
  for (let x = 0; x < N; x++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
      const c = sample(x + (sx + 0.5) / SS, y + (sy + 0.5) / SS);
      if (c) { r += c[0]; g += c[1]; b += c[2]; a++; }
    }
    const i = (y * N + x) * 4;
    if (a) { img[i] = r / a; img[i + 1] = g / a; img[i + 2] = b / a; img[i + 3] = (a / (SS * SS)) * 255; }
  }
}

const raw = Buffer.alloc(N * (N * 4 + 1));
for (let y = 0; y < N; y++) {
  raw[y * (N * 4 + 1)] = 0;
  for (let x = 0; x < N * 4; x++) raw[y * (N * 4 + 1) + 1 + x] = Math.round(img[y * N * 4 + x]);
}
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
};
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(N, 0); ihdr.writeUInt32BE(N, 4); ihdr[8] = 8; ihdr[9] = 6;
mkdirSync('build', { recursive: true });
writeFileSync('build/icon.png', Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
]));
console.log('wrote build/icon.png');
