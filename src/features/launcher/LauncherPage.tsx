import { ArrowDown, ArrowUp, Ellipsis, Layers, Pencil, Play, Plus, Rocket, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { repos, type LauncherSet } from '@/data';
import { Button, Card, Dialog, EmptyState, IconButton, Menu, PageHeader, showToast } from '@/design';
import { getPlatform } from '@/platform';
import { iconOf } from './icons';
import { ItemDialog } from './ItemDialog';
import { describeResult, launchSet, openItem, type SetResult } from './launch';
import {
  defaultIcon,
  itemsOf,
  linkOf,
  moveItem,
  moveSet,
  removeItem,
  restoreItem,
  titleOf,
  useItems,
  useSets,
  type Item,
} from './model';
import { SetDialog } from './SetDialog';
import { Tile } from './Tile';
import { usePrograms } from './usePrograms';
import styles from './launcher.module.css';

const failed = () => showToast({ text: 'Не получилось сохранить. Попробуй ещё раз.', tone: 'danger' });

function actions(label: string, index: number, count: number, on: { edit: () => void; move: (to: number) => Promise<void>; remove: () => Promise<void> }) {
  return (
    <Menu
      label={`Действия: ${label}`}
      items={[
        { label: 'Изменить', icon: Pencil, onSelect: on.edit },
        { label: 'Поставить раньше', icon: ArrowUp, disabled: index === 0, onSelect: () => void on.move(index - 1).catch(failed) },
        { label: 'Поставить позже', icon: ArrowDown, disabled: index === count - 1, onSelect: () => void on.move(index + 1).catch(failed) },
        { label: 'Удалить', icon: Trash2, danger: true, onSelect: () => void on.remove().catch(failed) },
      ]}
      trigger={(props) => <IconButton icon={Ellipsis} label={`Действия: ${label}`} size="sm" {...props} />}
    />
  );
}

export default function LauncherPage() {
  const onDesktop = getPlatform().desktop !== null;
  const data = useItems();
  const sets = useSets();
  const { programs, reload } = usePrograms();
  const [editingItem, setEditingItem] = useState<Item | 'new' | null>(null);
  const [editingSet, setEditingSet] = useState<LauncherSet | 'new' | null>(null);
  const [byOne, setByOne] = useState<LauncherSet | null>(null);
  const [results, setResults] = useState<Record<string, SetResult | 'running'>>({});
  const items = data?.items ?? [];

  const noteFor = (item: Item): string | undefined => {
    if (item.kind === 'url') return linkOf(item) ? undefined : 'Исправь адрес';
    if (!onDesktop) return linkOf(item) ? undefined : 'Только на ПК';
    if (!programs) return undefined;
    if (programs.has(item.id)) return undefined;
    return item.kind === 'builtin' ? 'Не найдено' : 'Выбери программу';
  };

  const open = (item: Item) =>
    openItem(item, (failure) => {
      showToast({ text: `${titleOf(item, onDesktop)}: ${failure.message}`, tone: 'danger' });
      void reload();
      setEditingItem(item);
    });

  const remove = async (item: Item) => {
    await removeItem(item);
    showToast({
      text: `Ярлык «${titleOf(item, onDesktop)}» удалён`,
      action: { label: 'Вернуть', onSelect: () => void restoreItem(item.id).catch(failed) },
    });
  };

  const removeSet = async ({ id, title }: LauncherSet) => {
    await repos.launcherSets.softDelete(id);
    showToast({
      text: `Набор «${title}» удалён`,
      action: { label: 'Вернуть', onSelect: () => void repos.launcherSets.restore(id).catch(failed) },
    });
  };

  const run = async (set: LauncherSet) => {
    // Браузер и iPhone не дают открыть несколько приложений одним нажатием.
    if (!onDesktop) {
      setByOne(set);
      return;
    }
    setResults((current) => ({ ...current, [set.id]: 'running' }));
    const result = await launchSet(itemsOf(set, items));
    setResults((current) => ({ ...current, [set.id]: result }));
    if (result.failed.length > 0) void reload();
  };

  const tile = (item: Item) => (
    <Tile
      title={titleOf(item, onDesktop)}
      icon={item.icon}
      fallback={defaultIcon(item)}
      color={item.color}
      note={noteFor(item)}
      onOpen={() => open(item)}
    />
  );

  return (
    <>
      <PageHeader
        title="Запуск"
        text="Нужные приложения по одной кнопке."
        actions={
          <Button variant="primary" icon={Plus} disabled={!data} onClick={() => setEditingItem('new')}>
            Добавить ярлык
          </Button>
        }
      />
      <div className={styles.page}>
        <Card icon={Rocket} caption="Приложения">
          {data && items.length === 0 && (
            <EmptyState icon={Rocket} title="Ярлыков нет" text="Добавь сайт или программу, которые открываешь каждый день." />
          )}
          <ul className={styles.tiles}>
            {items.map((item, index) => (
              <li key={item.id}>
                {tile(item)}
                <div className={styles.more}>
                  {actions(titleOf(item, onDesktop), index, items.length, {
                    edit: () => setEditingItem(item),
                    move: (to) => moveItem(items, index, to),
                    remove: () => remove(item),
                  })}
                </div>
              </li>
            ))}
          </ul>
        </Card>
        <Card
          icon={Layers}
          caption="Наборы"
          action={
            sets &&
            sets.length > 0 && (
              <Button size="sm" icon={Plus} onClick={() => setEditingSet('new')}>
                Новый набор
              </Button>
            )
          }
        >
          {sets?.length === 0 && (
            <EmptyState
              icon={Layers}
              title="Наборов пока нет"
              text="Набор откроет сразу несколько приложений: например, всё для учёбы."
              action={
                <Button icon={Plus} onClick={() => setEditingSet('new')}>
                  Создать набор
                </Button>
              }
            />
          )}
          <ul className={styles.sets}>
            {sets?.map((set, index) => {
              const inside = itemsOf(set, items);
              const result = results[set.id];
              const Icon = iconOf(set.icon, 'layers');
              return (
                <li key={set.id} className={styles.set}>
                  <span className={styles.setIcon} style={set.color ? { color: `var(--swatch-${set.color})` } : undefined}>
                    <Icon size={20} strokeWidth={1.9} aria-hidden />
                  </span>
                  <div className={styles.setText}>
                    <h3>{set.title}</h3>
                    <p>{inside.map((item) => titleOf(item, onDesktop)).join(', ') || 'Все ярлыки набора удалены'}</p>
                  </div>
                  <Button
                    icon={Play}
                    aria-label={`Открыть набор «${set.title}»`}
                    disabled={inside.length === 0 || result === 'running'}
                    onClick={() => void run(set)}
                  >
                    Открыть
                  </Button>
                  {actions(set.title, index, sets.length, {
                    edit: () => setEditingSet(set),
                    move: (to) => moveSet(sets, index, to),
                    remove: () => removeSet(set),
                  })}
                  <div role="status" className={styles.result}>
                    {result === 'running' && <p>Открываю…</p>}
                    {result && result !== 'running' && (
                      <>
                        <p className={result.failed.length > 0 ? styles.error : undefined}>{describeResult(result)}</p>
                        {result.failed.map(({ title, message }, line) => (
                          <p key={line}>
                            {title}: {message}
                          </p>
                        ))}
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      </div>

      {editingItem && (
        <ItemDialog
          key={editingItem === 'new' ? 'new' : editingItem.id}
          item={editingItem === 'new' ? null : editingItem}
          removed={data?.removed ?? []}
          program={editingItem === 'new' ? undefined : programs?.get(editingItem.id)}
          onClose={() => setEditingItem(null)}
          onProgramsChanged={reload}
        />
      )}
      {editingSet && (
        <SetDialog set={editingSet === 'new' ? null : editingSet} items={items} onClose={() => setEditingSet(null)} />
      )}
      {byOne && (
        <Dialog open onClose={() => setByOne(null)} title={byOne.title}>
          <p className={styles.hint}>Здесь приложения открываются по одному. Всё сразу набор открывает на ПК.</p>
          <ul className={styles.tiles}>
            {itemsOf(byOne, items).map((item) => (
              <li key={item.id}>{tile(item)}</li>
            ))}
          </ul>
        </Dialog>
      )}
    </>
  );
}
