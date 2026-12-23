import { deflateSync } from 'node:zlib';

type Paint = (x: number, y: number) => readonly [number, number, number];

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  let crc = 0xffffffff;
  for (const byte of body) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  const tail = Buffer.alloc(8);
  tail.writeUInt32BE(data.length, 0);
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(~crc >>> 0);
  return Buffer.concat([tail.subarray(0, 4), body, sum]);
}

/** PNG, нарисованный формулой. Заменяет обои: настоящие в тесты и снимки не попадают. */
export function samplePicture(width: number, height: number, paint: Paint): Buffer {
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = y * (width * 3 + 1) + 1 + x * 3;
      paint(x / width, y / height).forEach((value, channel) => {
        rows[at + channel] = Math.max(0, Math.min(255, Math.round(value)));
      });
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const mix = (a: number, b: number, share: number) => a + (b - a) * share;
/** Гребни холмов: видно и цвет, и резкость. */
const ridge = (x: number, base: number, seed: number) =>
  base + 0.06 * Math.sin(x * 9 + seed) + 0.03 * Math.sin(x * 23 + seed * 2) + 0.012 * Math.sin(x * 71 + seed * 5);

/** Ночь: тёмное небо, луна, силуэты. */
export const nightScene: Paint = (x, y) => {
  if (y > ridge(x, 0.82, 1)) return [12, 10, 26];
  if (y > ridge(x, 0.68, 4)) return [34, 24, 66];
  if (Math.hypot((x - 0.72) * 1.6, y - 0.24) < 0.09) return [255, 236, 196];
  return [mix(14, 196, y * y), mix(18, 72, y * y), mix(52, 128, y)];
};

/** День: почти белое небо, самый трудный случай для текста. */
export const dayScene: Paint = (x, y) => {
  if (y > ridge(x, 0.84, 2)) return [92, 172, 96];
  if (y > ridge(x, 0.7, 3)) return [168, 214, 158];
  if (Math.hypot((x - 0.3) * 1.6, y - 0.22) < 0.1) return [255, 214, 92];
  return [mix(196, 255, y), mix(228, 250, y), 255];
};
