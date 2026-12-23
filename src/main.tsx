import '@/design/global.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '@/app/App';
import { keepStorage, registerOffline } from '@/app/offline';
import { applyCachedTheme } from '@/app/theme/useTheme';
import { initPlatform } from '@/platform';

applyCachedTheme();

const { kind } = await initPlatform();
document.documentElement.dataset.platform = kind;
if (kind === 'web') registerOffline();
keepStorage();

const root = document.getElementById('root');
if (!root) throw new Error('Нет #root');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
