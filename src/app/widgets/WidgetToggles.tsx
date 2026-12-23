import { widgets } from '@/app/registry';
import { Toggle } from '@/design';
import { useWidgetVisibility } from './visibility';

/** Список переключателей: в окне «Виджеты» и в настройках. */
export default function WidgetToggles() {
  const { visible, setVisible } = useWidgetVisibility();
  if (!visible) return null;
  return (
    <div>
      {widgets
        .filter((widget) => !widget.required)
        .map((widget) => (
          <Toggle
            key={widget.id}
            label={widget.title}
            hint={widget.description}
            checked={visible.includes(widget)}
            onChange={(checked) => void setVisible(widget.id, checked)}
          />
        ))}
    </div>
  );
}
