import { ArrowDown, ArrowUp, ChevronDown, EyeOff, GripVertical } from 'lucide-react';
import type { KeyboardEvent, PointerEvent } from 'react';
import type { WidgetDefinition, WidgetSize } from '@/app/feature';
import { IconButton, Menu } from '@/design';
import { sizeTitles } from './sizes';
import styles from './WidgetGrid.module.css';

/** Управление карточкой в режиме правки. За карточку можно тащить мышью, на телефоне только за ручку. */
export function TileControls({
  widget: { title, sizes, required },
  size,
  isFirst,
  isLast,
  onDragStart,
  onGripKey,
  onStep,
  onResize,
  onHide,
}: {
  widget: WidgetDefinition;
  size: WidgetSize;
  isFirst: boolean;
  isLast: boolean;
  onDragStart: (event: PointerEvent<HTMLElement>) => void;
  onGripKey: (event: KeyboardEvent) => void;
  onStep: (delta: number) => void;
  onResize: (size: WidgetSize) => void;
  onHide: () => void;
}) {
  return (
    <div
      className={styles.controls}
      onPointerDown={(event) => {
        if (event.button !== 0 || !(event.target instanceof Element)) return;
        const onGrip = event.target.closest('[data-grip]');
        const onOther = !onGrip && event.target.closest('button, [popover]');
        if (onOther || (event.pointerType !== 'mouse' && !onGrip)) return;
        onDragStart(event);
      }}
    >
      <div className={styles.bar}>
        <button
          type="button"
          data-grip
          className={styles.grip}
          aria-label={`Переместить «${title}». Стрелки меняют место`}
          title="Перетащи или нажимай стрелки"
          onKeyDown={onGripKey}
        >
          <GripVertical size={18} aria-hidden />
        </button>
        <Menu
          label={`Размер и место: ${title}`}
          items={[
            ...sizes.map((option) => ({
              label: sizeTitles[option],
              checked: option === size,
              onSelect: () => onResize(option),
            })),
            { label: 'Переместить раньше', icon: ArrowUp, disabled: isFirst, onSelect: () => onStep(-1) },
            { label: 'Переместить позже', icon: ArrowDown, disabled: isLast, onSelect: () => onStep(1) },
          ]}
          trigger={(props) => (
            <button
              type="button"
              className={styles.size}
              aria-label={`Размер «${title}»: ${size}, ${sizeTitles[size].toLowerCase()}`}
              {...props}
            >
              {size}
              <ChevronDown size={14} aria-hidden />
            </button>
          )}
        />
        {!required && <IconButton size="sm" icon={EyeOff} label={`Скрыть «${title}»`} onClick={onHide} />}
      </div>
    </div>
  );
}
