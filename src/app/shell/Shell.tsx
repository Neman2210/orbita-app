import { Orbit, Settings2 } from 'lucide-react';
import { Suspense, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { ErrorBoundary } from '@/app/ErrorBoundary';
import { features } from '@/app/registry';
import { BackgroundButton } from '@/app/background/BackgroundButton';
import { WindowBackground } from '@/app/background/WindowBackground';
import { AssistantButton } from '@/features/assistant';
import { PillNav, Toaster } from '@/design';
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
  const topEdge = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);
  const { pathname } = useLocation();
  const section = pathname.split('/')[1];
  const title = features.find((feature) => feature.id === section)?.title;
  const previous = useRef(section);
  const navigate = useNavigate();

  useEffect(() => {
    if (!topEdge.current) return;
    const observer = new IntersectionObserver(([entry]) => setScrolled(entry?.isIntersecting === false));
    observer.observe(topEdge.current);
    return () => observer.disconnect();
  }, []);

  useEffect(
    // Тот же адрес второй раз не копится в истории: после закрытия окна «назад» не открыло бы его снова.
    () => getPlatform().onOpenSection((path) => void navigate(path, { replace: path === window.location.pathname })),
    [navigate],
  );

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
      <WindowBackground />
      <div ref={topEdge} className={styles.topEdge} aria-hidden />
      <a href="#content" className={styles.skip}>
        К содержанию
      </a>
      {!isPhone && (
        <header className={styles.top} data-scrolled={scrolled || undefined}>
          <Link to="/today" className={styles.brand} aria-label="Орбита, на экран «Сегодня»">
            <Orbit size={22} strokeWidth={2} aria-hidden />
            <span>Орбита</span>
          </Link>
          <PillNav label="Разделы" items={mainItems} className={styles.nav} />
          <div className={styles.tools}>
            <AssistantButton className={styles.tool} />
            <BackgroundButton className={styles.tool} />
            <NavLink to="/settings" className={styles.tool} aria-label="Настройки" title="Настройки">
              <Settings2 size={19} aria-hidden />
            </NavLink>
          </div>
        </header>
      )}
      <main ref={main} id="content" tabIndex={-1} className={styles.main}>
        <ErrorBoundary key={section} subject="Раздел">
          <Suspense fallback={null}>
            <Outlet />
          </Suspense>
        </ErrorBoundary>
      </main>
      {isPhone && <div className={styles.statusBar} aria-hidden />}
      {isPhone && <MobileNav />}
      <Toaster />
    </div>
  );
}
