import { expect, it } from 'vitest';
import { leastSize } from '../../../electron/widgets/places.ts';
import { widgets } from '../registry';

it('наименьший размер на рабочем столе совпадает с разрешёнными у виджета', () => {
  expect(widgets.map(({ id }) => [id, leastSize(id)])).toEqual(widgets.map(({ id, sizes }) => [id, sizes[0]]));
});
