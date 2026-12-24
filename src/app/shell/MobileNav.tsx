import { Ellipsis } from 'lucide-react';
import { useState } from 'react';
import { NavLink, useLocation } from 'react-router';
import { mobileMain, mobileMore } from '@/app/registry';
import { AssistantButton } from '@/features/assistant';
import { Dialog } from '@/design';
import { cx } from '@/lib/cx';
import styles from './MobileNav.module.css';

export function MobileNav() {
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  const inMore = mobileMore.some((feature) => pathname.startsWith(feature.path));

  return (
    <>
      <div className={styles.fade} aria-hidden />
      <nav aria-label="Разделы" className={styles.nav}>
        {mobileMain.map(({ id, path, title, icon: Icon }) => (
          <NavLink key={id} to={path} className={styles.item}>
            <Icon size={21} strokeWidth={2} aria-hidden />
            <span>{title}</span>
          </NavLink>
        ))}
        <AssistantButton className={cx(styles.item, styles.chat)} caption="Чат" />
        <button
          type="button"
          aria-haspopup="dialog"
          aria-expanded={open}
          className={cx(styles.item, inMore && styles.active)}
          onClick={() => setOpen(true)}
        >
          <Ellipsis size={21} strokeWidth={2} aria-hidden />
          <span>Ещё</span>
        </button>
      </nav>
      <Dialog open={open} onClose={() => setOpen(false)} title="Ещё">
        <nav aria-label="Остальные разделы" className={styles.more}>
          {mobileMore.map(({ id, path, title, icon: Icon }) => (
            <NavLink key={id} to={path} className={styles.moreItem} onClick={() => setOpen(false)}>
              <span className={styles.moreIcon}>
                <Icon size={20} aria-hidden />
              </span>
              {title}
            </NavLink>
          ))}
        </nav>
      </Dialog>
    </>
  );
}
