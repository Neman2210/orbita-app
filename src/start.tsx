import { App } from '@/app/App';
import { preloadPage } from '@/app/pages';

/** Приложение целиком. Отдельный виджет этот файл не загружает. */
export async function start() {
  await preloadPage(location.pathname);
  return <App />;
}
