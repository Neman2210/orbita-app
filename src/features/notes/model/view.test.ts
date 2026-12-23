import { expect, test } from 'vitest';
import type { Note } from '@/data';
import { byRecent, matches, noteDate, notePreview, noteTitle, plural, searchWords } from './view';

const note = (fields: Partial<Note>): Note => ({
  id: 'n', folderId: null, title: '', content: null, plainText: '', color: null, pinned: false, trashedAt: null,
  conflictOf: null, order: 0, createdAt: 0, updatedAt: 0, deletedAt: null, deviceId: 'd', ...fields,
});

test('без названия берётся первая строка, и в тексте она не повторяется', () => {
  const untitled = note({ plainText: '\nКупить\nхлеб\nсыр' });
  expect([noteTitle(untitled), notePreview(untitled)]).toEqual(['Купить', 'хлеб сыр']);
  expect(noteTitle(note({}))).toBe('Без названия');
  expect(notePreview(note({ title: 'Список', plainText: 'хлеб' }))).toBe('хлеб');
});

test('поиск: все слова, без учёта регистра и «ё», в названии и тексте', () => {
  const item = note({ title: 'Ёлка', plainText: 'Гирлянда и шары' });
  expect(matches(item, searchWords(' елка ГИРЛ '))).toBe(true);
  expect(matches(item, searchWords('ёлка снег'))).toBe(false);
  // «й» и «ё» двумя символами: так имена файлов и текст приходят с iPhone и Mac.
  const apart = note({ title: 'Чай'.normalize('NFD'), plainText: 'Ёжик'.normalize('NFD') });
  expect('Чай'.normalize('NFD')).toHaveLength(4);
  expect(matches(apart, searchWords('чай ежик'))).toBe(true);
  expect(matches(note({ title: 'Чай' }), searchWords('чай'.normalize('NFD')))).toBe(true);
});

test('найденное в глубине текста видно в превью', () => {
  const item = note({ title: 'т', plainText: `${'слово '.repeat(50)}Иголка в конце` });
  expect(notePreview(item, searchWords('иголка'))).toMatch(/^…слово.*Иголка/);
});

test('порядок, даты и числа', () => {
  const list = [note({ id: 'старая', updatedAt: 1 }), note({ id: 'новая', updatedAt: 2 }), note({ id: 'важная', pinned: true })];
  expect(list.sort(byRecent).map((item) => item.id)).toEqual(['важная', 'новая', 'старая']);
  const now = new Date(2026, 11, 23, 18);
  expect(noteDate(new Date(2026, 11, 23, 9, 5).getTime(), now)).toBe('09:05');
  expect(noteDate(new Date(2026, 11, 22).getTime(), now)).toBe('22 декабря');
  expect(noteDate(new Date(2025, 0, 2).getTime(), now)).toBe('2 января 2025');
  expect([1, 3, 11, 22, 25].map((count) => plural(count, 'запись', 'записи', 'записей'))).toEqual([
    '1 запись', '3 записи', '11 записей', '22 записи', '25 записей',
  ]);
});
