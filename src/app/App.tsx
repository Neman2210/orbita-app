import { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { lazyComponent } from './lazy';
import { pages } from './pages';
import { runStartHooks, warmPages } from './registry';
import { Shell } from './shell/Shell';
import { useThemeSync } from './theme/useTheme';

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
