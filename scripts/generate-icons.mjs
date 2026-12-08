import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const iconsDir = path.resolve(process.cwd(), "src-tauri", "icons");
fs.mkdirSync(iconsDir, { recursive: true });

// CRC32 table for valid PNG chunks
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0; // filter None
    rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makeChunk("IHDR", ihdr),
    makeChunk("IDAT", compressed),
    makeChunk("IEND", Buffer.alloc(0)),
  ]);
}

function drawIcon(size) {
  const buf = Buffer.alloc(size * size * 4);
  const pad = size * 0.08;
  const radius = size * 0.24;
  const inner = size - pad * 2;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const nx = x + 0.5;
      const ny = y + 0.5;

      // Signed distance to rounded rectangle
      const cx = Math.max(pad + radius, Math.min(size - pad - radius, nx));
      const cy = Math.max(pad + radius, Math.min(size - pad - radius, ny));
      const dx = nx - cx;
      const dy = ny - cy;
      const dist = Math.hypot(dx, dy) - radius;

      if (dist > 0.8) {
        buf[idx] = 0;
        buf[idx + 1] = 0;
        buf[idx + 2] = 0;
        buf[idx + 3] = 0;
        continue;
      }

      const alpha = dist > -0.8 ? Math.round(((0.8 - dist) / 1.6) * 255) : 255;

      // Dark obsidian-indigo gradient background
      const t = (nx + ny) / (2 * size);
      let r = Math.round(16 + t * 14);
      let g = Math.round(20 + t * 18);
      let b = Math.round(34 + t * 32);

      // Subtle top-left border highlight
      if (dist > -size * 0.03) {
        r = Math.min(255, r + 42);
        g = Math.min(255, g + 58);
        b = Math.min(255, b + 95);
      }

      // Draw a crisp ">_" Codex prompt chevron + underscore in luminous cyan/emerald
      const ux = (nx - pad) / inner;
      const uy = (ny - pad) / inner;

      // Chevron ">" centered on left-center: from (0.24, 0.30) -> (0.48, 0.50) -> (0.24, 0.70)
      const segDist = (ax, ay, bx, by) => {
        const vx = bx - ax;
        const vy = by - ay;
        const wx = ux - ax;
        const wy = uy - ay;
        const len2 = vx * vx + vy * vy;
        const proj = Math.max(0, Math.min(1, (wx * vx + wy * vy) / len2));
        return Math.hypot(ux - (ax + proj * vx), uy - (ay + proj * vy));
      };

      const d1 = segDist(0.24, 0.30, 0.47, 0.50);
      const d2 = segDist(0.47, 0.50, 0.24, 0.70);
      const d3 = segDist(0.53, 0.68, 0.77, 0.68);
      const dDot = Math.hypot(ux - 0.72, uy - 0.32);

      const stroke = 0.055;
      const glyphDist = Math.min(d1, d2, d3);

      if (glyphDist < stroke) {
        const mix = Math.min(1, (stroke - glyphDist) / 0.02);
        r = Math.round(r * (1 - mix) + 56 * mix);
        g = Math.round(g * (1 - mix) + 226 * mix);
        b = Math.round(b * (1 - mix) + 196 * mix);
      } else if (dDot < 0.075) {
        const mix = Math.min(1, (0.075 - dDot) / 0.02);
        r = Math.round(r * (1 - mix) + 99 * mix);
        g = Math.round(g * (1 - mix) + 155 * mix);
        b = Math.round(b * (1 - mix) + 255 * mix);
      }

      buf[idx] = r;
      buf[idx + 1] = g;
      buf[idx + 2] = b;
      buf[idx + 3] = alpha;
    }
  }
  return buf;
}

function buildIco(entries) {
  const count = entries.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // ICO type
  header.writeUInt16LE(count, 4);

  const dir = Buffer.alloc(16 * count);
  let offset = 6 + 16 * count;
  const payloads = [];

  for (let i = 0; i < count; i++) {
    const { size, png } = entries[i];
    const base = i * 16;
    dir[base] = size >= 256 ? 0 : size;
    dir[base + 1] = size >= 256 ? 0 : size;
    dir[base + 2] = 0;
    dir[base + 3] = 0;
    dir.writeUInt16LE(1, base + 4);
    dir.writeUInt16LE(32, base + 6);
    dir.writeUInt32LE(png.length, base + 8);
    dir.writeUInt32LE(offset, base + 12);
    offset += png.length;
    payloads.push(png);
  }

  return Buffer.concat([header, dir, ...payloads]);
}

function buildIcns(entries) {
  const chunks = entries.map(({ type, png }) => {
    const header = Buffer.alloc(8);
    header.write(type, 0, 4, "ascii");
    header.writeUInt32BE(8 + png.length, 4);
    return Buffer.concat([header, png]);
  });
  const totalLen = 8 + chunks.reduce((acc, c) => acc + c.length, 0);
  const root = Buffer.alloc(8);
  root.write("icns", 0, 4, "ascii");
  root.writeUInt32BE(totalLen, 4);
  return Buffer.concat([root, ...chunks]);
}

const p32 = encodePng(32, 32, drawIcon(32));
const p128 = encodePng(128, 128, drawIcon(128));
const p256 = encodePng(256, 256, drawIcon(256));

fs.writeFileSync(path.join(iconsDir, "32x32.png"), p32);
fs.writeFileSync(path.join(iconsDir, "128x128.png"), p128);
fs.writeFileSync(path.join(iconsDir, "128x128@2x.png"), p256);
fs.writeFileSync(
  path.join(iconsDir, "icon.ico"),
  buildIco([
    { size: 32, png: p32 },
    { size: 128, png: p128 },
    { size: 256, png: p256 },
  ])
);
fs.writeFileSync(
  path.join(iconsDir, "icon.icns"),
  buildIcns([
    { type: "ic07", png: p128 },
    { type: "ic08", png: p256 },
  ])
);

console.log("Generated CodexAgy icons in", iconsDir);
