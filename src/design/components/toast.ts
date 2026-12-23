export interface ToastOptions {
  text: string;
  tone?: 'info' | 'danger';
  /** Например «Вернуть» после удаления. */
  action?: { label: string; onSelect: () => void };
}

export interface ToastEntry extends ToastOptions {
  id: number;
}

let entries: readonly ToastEntry[] = [];
let nextId = 1;
const listeners = new Set<() => void>();

const publish = (next: readonly ToastEntry[]) => {
  entries = next;
  listeners.forEach((listener) => listener());
};

/** Показывает сообщение внизу экрана. Можно вызывать откуда угодно, не только из компонента. */
export function showToast(options: ToastOptions): void {
  publish([...entries.slice(-2), { ...options, id: nextId++ }]);
}

export const toastStore = {
  read: () => entries,
  dismiss: (id: number) => publish(entries.filter((entry) => entry.id !== id)),
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
