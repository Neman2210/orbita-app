/** Веб-версия работает без сети через service worker. В Electron и на iPhone файлы и так лежат на устройстве. */
export function registerOffline(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((error: unknown) => {
      console.error('Не удалось включить работу без сети', error);
    });
  });
}

/** Просит браузер не удалять базу при нехватке места. */
export function keepStorage(): void {
  void navigator.storage?.persist?.();
}
