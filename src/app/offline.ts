/** Веб-версия работает без сети через service worker. В Electron и на iPhone файлы и так лежат на устройстве. */
export function registerOffline(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const register = () => {
    navigator.serviceWorker.register('/sw.js').catch((error: unknown) => {
      console.error('Не удалось включить работу без сети', error);
    });
  };
  // Первый экран важнее кеша. Но `load` к этому моменту уже мог пройти.
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
}

/** Просит браузер не удалять базу при нехватке места. */
export function keepStorage(): void {
  void navigator.storage?.persist?.();
}
