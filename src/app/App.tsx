import { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import type { FeatureId, Lazy } from './feature';
import { lazyComponent, preload, withParts } from './lazy';
import { features, runStartHooks, settingsSections, warmPages, widgets } from './registry';
import { Shell } from './shell/Shell';
import { useThemeSync } from './theme/useTheme';

const parts: Partial<Record<FeatureId, Lazy[]>> = {
  today: widgets.map((widget) => widget.load),
  settings: settingsSections.map((section) => section.load),
};

const pages = features.map(({ id, path, page }) => ({ id, path, load: withParts(page, parts[id] ?? []) }));

/** Раздел из адреса готов до первого рендера, поэтому приложение открывается сразу целиком. */
export function preloadPage(pathname: string): Promise<void> {
  const page = pages.find(({ path }) => pathname === path || pathname.startsWith(`${path}/`)) ?? pages[0];
  return page ? preload(page.load) : Promise.resolve();
}

export function App() {
  useThemeSync();

  useEffect(() => {
    runStartHooks();
    const timer = setTimeout(warmPages, 1_500);
    return () => clearTimeout(timer);
  }, []);

  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Shell />}>
          {pages.map(({ id, path, load }) => {
            const Page = lazyComponent(load);
            return <Route key={id} path={`${path}/*`} element={<Page />} />;
          })}
          <Route path="*" element={<Navigate to="/today" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
