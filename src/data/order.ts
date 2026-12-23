/** Значение `order` для записи между соседями. Перенос меняет одну запись, а не весь список. */
export function orderBetween(before: number | undefined, after: number | undefined): number {
  if (before === undefined && after === undefined) return 0;
  if (before === undefined) return (after ?? 0) - 1024;
  if (after === undefined) return before + 1024;
  return (before + after) / 2;
}

export const byOrder = (a: { order: number; createdAt: number }, b: { order: number; createdAt: number }) =>
  a.order - b.order || a.createdAt - b.createdAt;
