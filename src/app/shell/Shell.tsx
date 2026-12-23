import { Orbit, Settings2 } from 'lucide-react';
import { Suspense, useEffect, useRef } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { ErrorBoundary } from '@/app/ErrorBoundary';
import { features } from '@/app/registry';
import { Backdrop, PillNav, Toaster } from '@/design';
import { useIsPhone } from '@/lib/useMediaQuery';
import { getPlatform } from '@/platform';
import { MobileNav } from './MobileNav';
import styles from './Shell.module.css';

const mainItems = features
  .filter((feature) => feature.id !== 'settings')
  .map(({ path, title, icon }) => ({ to: path, label: title, icon }));

export function Shell() {
  const isPhone = useIsPhone();
  const main = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  const section = pathname.split('/')[1];
  const title = features.find((feature) => feature.id === section)?.title;
  const previous = useRef(section);
  const navigate = useNavigate();

  useEffect(() => getPlatform().onOpenSection((path) => void navigate(path)), [navigate]);

  useEffect(() => {
    document.title = title ? `${title} · Орбита` : 'Орбита';
    if (previous.current === section) return;
    previous.current = section;
    window.scrollTo(0, 0);
    // Экранный диктор и Tab продолжают с начала нового раздела.
    main.current?.focus({ preventScroll: true });
  }, [section, title]);

  return (
    <div className={styles.shell}>
      <Backdrop />
      <a href="#content" className={styles.skip}>
        К содержанию
      </a>
      {!isPhone && (
        <header className={styles.top}>
          <Link to="/today" className={styles.brand} aria-label="Орбита, на экран «Сегодня»">
            <Orbit size={22} strokeWidth={2} aria-hidden />
            <span>Орбита</span>
          </Link>
          <PillNav label="Разделы" items={mainItems} className={styles.nav} />
          <NavLink to="/settings" className={styles.settings} aria-label="Настройки" title="Настройки">
            <Settings2 size={19} aria-hidden />
          </NavLink>
        </header>
      )}
      <main ref={main} id="content" tabIndex={-1} className={styles.main}>
        <ErrorBoundary key={section} subject="Раздел">
          <Suspense fallback={null}>
            <Outlet />
          </Suspense>
        </ErrorBoundary>
      </main>
      {isPhone && <MobileNav />}
      <Toaster />
    </div>
  );
}
