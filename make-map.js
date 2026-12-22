// make-map.js — Generates starter data/map.png (370x244) from the default island layout
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const COLS = 370, ROWS = 244;

const land  = Array.from({ length: ROWS }, () => Array(COLS).fill(false));
const rocks = Array.from({ length: ROWS }, () => Array(COLS).fill(false));
const water = Array.from({ length: ROWS }, () => Array(COLS).fill(false));

for (let y = 5; y < ROWS - 5; y++) for (let x = 5; x < COLS - 5; x++) {
  const nx = Math.abs(x - COLS / 2) / (COLS * 0.48), ny = Math.abs(y - ROWS / 2) / (ROWS * 0.48);
  if (nx ** 2.4 + ny ** 2.4 <= 1.02 + 0.08 * Math.sin(x * 0.05) + 0.08 * Math.cos(y * 0.06) + 0.05 * Math.sin((x - y) * 0.04)) land[y][x] = true;
}
const addRock = (x1, y1, x2, y2) => { for (let y = y1; y <= y2; y++) for (let x = x1; x <= x2; x++) if (land[y]?.[x]) rocks[y][x] = true; };
const addWater = (cx, cy, rx, ry) => {
  for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++)
    if (land[y]?.[x] && !rocks[y][x] && ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1 + 0.18 * Math.sin(x * 0.35 + y * 0.28)) water[y][x] = true;
};

for (const [x1, x2] of [[50,62],[90,104],[130,140],[164,174],[196,206],[230,240],[266,280],[308,320]]) {
  addRock(x1, 66, x2, 106); addRock(x1, 138, x2, 178);
}
addWater(140, 52, 6, 6); addWater(230, 192, 6, 6); addWater(185, 96, 6, 5); addWater(185, 148, 6, 5);
addWater(118, 122, 5, 5); addWater(252, 122, 5, 5); addWater(56, 52, 5, 5); addWater(314, 192, 5, 5);
addWater(104, 190, 5, 5); addWater(266, 54, 5, 5);

const laneYs = [52, 122, 192], roadXs = [38, 75, 118, 152, 185, 218, 252, 295, 332];
const isRoad = (x, y) => {
  if (!land[y][x] || rocks[y][x] || water[y][x]) return false;
  for (const ly of laneYs) if (Math.abs(y - ly) <= 2 && x >= 36 && x <= 334) return true;
  for (const rx of roadXs) if (Math.abs(x - rx) <= 2 && y >= 50 && y <= 194) return true;
  return false;
};

const stride = 1 + COLS * 4;
const raw = Buffer.alloc(ROWS * stride);
const setPx = (x, y, r, g, b, a = 255) => {
  if (x < 0 || x >= COLS || y < 0 || y >= ROWS) return;
  const i = y * stride + 1 + x * 4;
  raw[i] = r; raw[i + 1] = g; raw[i + 2] = b; raw[i + 3] = a;
};

for (let y = 0; y < ROWS; y++) {
  raw[y * stride] = 0;
  for (let x = 0; x < COLS; x++) {
    if (!land[y][x]) setPx(x, y, 0, 0, 0, 0);
    else if (rocks[y][x]) setPx(x, y, 85, 85, 85, 255);
    else if (water[y][x]) setPx(x, y, 0, 153, 255, 255);
    else if (isRoad(x, y)) setPx(x, y, 154, 99, 36, 255);
    else setPx(x, y, 60, 180, 75, 255);
  }
}

const VEINS = [
  [36,50],[36,190],[60,120],[84,50],[84,190],[116,50],[116,190],
  [140,120],[184,120],[228,120],[250,50],[250,190],[284,50],[284,190],
  [308,120],[330,50],[330,190]
];
for (const [gx, gy] of VEINS)
  for (let y = gy; y < gy + 3; y++) for (let x = gx; x < gx + 3; x++) setPx(x, y, 255, 225, 25, 255);

const TOWERS = [[36,84],[36,156],[183,24],[183,216],[150,50],[216,50],[150,120],[216,120],[150,190],[216,190],[330,84],[330,156]];
for (const [gx, gy] of TOWERS)
  for (let y = gy; y < gy + 4; y++) for (let x = gx; x < gx + 4; x++) setPx(x, y, 145, 30, 180, 255);

setPx(75, 120, 0, 0, 255, 255);    // P1 start anchor
setPx(295, 120, 255, 0, 0, 255);   // P2 start anchor

const CRC_TBL = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TBL[n] = c >>> 0;
}
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TBL[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 4, 'ascii');
  if (data.length) data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
};

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(COLS, 0);
ihdr.writeUInt32BE(ROWS, 4);
ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA

const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(raw)),
  chunk('IEND', Buffer.alloc(0))
]);

fs.mkdirSync(path.join(__dirname, 'data'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'data', 'map.png'), png);
console.log('Created data/map.png (370x244)');