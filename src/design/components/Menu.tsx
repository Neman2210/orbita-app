import { Check, type LucideIcon } from 'lucide-react';
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { cx } from '@/lib/cx';
import styles from './Menu.module.css';

export interface MenuItem {
  label: string;
  icon?: LucideIcon;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
  /** Пункт с галочкой. */
  checked?: boolean;
}

export interface MenuTriggerProps {
  'aria-haspopup': 'menu';
  'aria-expanded': boolean;
  'aria-controls': string;
  onClick: () => void;
}

const edge = 8;

/**
 * <Menu label="Действия с папкой" items={…}
 *   trigger={(props) => <IconButton icon={Ellipsis} label="Действия" {...props} />} />
 */
export function Menu({
  label,
  items,
  trigger,
}: {
  label: string;
  items: readonly MenuItem[];
  trigger: (props: MenuTriggerProps) => ReactNode;
}) {
  const id = useId();
  const anchor = useRef<HTMLSpanElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  useLayoutEffect(() => {
    const element = menu.current;
    const target = anchor.current?.firstElementChild;
    if (!open || !element || !target) return;
    // popover поднимает меню над окнами и сам закрывается по Escape и клику мимо.
    element.showPopover();
    const from = target.getBoundingClientRect();
    const { offsetWidth: width, offsetHeight: height } = element;
    const left = Math.min(Math.max(edge, from.right - width), innerWidth - width - edge);
    const below = from.bottom + 6;
    const top = below + height > innerHeight - edge ? Math.max(edge, from.top - height - 6) : below;
    element.style.translate = `${left}px ${top}px`;
    element.querySelector<HTMLElement>('button:enabled')?.focus();
  }, [open]);

  const close = () => {
    menu.current?.hidePopover();
    anchor.current?.querySelector<HTMLElement>('button')?.focus();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Tab') {
      event.preventDefault();
      close();
      return;
    }
    const buttons = [...(menu.current?.querySelectorAll<HTMLElement>('button:enabled') ?? [])];
    const index = buttons.indexOf(document.activeElement as HTMLElement);
    const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: buttons.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    buttons[(next + buttons.length) % buttons.length]?.focus();
  };

  return (
    <>
      <span ref={anchor} className={styles.anchor}>
        {trigger({
          'aria-haspopup': 'menu',
          'aria-expanded': open,
          'aria-controls': id,
          onClick: () => setOpen(true),
        })}
      </span>
      {open && (
        <div
          ref={menu}
          id={id}
          role="menu"
          tabIndex={-1}
          aria-label={label}
          popover="auto"
          className={styles.menu}
          onKeyDown={onKeyDown}
          onToggle={(event) => {
            if (event.newState === 'closed') setOpen(false);
          }}
        >
          {items.map(({ label: text, icon: Icon, onSelect, danger, disabled, checked }) => (
            <button
              key={text}
              type="button"
              role={checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
              aria-checked={checked}
              tabIndex={-1}
              disabled={disabled}
              className={cx(styles.item, danger && styles.danger)}
              onClick={() => {
                close();
                onSelect();
              }}
            >
              {Icon && <Icon size={17} aria-hidden />}
              <span>{text}</span>
              {checked && <Check size={16} className={styles.check} aria-hidden />}
            </button>
          ))}
        </div>
      )}
    </>
  );
}
