import { lazyComponent, preload } from '@/app/lazy';
import { gridWidgets, widgets } from '@/app/registry';
import { todayPage } from '@/platform';
import { parseWidgetUrl, widgetPath } from './params';
import { StandaloneWidget } from './StandaloneWidget';

/** Отдельное окно виджета: грузится только он, без оболочки и страниц. */
export async function start() {
  const view = parseWidgetUrl(new URL(location.href), widgets);
  if (view.transparent) document.documentElement.dataset.transparent = '';
  if (location.pathname === `${widgetPath}${todayPage}`) {
    document.title = 'Сегодня';
    // Своим файлом: обычному виджету сетка не нужна.
    const [{ TodayWindow }] = await Promise.all([import('./TodayWindow'), ...gridWidgets.map(({ load }) => preload(load))]);
    return <TodayWindow {...view} />;
  }
  document.title = view.widget?.title ?? 'Виджет не найден';
  if (view.widget) await preload(view.widget.load);
  return <StandaloneWidget {...view} Widget={view.widget && lazyComponent(view.widget.load)} />;
}
