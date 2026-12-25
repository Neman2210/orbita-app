// @vitest-environment node
import { expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { isPackaged: true }, ipcMain: {} }));
const { buttonBounds } = await import('./hideButton.ts');
const { boundsOf, gridOf } = await import('./grid.ts');

const screen = (id: string, x: number, width = 1920, height = 1032) => ({ id, workArea: { x, y: 0, width, height } });

it('кнопка не задевает ни одну клетку сетки на любом мониторе', () => {
  for (const [width, height] of [[1920, 1032], [1536, 816], [1366, 720], [1097, 569], [780, 391], [3840, 2112]] as const) {
    for (const [one, all] of [
      [screen('1', 0, width, height), [screen('1', 0, width, height)]],
      [screen('1', 0, width, height), [screen('1', 0, width, height), screen('2', width)]],
    ] as const) {
      const button = buttonBounds(one, all);
      const grid = gridOf(one.workArea);
      const cells = boundsOf(grid, { col: 0, row: 0, cols: grid.cols, rows: grid.rows });
      expect(button.x >= cells.x + cells.width || button.x + button.width <= cells.x, `${width}×${height}`).toBe(true);
    }
  }
});

it('стоит у наружного края: у левого монитора слева, у правого справа', () => {
  const pair = [screen('1', 0), screen('2', 1920, 1600)];
  expect(buttonBounds(screen('1', 0), pair).x).toBe(0);
  expect(buttonBounds(screen('2', 1920, 1600), pair).x).toBe(1920 + 1600 - 12);
  expect(buttonBounds(screen('1', 0), [screen('1', 0)]).x).toBe(1908);
  // Монитор выше, а не сбоку, стороне не мешает.
  expect(buttonBounds(screen('1', 0), [screen('1', 0), { id: '2', workArea: { x: 1920, y: -1080, width: 1920, height: 1080 } }]).x).toBe(1908);
});
