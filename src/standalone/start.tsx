import { lazyComponent, preload } from '@/app/lazy';
import { widgets } from '@/app/registry';
import { parseWidgetUrl } from './params';
import { StandaloneWidget } from './StandaloneWidget';

/** Отдельное окно виджета: грузится только он, без оболочки и страниц. */
export async function start() {
  const view = parseWidgetUrl(new URL(location.href), widgets);
  document.title = view.widget?.title ?? 'Виджет не найден';
  if (view.transparent) document.documentElement.dataset.transparent = '';
  if (view.widget) await preload(view.widget.load);
  return <StandaloneWidget {...view} Widget={view.widget && lazyComponent(view.widget.load)} />;
}
