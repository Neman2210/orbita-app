import { expect, test } from 'vitest';
import { groupLinks, hiddenHost } from './links';

test('подпись-адрес сверяется с настоящим сайтом', () => {
  expect(hiddenHost('карта площадки', 'https://example.com/map')).toBeNull();
  expect(hiddenHost('https://www.example.com/map', 'https://example.com/other')).toBeNull();
  expect(hiddenHost('campus.example.edu', 'https://example.com/login')).toBe('example.com');
  expect(hiddenHost('Вход: https://campus.example.edu/ru', 'https://campus.example.edu.example.com/')).toBe('campus.example.edu.example.com');
  expect(hiddenHost('campus.example.edu', 'https://campus.example.edu@example.com/')).toBe('example.com');
});

test('файл на самом кампусе не считается подменой', () => {
  expect(hiddenHost('план.pdf', 'https://campus.example.edu/api/files/1')).toBeNull();
});

test('похожие буквы, широкие точки и невидимые знаки подпись не спасают', () => {
  // Первая «а» русская.
  expect(hiddenHost('exаmple.com', 'https://example.com/')).toBe('example.com');
  expect(hiddenHost('campus．example．edu．kz', 'https://example.com/')).toBe('example.com');
  expect(hiddenHost('campus.\u200bexample.edu', 'https://example.com/')).toBe('example.com');
});

test('ссылка, разрезанная жирным, оценивается целиком', () => {
  const href = 'https://example.com/';
  const groups = groupLinks([
    { text: 'exa', bold: false, href },
    { text: 'mple.com', bold: true, href },
    { text: ' и текст', bold: false, href: null },
  ]);
  expect(groups.map(({ parts }) => parts.length)).toEqual([2, 1]);
  expect(hiddenHost(groups[0]?.parts.map(({ text }) => text).join('') ?? '', href)).toBeNull();
});

test('имя файла это не адрес, а адрес в имени вложения всё равно виден', () => {
  const href = 'https://example.com/files/1';
  expect(['план.pdf', 'отчёт.v2.docx', 'Лекция 3.pptx'].map((name) => hiddenHost(name, href))).toEqual([null, null, null]);
  expect(hiddenHost('архив.zip', href, { isFile: true })).toBeNull();
  expect(hiddenHost('архив.zip', href)).toBe('example.com');
  expect(hiddenHost('campus.example.edu', href, { isFile: true })).toBe('example.com');
  expect(hiddenHost('campus.example.edu/план.pdf', href, { isFile: true })).toBe('example.com');
});
