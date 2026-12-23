import { expect, it } from 'vitest';
import { widgetSizes, type WidgetDefinition } from '../feature';
import { widgets as registered } from '../registry';
import { moveTo, reconcile, visibleWidgets, type LayoutItem } from './layout';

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
  expect(visibleWidgets(items, widgets).map(({ widget: { id } }) => id)).toEqual(['b', 'c', 'a']);
});

it('чинит дубли, неразрешённый размер и скрытый обязательный виджет', () => {
  const items = reconcile([item('a', 'M', true), item('b', 'XL'), item('b', 'S')], widgets, 'phone');
  expect(items).toEqual([item('a'), item('b', 'S'), item('c', 'S')]);
});

it('moveTo сдвигает соседей в обе стороны и не теряет элементы', () => {
  const items = [...'abcd'].map((id) => ({ id }));
  expect(ids(moveTo(items, 'a', 'c'))).toBe('bcad');
  expect(ids(moveTo(items, 'd', 'b'))).toBe('adbc');
  expect(ids(moveTo(items, 'b', 'b'))).toBe('abcd');
  expect(ids(moveTo(items, 'x', 'b'))).toBe('abcd');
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
