import { App } from '@/app/App';
import { initBackground } from '@/app/background/background';
import { preloadPage } from '@/app/pages';

/** Приложение целиком. Отдельный виджет этот файл не загружает. */
export async function start() {
  await Promise.all([preloadPage(location.pathname), initBackground()]);
  return <App />;
}
