import type { WidgetSize } from '../feature';

export interface Grid {
  columns: number;
  cells: Record<WidgetSize, { cols: number; rows: number }>;
}

/** Место каждого размера на сетке. Сетка может растянуть виджет, чтобы закрыть пустое место рядом. */
export const grids = {
  /** ПК: 12 колонок, строка около 100px. */
  wide: {
    columns: 12,
    cells: { S: { cols: 3, rows: 2 }, M: { cols: 4, rows: 3 }, L: { cols: 5, rows: 4 }, XL: { cols: 8, rows: 4 } },
  },
  /** Страница на весь большой монитор, шире 2200px. В самом приложении столько места не бывает. */
  huge: {
    columns: 18,
    cells: { S: { cols: 3, rows: 2 }, M: { cols: 4, rows: 3 }, L: { cols: 5, rows: 4 }, XL: { cols: 8, rows: 4 } },
  },
  /** Узкое окно ПК и планшет. */
  narrow: {
    columns: 6,
    cells: { S: { cols: 2, rows: 2 }, M: { cols: 3, rows: 3 }, L: { cols: 4, rows: 4 }, XL: { cols: 6, rows: 4 } },
  },
  /** Телефон: два маленьких в ряд, остальные во всю ширину. Строка 82px. */
  phone: {
    columns: 2,
    cells: { S: { cols: 1, rows: 2 }, M: { cols: 2, rows: 3 }, L: { cols: 2, rows: 4 }, XL: { cols: 2, rows: 6 } },
  },
} as const satisfies Record<string, Grid>;

export const sizeTitles: Record<WidgetSize, string> = {
  S: 'Маленький',
  M: 'Средний',
  L: 'Большой',
  XL: 'Огромный',
};
