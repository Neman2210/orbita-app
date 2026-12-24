import { lazy, Suspense, useEffect, useState, type CSSProperties } from 'react';
import { Router } from 'react-router';
import { useThemeSync } from '@/app/theme/useTheme';
import { StaticGrid } from '@/app/widgets/StaticGrid';
import { Backdrop, Toaster } from '@/design';
import { openSurfaces } from '@/design/theme/theme';
import { cx } from '@/lib/cx';
import { getPlatform, type BackgroundState, type CoveredRect, type WidgetWindowApi } from '@/platform';
import { navigator } from './navigator';
import type { WidgetWindow } from './params';
import { typingFields, useWidgetWindow } from './useWidgetWindow';
import { useLook, type CardLook } from './useLook';
import { drawBlurred, openPicture } from './wallpaper';
import styles from './TodayWindow.module.css';

const WidgetEditor = lazy(async () => ({ default: (await import('./WidgetEditor')).WidgetEditor }));

/** Вся страница «Сегодня» на рабочем столе Windows. Между карточками видны сами обои. */
export function TodayWindow({ transparent, opacity: initialOpacity }: Pick<WidgetWindow, 'transparent' | 'opacity'>) {
  useThemeSync();
  const desktop = useWidgetWindow({ takesFocus: false });
  const { look, editing, background, wallpaper, covered, placed } = desktop?.state ?? {
    look: { background: 'glass' as const, opacity: initialOpacity, clear: null },
    editing: false,
    background: null,
    wallpaper: 'still' as const,
    covered: [],
    // В браузере порядка окон нет, показывать можно сразу.
    placed: getPlatform().desktop === null,
  };
  const { mode, backing } = useLook(look, background, wallpaper);
  const glass = useGlass(background, mode);
  useTypingOutside(desktop?.api);

  return (
    <Router location="/" navigator={navigator}>
      {!transparent && <Backdrop />}
      {covered.length > 0 && <Uncovered covered={covered} />}
      <main
        className={cx(styles.page, transparent && styles.transparent)}
        style={
          {
            '--backing': `${backing}%`,
            '--glass-share': `${openSurfaces.glass}%`,
            '--raised-share': `${openSurfaces.raised}%`,
            ...glass,
            mask: covered.length > 0 ? 'url(#uncovered)' : undefined,
          } as CSSProperties
        }
        data-placed={placed}
        data-look={mode}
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

/** Всё, кроме мест под виджетами: они прозрачные, и текст страницы просвечивал бы сквозь них. */
function Uncovered({ covered }: { covered: CoveredRect[] }) {
  return (
    <svg className={styles.uncovered} aria-hidden>
      <mask id="uncovered" maskUnits="userSpaceOnUse" x="0" y="0" width="20000" height="20000">
        <rect width="20000" height="20000" fill="white" />
        {covered.map((rect, index) => (
          <rect key={index} {...rect} fill="black" />
        ))}
      </mask>
    </svg>
  );
}

/**
 * «Стекло»: размытые обои под каждой карточкой неподвижны относительно рабочего стола, сколько ни прокручивай.
 * Одна картинка на всю страницу, поэтому карточек может быть сколько угодно. «Прозрачный» ничего не рисует:
 * окно прозрачное, и видно то, что на экране.
 */
function useGlass(background: BackgroundState | null, mode: CardLook['mode']): Record<string, string> {
  const [picture, setPicture] = useState<{ from: string; url: string } | null>(null);
  const { image, fit, color, display } = background ?? { image: null, fit: 'fill' as const, color: '', display: null };
  const { x = 0, y = 0, width = 0, height = 0 } = display ?? {};
  const key = `${image} ${fit} ${width} ${height}`;

  useEffect(() => {
    if (!image || width === 0 || mode !== 'glass') return;
    const stop = new AbortController();
    let url: string | undefined;
    void openPicture(image, stop.signal).then((opened) => {
      if (!opened) return;
      const canvas = document.createElement('canvas');
      drawBlurred(canvas, opened, { fit, color, width, height });
      canvas.toBlob((blob) => {
        canvas.width = canvas.height = 0;
        if (!blob || stop.signal.aborted) return;
        url = URL.createObjectURL(blob);
        setPicture({ from: key, url });
      });
    });
    return () => {
      stop.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [key, mode, image, fit, color, width, height]);

  if (!display || mode !== 'glass') return {};
  if (!image) return { '--glass-image': `linear-gradient(${color}, ${color})` };
  if (picture?.from !== key) return {};
  return { '--glass-image': `url("${picture.url}")`, '--glass-place': `${x}px ${y}px / ${width}px ${height}px` };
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
