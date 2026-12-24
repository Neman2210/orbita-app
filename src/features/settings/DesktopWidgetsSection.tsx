import { Check, ChevronDown, LayoutDashboard, Move, MoveHorizontal, Pencil, Plus, Scaling, Sun, Trash2, Undo2 } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useLocation } from 'react-router';
import { modeTitles, useBackground } from '@/app/background/background';
import { widgets } from '@/app/registry';
import { sizeTitles } from '@/app/widgets/sizes';
import { Button, IconButton, Menu, SegmentedControl, showToast, Slider } from '@/design';
import {
  getPlatform,
  todayPage,
  widgetBackgrounds,
  widgetOpacity,
  type ActionResult,
  type DesktopWidget,
  type DesktopWidgetsApi,
  type DesktopWidgetsState,
  type DesktopWidgetSize,
  type WidgetBackground,
  type WidgetShift,
} from '@/platform';
import styles from './settings.module.css';

/** Страница «Сегодня» двигается по пикселям, виджет по клеткам. */
const pageStep = 20;
const arrows: Partial<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

const backgroundTitles: Record<WidgetBackground, string> = { app: 'Как в приложении', ...modeTitles };
const refuse = (text = 'Не получилось изменить виджеты. Попробуй ещё раз.') => showToast({ text, tone: 'danger' });
/** Отказ с объяснением показываем как есть. */
type Run = (action: Promise<void | ActionResult>) => void;
const run: Run = (action) => void action.then((result) => (result && !result.ok ? refuse(result.message) : undefined), () => refuse());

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
  const { widgets: placed, screens, editing, blocked, look, canRestore } = state;
  const today = placed.find(({ widget }) => widget === todayPage);
  const row = (item: DesktopWidget) => <PlacedWidget key={item.id} item={item} look={look} screens={screens} api={api} />;
  const add = (id: string, size: DesktopWidgetSize) =>
    void api.add(id, size, false).then(
      (result) => {
        if (result.ok) return;
        if (result.reason !== 'no-room') return refuse(result.message);
        showToast({
          text: result.message,
          tone: 'danger',
          action: { label: 'Разложить ровно', onSelect: () => run(api.add(id, size, true)) },
        });
      },
      () => refuse(),
    );

  return (
    <div ref={section} className={styles.desktop}>
      <p>Лежат под окнами, прямо на обоях. Работают, пока «Орбита» открыта или остаётся в трее.</p>
      {blocked && placed.length > 0 && (
        <p role="status">Виджеты пока не могут появиться: Windows не дала запустить помощника. «Орбита» попробует снова.</p>
      )}
      <div className={styles.actions}>
        {!today && (
          <Button icon={Sun} onClick={() => add(todayPage, 'XL')}>
            Положить «Сегодня» на рабочий стол
          </Button>
        )}
        <Menu
          label="Добавить виджет"
          items={widgets.map(({ id, title, defaultSize }) => ({
            label: title,
            icon: Plus,
            onSelect: () => add(id, defaultSize.desktop),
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
        {placed.some((item) => item !== today) && (
          <Button variant="ghost" icon={LayoutDashboard} onClick={() => run(api.arrange())}>
            Разложить ровно
          </Button>
        )}
        {canRestore && (
          <Button variant="ghost" icon={Undo2} onClick={() => run(api.restore())}>
            Вернуть как было
          </Button>
        )}
      </div>
      <p>Значки под страницей «Сегодня» не нажимаются: отодвинь её край.</p>
      {placed.length > 0 && (
        <>
          <p>Фон всех виджетов</p>
          <SegmentedControl
            label="Фон всех виджетов"
            value={look.background}
            onChange={(background) => run(api.setLook({ background }))}
            options={widgetBackgrounds.map((value) => ({ value, label: backgroundTitles[value] }))}
          />
          <Density background={look.background} value={look.opacity} onChange={(opacity) => run(api.setLook({ opacity }))} />
        </>
      )}
      {placed.length > 0 && (
        <ul className={styles.placed} aria-label="Виджеты на рабочем столе">
          {today && row(today)}
          {placed.filter((item) => item !== today).map(row)}
        </ul>
      )}
    </div>
  );
}

/** Плотность есть только у «Стекла». Ползунок отвечает сразу, а сохраняется, когда остановился: иначе запоздалые ответы дёргали бы его. */
function Density({ background, value, onChange }: { background: WidgetBackground; value: number; onChange: (value: number) => void }) {
  const { choice } = useBackground();
  const [shown, setShown] = useState({ from: value, value });
  if (shown.from !== value) setShown({ from: value, value });
  const saving = useRef<ReturnType<typeof setTimeout>>(undefined);
  const mode = background === 'app' ? choice.mode : background;
  if (mode === 'solid') return null;
  if (mode === 'clear') return <p>Карточки прозрачнее на тёмных обоях и плотнее на светлых, чтобы текст читался.</p>;
  return (
    <Slider
      label="Плотность подложки"
      value={shown.value}
      min={widgetOpacity.min}
      max={widgetOpacity.max}
      format={(percent) => `${percent}%`}
      onChange={(next) => {
        setShown((current) => ({ ...current, value: next }));
        clearTimeout(saving.current);
        saving.current = setTimeout(() => onChange(next), 150);
      }}
    />
  );
}

function PlacedWidget({
  item,
  look,
  screens,
  api,
}: {
  item: DesktopWidget;
  look: DesktopWidgetsState['look'];
  screens: DesktopWidgetsState['screens'];
  api: DesktopWidgetsApi;
}) {
  const definition = widgets.find(({ id }) => id === item.widget);
  const isPage = item.widget === todayPage;
  const title = isPage ? 'Сегодня' : (definition?.title ?? 'Незнакомый виджет');
  const isOwn = item.background !== null || item.opacity !== null;
  const background = item.background ?? look.background;

  const onArrows = (mode: WidgetShift['mode']) => (event: KeyboardEvent) => {
    const by = arrows[event.key];
    if (!by) return;
    event.preventDefault();
    const step = isPage ? pageStep : 1;
    run(api.shift(item.id, { mode, dx: by[0] * step, dy: by[1] * step, cells: !isPage }));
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
      <div className={styles.actions}>
        <Menu
          label={`Фон: ${title}`}
          items={[
            { label: 'Как у всех', checked: !isOwn, onSelect: () => run(api.update(item.id, { background: null, opacity: null })) },
            ...widgetBackgrounds.map((value) => ({
              label: backgroundTitles[value],
              checked: isOwn && value === background,
              onSelect: () => run(api.update(item.id, { background: value })),
            })),
          ]}
          trigger={(props) => (
            <Button size="sm" variant="ghost" icon={ChevronDown} {...props} aria-label={`Фон «${title}». Сменить`}>
              Фон: {isOwn ? backgroundTitles[background].toLowerCase() : 'как у всех'}
            </Button>
          )}
        />
      </div>
      {isOwn && (
        <Density background={background} value={item.opacity ?? look.opacity} onChange={(opacity) => run(api.update(item.id, { opacity }))} />
      )}
      {screens.length > 1 && (
        <SegmentedControl
          label={`Монитор: ${title}`}
          value={item.screen}
          onChange={(screen) => run(api.update(item.id, { screen }))}
          options={screens.map(({ id, title: name }) => ({ value: id, label: name }))}
        />
      )}
      {item.noRoom && <p role="status">Не помещается на этом мониторе, поэтому не показан. Убери лишний виджет или выбери размер меньше.</p>}
      {item.away && <p>Свой монитор отключён. {isPage ? 'Страница' : 'Виджет'} вернётся на него {isPage ? 'сама' : 'сам'}.</p>}
    </li>
  );
}
