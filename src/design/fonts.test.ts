import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { brotliDecompressSync } from 'node:zlib';
import { expect, it } from 'vitest';

// `?raw` здесь не подходит: в тестах CSS отключён.
const css = readFileSync(resolve('src/design/fonts.css'), 'utf8');
const faces = [...css.matchAll(/font-family: '([^']+)'[\s\S]*?url\('([^']+)'\)[\s\S]*?unicode-range: ([^;]+);/g)].map(
  ([, family = '', url = '', range = '']) => ({ family, file: resolve('src/design', url), range }),
);

const knownTags = 63;
const cmapTag = 0;
/** Таблицы WOFF2 с преобразованием: у `glyf` (10) и `loca` (11) длина записана иначе. */
const transformedTags = [10, 11];

/** Символы из таблицы cmap файла WOFF2. */
function glyphs(file: string): Set<number> {
  const data = readFileSync(file);
  let position = 48;
  const base128 = () => {
    let value = 0;
    for (;;) {
      const byte = data.readUInt8(position++);
      value = value * 128 + (byte & 127);
      if (byte < 128) return value;
    }
  };
  let offset = 0;
  let cmapOffset = -1;
  for (let index = 0; index < data.readUInt16BE(12); index++) {
    const flags = data.readUInt8(position++);
    const tag = flags & 63;
    if (tag === knownTags) position += 4;
    const original = base128();
    const version = flags >> 6;
    const transformed = transformedTags.includes(tag) ? version === 0 : version !== 0;
    if (tag === cmapTag) cmapOffset = offset;
    offset += transformed ? base128() : original;
  }
  const tables = brotliDecompressSync(data.subarray(position, position + data.readUInt32BE(20)));
  const cmap = tables.subarray(cmapOffset);
  const found = new Set<number>();
  for (let index = 0; index < cmap.readUInt16BE(2); index++) {
    const table = cmap.subarray(cmap.readUInt32BE(4 + index * 8 + 4));
    const format = table.readUInt16BE(0);
    if (format === 4) {
      const segments = table.readUInt16BE(6) / 2;
      for (let segment = 0; segment < segments; segment++) {
        const end = table.readUInt16BE(14 + segment * 2);
        const start = table.readUInt16BE(16 + segments * 2 + segment * 2);
        for (let code = start; code <= end && code !== 0xffff; code++) found.add(code);
      }
    } else if (format === 12) {
      for (let group = 0; group < table.readUInt32BE(12); group++) {
        const start = table.readUInt32BE(16 + group * 12);
        for (let code = start; code <= table.readUInt32BE(20 + group * 12); code++) found.add(code);
      }
    }
  }
  return found;
}

const inRange = (code: number, range: string) =>
  range.split(',').some((part) => {
    const [from = '', to = from] = part.trim().slice(2).split('-');
    return code >= parseInt(from, 16) && code <= parseInt(to, 16);
  });

function missing(family: string, required: string): string[] {
  const sets = faces.filter((face) => face.family === family).map((face) => ({ ...face, found: glyphs(face.file) }));
  return [...required].filter((char) => {
    const code = char.codePointAt(0) ?? 0;
    return !sets.some((face) => face.found.has(code) && inRange(code, face.range));
  });
}

it('в приложении один шрифт, четыре набора символов', () => {
  expect(faces.map((face) => face.family)).toEqual(Array(4).fill('Commissioner'));
});

it('содержит русские и казахские буквы, цифры и знаки', () => {
  expect(missing('Commissioner', 'АБВГДЕЁЖЯабвгдеёжя№—–«»…0123456789%:₸')).toEqual([]);
  expect(missing('Commissioner', 'ӘәҒғҚқҢңӨөҰұҮүҺһІі')).toEqual([]);
});
