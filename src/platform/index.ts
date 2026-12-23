import type { OrbitaBridge } from '../../electron/shared/bridge.ts';
import type { Platform, PlatformKind } from './types';

export type * from './types';

declare global {
  interface Window {
    /** Мост из electron/preload.ts. */
    orbita?: OrbitaBridge;
    /** Объект, который нативная часть Capacitor добавляет сама. */
    Capacitor?: { isNativePlatform?: () => boolean };
  }
}

export function detectPlatform(): PlatformKind {
  if (window.orbita) return 'electron';
  if (window.Capacitor?.isNativePlatform?.()) return 'ios';
  return 'web';
}

let current: Platform | undefined;

/** Вызывается один раз до первого рендера. Код чужих платформ не загружается. */
export async function initPlatform(): Promise<Platform> {
  const kind = detectPlatform();
  if (kind === 'electron' && window.orbita) {
    const { createElectronPlatform } = await import('./electron');
    current = createElectronPlatform(window.orbita);
  } else if (kind === 'ios') {
    current = (await import('./ios')).iosPlatform;
  } else {
    current = (await import('./web')).webPlatform;
  }
  return current;
}

export function getPlatform(): Platform {
  if (!current) throw new Error('Платформа не готова: сначала initPlatform()');
  return current;
}

/** Только для модульных тестов компонентов. */
export function setPlatformForTests(platform: Platform | undefined): void {
  current = platform;
}
