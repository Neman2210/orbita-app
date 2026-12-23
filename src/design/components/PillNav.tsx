import type { LucideIcon } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';
import { NavLink, useLocation } from 'react-router';
import { cx } from '@/lib/cx';
import styles from './PillNav.module.css';

export interface PillNavItem {
  to: string;
  label: string;
  icon?: LucideIcon;
}

/**
 * Стеклянная «пилюля». Белая метка переезжает на активный пункт, но пункт светлый и сам по себе:
 * тёмный текст никогда не остаётся на тёмном фоне, пока метка в пути.
 */
export function PillNav({ label, items, className }: { label: string; items: readonly PillNavItem[]; className?: string }) {
  const list = useRef<HTMLElement>(null);
  const marker = useRef<HTMLSpanElement>(null);
  const { pathname } = useLocation();

  useLayoutEffect(() => {
    const nav = list.current;
    const target = marker.current;
    if (!nav || !target) return;
    const place = () => {
      const active = nav.querySelector<HTMLElement>('[aria-current="page"]');
      target.style.opacity = active ? '1' : '0';
      if (!active) return;
      target.style.width = `${active.offsetWidth}px`;
      target.style.transform = `translateX(${active.offsetLeft}px)`;
    };
    place();
    // Первая расстановка мгновенная, дальше метка переезжает.
    const frame = requestAnimationFrame(() => target.classList.add(styles.moving ?? ''));
    // Ширина меняется, когда догрузился шрифт.
    const observer = new ResizeObserver(place);
    observer.observe(nav);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [pathname]);

  return (
    <nav ref={list} aria-label={label} className={cx(styles.nav, className)}>
      <span ref={marker} className={styles.marker} aria-hidden />
      {items.map(({ to, label: text, icon: Icon }) => (
        <NavLink key={to} to={to} aria-label={text} title={text} className={styles.item}>
          {Icon && <Icon size={16} strokeWidth={2.1} aria-hidden />}
          <span>{text}</span>
        </NavLink>
      ))}
    </nav>
  );
}
