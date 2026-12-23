import { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { lazyComponent } from './lazy';
import { features, runStartHooks } from './registry';
import { Shell } from './shell/Shell';
import { useThemeSync } from './theme/useTheme';

const routes = features.map(({ id, path, page }) => {
  const Page = lazyComponent(page);
  return <Route key={id} path={`${path}/*`} element={<Page />} />;
});

export function App() {
  useThemeSync();
  useEffect(runStartHooks, []);

  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Shell />}>
          {routes}
          <Route path="*" element={<Navigate to="/today" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
