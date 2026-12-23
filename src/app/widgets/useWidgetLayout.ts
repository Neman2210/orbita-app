import { useMemo } from 'react';
import { defineSetting, setSetting, updateSetting, useSetting, z } from '@/data';
import type { LayoutDevice } from '../feature';
import { widgets } from '../registry';
import { moveBy, reconcile, visibleWidgets, type LayoutItem } from './layout';

const schema = z.array(z.object({ id: z.string(), size: z.string(), hidden: z.boolean() })).nullable();

const layoutSetting = (device: LayoutDevice) =>
  defineSetting<LayoutItem[] | null>({ key: `today.layout.${device}`, schema, fallback: null, scope: 'synced' });

/** `null` в настройке: владелец ничего не менял или вернул как было. */
const settings = { desktop: layoutSetting('desktop'), phone: layoutSetting('phone') };

export function useWidgetLayout(device: LayoutDevice) {
  const setting = settings[device];
  const [saved] = useSetting(setting);

  /** `undefined`, пока раскладка читается. */
  const layout = useMemo(() => {
    if (saved === undefined) return undefined;
    const items = reconcile(saved, widgets, device);
    const known = new Set(widgets.map((widget) => widget.id));
    return {
      saved,
      visible: visibleWidgets(items, widgets),
      hidden: items.filter((item) => item.hidden && known.has(item.id)).map((item) => item.id),
    };
  }, [saved, device]);

  const change = (edit: (items: LayoutItem[]) => LayoutItem[]) =>
    updateSetting(setting, (current) => edit(reconcile(current, widgets, device)));

  return {
    layout,
    /** Правка считается от сохранённой раскладки, а не от той, что на экране: быстрые правки складываются. */
    change,
    /** Возвращает новое место среди видимых, начиная с единицы. */
    step: async (id: string, delta: number): Promise<number> => {
      let place = 0;
      await change((items) => {
        const next = moveBy(items, widgets, id, delta);
        place = visibleWidgets(next, widgets).findIndex(({ widget }) => widget.id === id) + 1;
        return next;
      });
      return place;
    },
    replace: (next: LayoutItem[] | null) => setSetting(setting, next),
  };
}
