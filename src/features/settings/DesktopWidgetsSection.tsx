import { Check, ChevronDown, Move, MoveHorizontal, Pencil, Plus, Scaling, Sun, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useLocation } from 'react-router';
import { widgets } from '@/app/registry';
import { sizeTitles } from '@/app/widgets/sizes';
import { Button, IconButton, Menu, SegmentedControl, showToast, Slider } from '@/design';
import { getPlatform, todayPage, widgetOpacity, type DesktopWidget, type DesktopWidgetsApi, type DesktopWidgetsState, type WidgetShift } from '@/platform';
import styles from './settings.module.css';

const step = 20;
const arrows: Partial<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-step, 0],
  ArrowRight: [step, 0],
  ArrowUp: [0, -step],
  ArrowDown: [0, step],
};

/** Виджеты на рабочем столе Windows. Всё, что можно мышью на рабочем столе, здесь доступно и с клавиатуры. */
export default function DesktopWidgetsSection() {
  const api = getPlatform().desktop?.widgets;
  const [state, setState] = useState<DesktopWidgetsState>();
  const section = useRef<HTMLDivElement>(null);
  const { hash } = useLocation();
  const ready = state !== undefined;

  useEffect(() => {
    if (!api) return;
    let fresh = false;
    const unsubscribe = api.onChange((next) => {
      fresh = true;
      setState(next);
    });
    api.get().then(
      (first) => {
        if (!fresh) setState(first);
      },
      () => showToast({ text: 'Не получилось прочитать виджеты рабочего стола.', tone: 'danger' }),
    );
    return unsubscribe;
  }, [api]);

  // Сюда приводит меню в трее.
  useEffect(() => {
    if (ready && hash === '#desktop-widgets') section.current?.scrollIntoView({ block: 'center' });
  }, [ready, hash]);

  if (!api || !state) return null;
  const { widgets: placed, screens, editing, blocked } = state;
  const today = placed.find(({ widget }) => widget === todayPage);
  const row = (item: DesktopWidget) => <PlacedWidget key={item.id} item={item} screens={screens} api={api} run={run} />;
  const run = (action: Promise<void>) =>
    void action.catch(() => showToast({ text: 'Не получилось изменить виджеты. Попробуй ещё раз.', tone: 'danger' }));

  return (
    <div ref={section} className={styles.desktop}>
      <p>Лежат под окнами, прямо на обоях. Работают, пока «Орбита» открыта или остаётся в трее.</p>
      {blocked && placed.length > 0 && (
        <p role="status">Виджеты пока не могут появиться: Windows не дала запустить помощника. «Орбита» попробует снова.</p>
      )}
      <div className={styles.actions}>
        {!today && (
          <Button icon={Sun} onClick={() => run(api.add(todayPage, 'XL'))}>
            Положить «Сегодня» на рабочий стол
          </Button>
        )}
        <Menu
          label="Добавить виджет"
          items={widgets.map(({ id, title, defaultSize }) => ({
            label: title,
            icon: Plus,
            onSelect: () => run(api.add(id, defaultSize.desktop)),
          }))}
          trigger={(props) => (
            <Button icon={Plus} {...props}>
              Добавить виджет
            </Button>
          )}
        />
        {placed.length > 0 && (
          <Button variant="ghost" icon={editing ? Check : Pencil} aria-pressed={editing} onClick={() => run(api.setEditing(!editing))}>
            {editing ? 'Готово' : 'Править на рабочем столе'}
          </Button>
        )}
      </div>
      <p>«Сегодня» ложится целиком, под виджеты. Значки под ней не нажимаются: чтобы достать до них, отодвинь её край.</p>
      {placed.length > 0 && (
        <ul className={styles.placed} aria-label="Виджеты на рабочем столе">
          {today && row(today)}
          {placed.filter((item) => item !== today).map(row)}
        </ul>
      )}
    </div>
  );
}

function PlacedWidget({
  item,
  screens,
  api,
  run,
}: {
  item: DesktopWidget;
  screens: DesktopWidgetsState['screens'];
  api: DesktopWidgetsApi;
  run: (action: Promise<void>) => void;
}) {
  const definition = widgets.find(({ id }) => id === item.widget);
  const isPage = item.widget === todayPage;
  const title = isPage ? 'Сегодня' : (definition?.title ?? 'Незнакомый виджет');
  // Ползунок отвечает сразу, а сохраняется, когда остановился: иначе запоздалые ответы дёргали бы его назад.
  const [opacity, setOpacity] = useState({ from: item.opacity, value: item.opacity });
  if (opacity.from !== item.opacity) setOpacity({ from: item.opacity, value: item.opacity });

  const saving = useRef<ReturnType<typeof setTimeout>>(undefined);

  const onArrows = (mode: WidgetShift['mode']) => (event: KeyboardEvent) => {
    const by = arrows[event.key];
    if (!by) return;
    event.preventDefault();
    run(api.shift(item.id, { mode, dx: by[0], dy: by[1] }));
  };

  return (
    <li aria-label={title}>
      <div className={styles.actions}>
        {isPage ? (
          <strong>Вся страница «Сегодня»</strong>
        ) : (
          <Menu
            label={`Что показывать вместо «${title}»`}
            items={widgets.map((option) => ({
              label: option.title,
              checked: option.id === item.widget,
              onSelect: () =>
                run(api.update(item.id, { widget: option.id, size: option.sizes.includes(item.size) ? item.size : option.defaultSize.desktop })),
            }))}
            trigger={(props) => (
              <Button size="sm" icon={ChevronDown} {...props} aria-label={`Содержимое: ${title}. Сменить`}>
                {title}
              </Button>
            )}
          />
        )}
        <span className={styles.spacer} />
        <IconButton size="sm" icon={Move} label={`Переместить «${title}». Нажимай стрелки`} onKeyDown={onArrows('move')} onClick={() => run(api.setEditing(true))} />
        {isPage && (
          <IconButton size="sm" icon={MoveHorizontal} label="Отодвинуть левый край «Сегодня». Нажимай стрелки" onKeyDown={onArrows('left')} onClick={() => run(api.setEditing(true))} />
        )}
        <IconButton size="sm" icon={Scaling} label={`Растянуть «${title}». Нажимай стрелки`} onKeyDown={onArrows('resize')} onClick={() => run(api.setEditing(true))} />
        <IconButton size="sm" icon={Trash2} label={`Убрать «${title}»`} onClick={() => run(api.remove(item.id))} />
      </div>
      {definition && definition.sizes.length > 1 && (
        <SegmentedControl
          label={`Размер: ${title}`}
          value={item.size}
          onChange={(size) => run(api.update(item.id, { size }))}
          options={definition.sizes.map((size) => ({ value: size, label: sizeTitles[size] }))}
        />
      )}
      <Slider
        label="Плотность подложки"
        value={opacity.value}
        min={widgetOpacity.min}
        max={widgetOpacity.max}
        format={(value) => `${value}%`}
        onChange={(value) => {
          setOpacity((current) => ({ ...current, value }));
          clearTimeout(saving.current);
          saving.current = setTimeout(() => run(api.update(item.id, { opacity: value })), 150);
        }}
      />
      {screens.length > 1 && (
        <SegmentedControl
          label={`Монитор: ${title}`}
          value={item.screen}
          onChange={(screen) => run(api.update(item.id, { screen }))}
          options={screens.map(({ id, title: name }) => ({ value: id, label: name }))}
        />
      )}
      {item.away && <p>Свой монитор отключён. {isPage ? 'Страница' : 'Виджет'} вернётся на него {isPage ? 'сама' : 'сам'}.</p>}
    </li>
  );
}
