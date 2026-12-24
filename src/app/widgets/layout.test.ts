import { expect, it } from 'vitest';
import { widgetSizes, type WidgetDefinition } from '../feature';
import { gridWidgets, widgets as registered } from '../registry';
import { moveBy, moveTo, patchItem, reconcile, visibleWidgets, type LayoutItem } from './layout';

const widget = (id: string, extra: Partial<WidgetDefinition> = {}): WidgetDefinition => ({
  id,
  title: id,
  description: '',
  sizes: ['S', 'M'],
  defaultSize: { desktop: 'M', phone: 'S' },
  order: 0,
  load: () => Promise.reject(new Error('не нужен')),
  ...extra,
});
const widgets = [widget('a', { required: true }), widget('b'), widget('c')];
const item = (id: string, size = 'M', hidden = false): LayoutItem => ({ id, size, hidden });
const ids = (items: { id: string }[]) => items.map(({ id }) => id).join('');

it('без сохранённой раскладки берёт порядок и размер устройства', () => {
  expect(reconcile(null, widgets, 'desktop')).toEqual([item('a'), item('b'), item('c')]);
  expect(reconcile(null, widgets, 'phone')[0]).toEqual(item('a', 'S'));
});

it('новый виджет встаёт после соседа по умолчанию, а не в конец', () => {
  expect(ids(reconcile([item('c'), item('a')], widgets, 'desktop'))).toBe('cab');
  expect(ids(reconcile([item('c'), item('b')], widgets, 'desktop'))).toBe('acb');
  expect(ids(reconcile([], widgets, 'desktop'))).toBe('abc');
});

it('незнакомый id хранится, но не показывается', () => {
  const items = reconcile([item('b'), item('future', 'XXL'), item('a')], widgets, 'desktop');
  expect(items).toContainEqual(item('future', 'XXL'));
  expect(visibleWidgets(items, widgets, 'desktop').map(({ widget: { id } }) => id)).toEqual(['b', 'c', 'a']);
});

it('данные версии новее остаются нетронутыми, а на экране стоит разрешённый размер', () => {
  const saved = [{ ...item('b', 'XXL'), pinned: true, options: { days: 3 } }, item('a', 'M', true), item('b', 'S')];
  const items = reconcile(saved, widgets, 'phone');
  // Дубль убран, обязательный виджет виден, но в данных всё как пришло.
  expect(items).toEqual([saved[0], item('c', 'S'), item('a', 'M', true)]);
  expect(visibleWidgets(items, widgets, 'phone').map(({ widget: { id }, size }) => `${id}${size}`)).toEqual(['bS', 'cS', 'aM']);
  const moved = moveBy(items, widgets, 'b', 1);
  expect(moved[1]).toEqual(saved[0]);
  expect(patchItem(moved, 'b', { size: 'M' })[1]).toEqual({ ...saved[0], size: 'M' });
});

it('moveBy шагает только по видимым и не выходит за края', () => {
  const items = [item('a'), item('future'), item('b', 'M', true), item('c')];
  expect(ids(moveBy(items, widgets, 'c', -1))).toBe('cafutureb');
  expect(ids(moveBy(items, widgets, 'a', -1))).toBe('afuturebc');
  expect(ids(moveBy(items, widgets, 'b', 1))).toBe('afuturebc');
});

it('moveTo сдвигает соседей в обе стороны и не теряет элементы', () => {
  const items = [...'abcd'].map((id) => ({ id }));
  expect(ids(moveTo(items, 'a', 'c'))).toBe('bcad');
  expect(ids(moveTo(items, 'd', 'b'))).toBe('adbc');
  expect(ids(moveTo(items, 'b', 'b'))).toBe('abcd');
  expect(ids(moveTo(items, 'x', 'b'))).toBe('abcd');
});

it('виджеты только для рабочего стола на «Сегодня» не попадают', () => {
  const windowOnly = registered.filter((widget) => !gridWidgets.includes(widget)).map(({ id }) => id);
  expect(windowOnly).toEqual(['campus-lesson', 'campus-schedule']);
});

it('виджеты в реестре описаны верно', () => {
  expect(new Set(registered.map(({ id }) => id)).size).toBe(registered.length);
  for (const { id, sizes, defaultSize } of registered) {
    expect(id).toMatch(/^[a-z][a-z0-9]*(-[a-z0-9]+)+$/);
    expect(sizes).toContain(defaultSize.desktop);
    expect(sizes).toContain(defaultSize.phone);
    expect([...sizes]).toEqual(widgetSizes.filter((size) => sizes.includes(size)));
  }
});
