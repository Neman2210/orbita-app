import { join } from 'node:path';
import { expect, it } from 'vitest';
import { isAppUrl } from './origin.ts';
import { resolveAsset } from './resolveAsset.ts';

const root = join('C:', 'app', 'dist');

it('отдаёт файлы сборки, а адреса разделов ведёт на index.html', () => {
  expect(resolveAsset(root, '/assets/index.js')).toBe(join(root, 'assets', 'index.js'));
  expect(resolveAsset(root, '/')).toBe(join(root, 'index.html'));
  expect(resolveAsset(root, '/notes/123')).toBe(join(root, 'index.html'));
});

it('не выпускает за пределы сборки', () => {
  for (const path of ['/../secret.txt', '/..%2f..%2fsecret.txt', '/..\\..\\secret.txt', '/%00.js', '/%E0%A4%A']) {
    expect(resolveAsset(root, path)).toBeNull();
  }
  expect(resolveAsset(root, '/../dist-electron/main.cjs')).toBeNull();
});

it('доверяет только своему адресу', () => {
  expect(isAppUrl('app://orbita/today')).toBe(true);
  for (const url of ['app://other/', 'https://orbita/', 'app://orbita.evil/', 'file:///C:/x.html', 'мусор']) {
    expect(isAppUrl(url)).toBe(false);
  }
});
