import { describe, expect, test } from 'vitest';
import type { Folder } from '@/data';
import { folderRows, moveTargets, subtreeIds } from './folders';

const folder = (id: string, parentId: string | null = null, name = id): Folder => ({
  id,
  name,
  parentId,
  color: null,
  order: 0,
  createdAt: 0,
  updatedAt: 0,
  deletedAt: null,
  deviceId: 'd',
});
const shape = (folders: Folder[]) => folderRows(folders).map((row) => `${row.depth}${row.folder.id}`);

describe('дерево папок', () => {
  test('вложенность и порядок по названию', () => {
    expect(shape([folder('б'), folder('в', 'а'), folder('а'), folder('г', 'в')])).toEqual(['0а', '1в', '2г', '0б']);
  });

  test('родителя удалили на другом устройстве: папка видна на верхнем уровне', () => {
    expect(shape([folder('а', 'нет')])).toEqual(['0а']);
  });

  test('круг, собранный двумя устройствами, не вешает приложение и не прячет папки', () => {
    const loop = [folder('а', 'б'), folder('б', 'а'), folder('в', 'в'), folder('г')];
    expect(shape(loop).map((row) => row.slice(1)).sort()).toEqual(['а', 'б', 'в', 'г']);
    expect(subtreeIds(loop, 'а').sort()).toEqual(['а', 'б']);
  });

  test('нельзя переместить в себя, в своё содержимое и в несуществующую', () => {
    const folders = [folder('а'), folder('б', 'а'), folder('в', 'б'), folder('г')];
    expect(moveTargets(folders, 'а').map(({ id }) => id)).toEqual(['г']);
  });

  test('очень глубокая вложенность не переполняет стек', () => {
    const chain = Array.from({ length: 20_000 }, (_, index) => folder(String(index), index ? String(index - 1) : null));
    expect(folderRows(chain).at(-1)?.depth).toBe(19_999);
    expect(subtreeIds(chain, '0')).toHaveLength(20_000);
    expect(moveTargets(chain, '10')).toHaveLength(10);
  });
});
