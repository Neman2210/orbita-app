import { store } from '@/data';
import { showToast } from '@/design';
import { toIsoDate } from '@/lib/date';
import { getPlatform } from '@/platform';
import { createBackup } from './backup';

/** Сохраняет копию файлом. В WebView на iPhone ссылки не скачиваются, там открывается системное «Поделиться». */
export async function downloadBackup(): Promise<void> {
  try {
    const text = await createBackup(store, await getPlatform().getAppVersion());
    const file = new File([text], `orbita-${toIsoDate(new Date())}.json`, { type: 'application/json' });
    if (getPlatform().kind === 'ios') {
      await navigator.share({ files: [file] });
      return;
    }
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return;
    showToast({ tone: 'danger', text: 'Не получилось сохранить копию.' });
  }
}
