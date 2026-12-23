import { expect, it } from 'vitest';
import { placeImage } from './placeImage';

const area = { width: 1600, height: 900 };

it('заполняет, вписывает и растягивает, как Windows', () => {
  const square = { width: 400, height: 400 };
  expect(placeImage('fill', square, area)).toEqual([{ x: 0, y: -350, width: 1600, height: 1600 }]);
  expect(placeImage('span', square, area)).toEqual(placeImage('fill', square, area));
  expect(placeImage('fit', square, area)).toEqual([{ x: 350, y: 0, width: 900, height: 900 }]);
  expect(placeImage('stretch', square, area)).toEqual([{ x: 0, y: 0, width: 1600, height: 900 }]);
});

it('по центру и замостить учитывают масштаб Windows', () => {
  expect(placeImage('center', { width: 500, height: 250 }, area, 1.25)).toEqual([
    { x: 600, y: 350, width: 400, height: 200 },
  ]);
  expect(placeImage('tile', { width: 1000, height: 1000 }, area, 1.25)).toHaveLength(4);
});
