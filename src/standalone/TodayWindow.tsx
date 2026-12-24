import { lazy, Suspense, useEffect, useState, type CSSProperties } from 'react';
import { Router } from 'react-router';
import { useThemeSync } from '@/app/theme/useTheme';
import { StaticGrid } from '@/app/widgets/StaticGrid';
import { Backdrop, Toaster } from '@/design';
import { openSurfaces } from '@/design/theme/theme';
import { cx } from '@/lib/cx';
import { getPlatform, type BackgroundState, type WidgetWindowApi } from '@/platform';
import { navigator } from './navigator';
import type { WidgetWindow } from './params';
import { typingFields, useWidgetWindow } from './useWidgetWindow';
import { drawGlass } from './wallpaper';
import styles from './TodayWindow.module.css';

const WidgetEditor = lazy(async () => ({ default: (await import('./WidgetEditor')).WidgetEditor }));

/** Вся страница «Сегодня» на рабочем столе Windows. Между карточками видны сами обои. */
export function TodayWindow({ transparent, opacity: initialOpacity }: Pick<WidgetWindow, 'transparent' | 'opacity'>) {
  useThemeSync();
  const desktop = useWidgetWindow({ takesFocus: false });
  const { opacity, editing, background, placed } = desktop?.state ?? {
    opacity: initialOpacity,
    editing: false,
    background: null,
    // В браузере порядка окон нет, показывать можно сразу.
    placed: getPlatform().desktop === null,
  };
  const glass = useGlass(background);
  useTypingOutside(desktop?.api);

  return (
    <Router location="/" navigator={navigator}>
      {!transparent && <Backdrop />}
      <main
        className={cx(styles.page, transparent && styles.transparent)}
        style={
          {
            '--backing': `${opacity}%`,
            '--glass-share': `${openSurfaces.glass}%`,
            '--raised-share': `${openSurfaces.raised}%`,
            ...glass,
          } as CSSProperties
        }
        data-placed={placed}
        inert={editing}
      >
        <StaticGrid />
      </main>
      {editing && desktop && (
        <Suspense fallback={null}>
          <WidgetEditor api={desktop.api} title="Сегодня" size="XL" page />
        </Suspense>
      )}
      <Toaster />
    </Router>
  );
}

/**
 * Стекло под каждой карточкой: размытые обои неподвижны относительно рабочего стола, сколько ни прокручивай.
 * Одна картинка на всю страницу, поэтому карточек может быть сколько угодно.
 */
function useGlass(background: BackgroundState | null): Record<string, string> {
  const [picture, setPicture] = useState<{ from: string; url: string } | null>(null);
  const { image, fit, color, display } = background ?? { image: null, fit: 'fill', color: null, display: null };
  const { width = 0, height = 0 } = display ?? {};

  useEffect(() => {
    if (!image || width === 0) return;
    const stop = new AbortController();
    const canvas = document.createElement('canvas');
    let url: string | undefined;
    void drawGlass(canvas, image, { fit, display: { x: 0, y: 0, width, height } }, stop.signal).then((drawn) => {
      if (!drawn) return;
      canvas.toBlob((blob) => {
        canvas.width = canvas.height = 0;
        if (!blob || stop.signal.aborted) return;
        url = URL.createObjectURL(blob);
        setPicture({ from: image, url });
      });
    });
    return () => {
      stop.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [image, fit, width, height]);

  if (!display) return {};
  if (!image) return { '--glass-image': `linear-gradient(${color}, ${color})` };
  if (picture?.from !== image) return {};
  return {
    '--glass-image': `url("${picture.url}")`,
    '--glass-place': `${display.x}px ${display.y}px / ${width}px ${height}px`,
  };
}

/** Нажали на поле: печатать будут в отдельном окне поверх этой карточки, а страница остаётся внизу и без фокуса. */
function useTypingOutside(api: WidgetWindowApi | undefined): void {
  useEffect(() => {
    if (!api) return;
    const onDown = (event: MouseEvent) => {
      const { target } = event;
      if (event.button !== 0 || !(target instanceof Element)) return;
      const field = target.closest(typingFields) ?? target.closest('label')?.control;
      const tile = field?.matches(typingFields) && field.closest<HTMLElement>('[data-widget]');
      if (!tile) return;
      event.preventDefault();
      tile.scrollIntoView({ block: 'nearest' });
      const { x, y, width, height } = tile.getBoundingClientRect();
      const { widget = '', size } = tile.dataset;
      void api
        .type({ widget, size: size === 'S' || size === 'M' || size === 'L' ? size : 'XL', x, y, width, height })
        // Окно не открылось: записать можно и в самом приложении.
        .catch(() => getPlatform().openSection('/today'));
    };
    document.addEventListener('mousedown', onDown, { capture: true });
    return () => document.removeEventListener('mousedown', onDown, { capture: true });
  }, [api]);
}
