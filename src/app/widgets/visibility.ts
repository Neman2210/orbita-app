import { defineSetting, useSetting, z } from '@/data';
import { widgets } from '@/app/registry';

const hiddenWidgetsSetting = defineSetting<string[]>({
  key: 'today.hiddenWidgets',
  schema: z.array(z.string()),
  fallback: [],
  scope: 'synced',
});

/** Видимость виджетов. `visible` равно `undefined`, пока настройка читается. */
export function useWidgetVisibility() {
  const [hidden, save] = useSetting(hiddenWidgetsSetting);
  return {
    visible: hidden && widgets.filter((widget) => widget.required || !hidden.includes(widget.id)),
    setVisible: (id: string, isVisible: boolean) => {
      const others = (hidden ?? []).filter((item) => item !== id);
      return save(isVisible ? others : [...others, id]);
    },
  };
}
