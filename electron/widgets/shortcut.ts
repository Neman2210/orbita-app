import { app, globalShortcut } from 'electron';
import { hidden } from '../desktop/env.ts';

/**
 * Клавиша под Esc, на русской раскладке «Ё»: одной рукой и не глядя. Windows, Office и браузеры это сочетание не занимают.
 * Клавиша задана кодом, поэтому от раскладки не зависит.
 */
const accelerator = 'Ctrl+Alt+`';
const keys = 'Ctrl + Alt + Ё';

export interface Shortcut {
  /** Занять сочетание, пока есть виджеты, или отпустить. Занято другой программой: пробует снова при каждом вызове. */
  use: (needed: boolean) => void;
  state: () => { keys: string; works: boolean };
}

/** Общее сочетание клавиш: работает из любой программы. */
export function createShortcut(onPress: () => void): Shortcut {
  // Автотесты не забирают его у владельца.
  const pretended = hidden || (!app.isPackaged && process.env.ORBITA_NO_SHORTCUT === '1');
  let taken = false;
  const take = () => {
    try {
      return globalShortcut.register(accelerator, onPress);
    } catch {
      return false;
    }
  };
  return {
    use(needed) {
      if (needed === taken) return;
      if (!pretended && !needed) globalShortcut.unregister(accelerator);
      taken = needed && (pretended || take());
    },
    state: () => ({ keys, works: taken }),
  };
}
