import { useMemo } from 'react';
import { defineSetting, setSetting, updateSetting, useSetting, z } from '@/data';
import type { LayoutDevice } from '../feature';
import { widgets } from '../registry';
import { reconcile, visibleWidgets, type LayoutItem } from './layout';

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

  return {
    layout,
    change: (edit: (items: LayoutItem[]) => LayoutItem[]) =>
      updateSetting(setting, (current) => edit(reconcile(current, widgets, device))),
    replace: (next: LayoutItem[] | null) => setSetting(setting, next),
  };
}
