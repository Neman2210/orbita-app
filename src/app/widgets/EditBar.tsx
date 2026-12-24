import { Plus } from 'lucide-react';
import type { LayoutDevice } from '@/app/feature';
import { gridWidgets } from '@/app/registry';
import { Button, Menu } from '@/design';
import styles from './WidgetGrid.module.css';

/** Панель режима правки. Прилипает к верху, чтобы «Готово» было под рукой на длинном экране. */
export function EditBar({
  device,
  hidden,
  canReset,
  onShow,
  onReset,
  onDone,
}: {
  device: LayoutDevice;
  hidden: readonly string[];
  canReset: boolean;
  onShow: (id: string) => void;
  onReset: () => void;
  onDone: () => void;
}) {
  return (
    <section aria-label="Правка экрана" className={styles.editBar}>
      <p>
        <strong>Правка экрана</strong>
        <span>{device === 'phone' ? 'Только для телефона' : 'Только для ПК, на телефоне своя раскладка'}</span>
      </p>
      <Menu
        label="Скрытые виджеты"
        items={gridWidgets
          .filter((widget) => hidden.includes(widget.id))
          .map(({ id, title }) => ({ label: title, icon: Plus, onSelect: () => onShow(id) }))}
        trigger={(props) => (
          <Button size="sm" icon={Plus} disabled={hidden.length === 0} {...props}>
            Добавить
          </Button>
        )}
      />
      <Button size="sm" variant="ghost" disabled={!canReset} onClick={onReset}>
        Сбросить
      </Button>
      <Button size="sm" variant="primary" onClick={onDone}>
        Готово
      </Button>
    </section>
  );
}
