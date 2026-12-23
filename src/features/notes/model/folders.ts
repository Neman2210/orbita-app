import type { Folder } from '@/data';

export interface FolderRow {
  folder: Folder;
  depth: number;
}

/** Один на всех: `localeCompare` с настройками собирал бы его заново на каждое сравнение. */
const collator = new Intl.Collator('ru', { numeric: true });
const byName = (a: Folder, b: Folder) =>
  a.order - b.order || collator.compare(a.name, b.name) || a.createdAt - b.createdAt;

function childrenOf(folders: readonly Folder[]): Map<string, Folder[]> {
  const children = new Map<string, Folder[]>();
  for (const folder of [...folders].sort(byName)) {
    if (!folder.parentId) continue;
    const siblings = children.get(folder.parentId);
    if (siblings) siblings.push(folder);
    else children.set(folder.parentId, [folder]);
  }
  return children;
}

/**
 * Дерево строками сверху вниз. Из него не выпадает ни одна папка: родителя могли удалить на другом устройстве,
 * а два переноса без сети могли замкнуть круг, такие папки показываются на верхнем уровне.
 * Без рекурсии: глубина вложенности ничем не ограничена.
 */
export function folderRows(folders: readonly Folder[]): FolderRow[] {
  const known = new Set(folders.map((folder) => folder.id));
  const children = childrenOf(folders);
  const seen = new Set<string>();
  const rows: FolderRow[] = [];

  const grow = (root: Folder) => {
    const waiting: FolderRow[] = [{ folder: root, depth: 0 }];
    for (let row = waiting.pop(); row; row = waiting.pop()) {
      if (seen.has(row.folder.id)) continue;
      seen.add(row.folder.id);
      rows.push(row);
      for (const folder of (children.get(row.folder.id) ?? []).toReversed()) waiting.push({ folder, depth: row.depth + 1 });
    }
  };

  const sorted = [...folders].sort(byName);
  for (const folder of sorted) if (!folder.parentId || !known.has(folder.parentId)) grow(folder);
  for (const folder of sorted) if (!seen.has(folder.id)) grow(folder);
  return rows;
}

/** Папка и всё, что в неё вложено. Родители раньше детей. */
export function subtreeIds(folders: readonly Folder[], id: string): string[] {
  const children = childrenOf(folders);
  const ids = new Set([id]);
  // Set обходит и то, что добавлено по дороге, а повторы не принимает: круг не зациклит.
  for (const current of ids) for (const child of children.get(current) ?? []) ids.add(child.id);
  return [...ids];
}

/** Куда можно положить папку: не в саму себя и не в своё содержимое. */
export function moveTargets(folders: readonly Folder[], id: string): Folder[] {
  const own = new Set(subtreeIds(folders, id));
  return folders.filter((folder) => !own.has(folder.id));
}
