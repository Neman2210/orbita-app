import type { Folder } from '@/data';

export interface FolderNode {
  folder: Folder;
  depth: number;
  children: FolderNode[];
}

const byName = (a: Folder, b: Folder) =>
  a.order - b.order || a.name.localeCompare(b.name, 'ru', { numeric: true }) || a.createdAt - b.createdAt;

function childrenOf(folders: readonly Folder[]): Map<string, Folder[]> {
  const children = new Map<string, Folder[]>();
  for (const folder of [...folders].sort(byName)) {
    if (!folder.parentId) continue;
    children.set(folder.parentId, [...(children.get(folder.parentId) ?? []), folder]);
  }
  return children;
}

/**
 * Дерево, из которого не выпадает ни одна папка. Родителя могли удалить на другом устройстве, а два
 * переноса без сети могли замкнуть круг: такие папки показываются на верхнем уровне.
 */
export function buildTree(folders: readonly Folder[]): FolderNode[] {
  const known = new Set(folders.map((folder) => folder.id));
  const children = childrenOf(folders);
  const seen = new Set<string>();

  const grow = (folder: Folder, depth: number): FolderNode => {
    seen.add(folder.id);
    const nested: FolderNode[] = [];
    for (const child of children.get(folder.id) ?? []) if (!seen.has(child.id)) nested.push(grow(child, depth + 1));
    return { folder, depth, children: nested };
  };

  const sorted = [...folders].sort(byName);
  const roots = sorted
    .filter((folder) => !folder.parentId || !known.has(folder.parentId))
    .map((folder) => grow(folder, 0));
  for (const folder of sorted) if (!seen.has(folder.id)) roots.push(grow(folder, 0));
  return roots;
}

export const flattenTree = (nodes: readonly FolderNode[]): FolderNode[] =>
  nodes.flatMap((node) => [node, ...flattenTree(node.children)]);

/** Папка и всё, что в неё вложено. Родители раньше детей. */
export function subtreeIds(folders: readonly Folder[], id: string): string[] {
  const children = childrenOf(folders);
  const ids = new Set([id]);
  // Set обходит и то, что добавлено по дороге, а повторы не принимает: круг не зациклит.
  for (const current of ids) for (const child of children.get(current) ?? []) ids.add(child.id);
  return [...ids];
}

/** Можно ли положить папку внутрь `parentId`: не в саму себя и не в своё содержимое. */
export const canMoveInto = (folders: readonly Folder[], id: string, parentId: string | null): boolean =>
  parentId === null || (folders.some((folder) => folder.id === parentId) && !subtreeIds(folders, id).includes(parentId));
