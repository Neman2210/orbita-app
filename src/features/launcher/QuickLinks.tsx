import { useNavigate } from 'react-router';
import type { WidgetSize } from '@/app/feature';
import { showToast } from '@/design';
import { cx } from '@/lib/cx';
import { getPlatform } from '@/platform';
import { describeResult, launchSet, openItem } from './launch';
import { defaultIcon, itemsOf, titleOf, useItems, useSets, type Item } from './model';
import { Tile } from './Tile';
import styles from './launcher.module.css';

/** Содержимое виджета. Лишнее не прячется, а прокручивается внутри карточки. */
export function QuickLinks({ size }: { size: WidgetSize }) {
  const navigate = useNavigate();
  const items = useItems()?.items;
  const sets = useSets();
  const onDesktop = getPlatform().desktop !== null;
  if (!items || !sets) return null;

  const setup = { label: 'Открыть «Запуск»', onSelect: () => void navigate('/launcher') };

  const open = (item: Item) =>
    openItem(item, (failure) =>
      showToast({ text: `${titleOf(item, onDesktop)}: ${failure.message}`, tone: 'danger', action: setup }),
    );

  return (
    <ul className={cx(styles.links, size !== 'S' && styles.wide)}>
      {items.map((item) => (
        <li key={item.id}>
          <Tile
            title={titleOf(item, onDesktop)}
            icon={item.icon}
            fallback={defaultIcon(item)}
            color={item.color}
            onOpen={() => open(item)}
          />
        </li>
      ))}
      {size !== 'S' &&
        sets.map((set) => (
          <li key={set.id}>
            <Tile
              title={set.title}
              icon={set.icon}
              fallback="layers"
              color={set.color}
              onOpen={async () => {
                if (!onDesktop) {
                  await navigate('/launcher');
                  return;
                }
                const result = await launchSet(itemsOf(set, items));
                const text = `${set.title}. ${describeResult(result)}`;
                showToast(result.failed.length > 0 ? { text, tone: 'danger', action: setup } : { text });
              }}
            />
          </li>
        ))}
    </ul>
  );
}
