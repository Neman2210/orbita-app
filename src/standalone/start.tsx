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
  // Окна правки: панель «Готово» и тень будущего места.
  const tool = location.pathname.slice(widgetPath.length);
  if (tool === 'panel' || tool === 'shadow') {
    document.title = tool === 'panel' ? 'Правка виджетов' : 'Место виджета';
    const { EditPanel, DropShadow } = await import('./EditTools');
    return tool === 'panel' ? <EditPanel /> : <DropShadow />;
  }
  if (tool === 'hide') {
    document.title = 'Кнопка виджетов';
    const { HideButton } = await import('./HideButton');
    return <HideButton />;
  }
  document.title = view.widget?.title ?? 'Виджет не найден';
  if (view.widget) await preload(view.widget.load);
  return <StandaloneWidget {...view} Widget={view.widget && lazyComponent(view.widget.load)} />;
}
