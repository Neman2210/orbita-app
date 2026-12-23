import { showToast } from '@/design';
import { getPlatform } from '@/platform';

/** Чужой адрес открывается в браузере, а не в приложении. */
export async function openLink(url: string): Promise<void> {
  const result = await getPlatform().openTarget({ kind: 'url', url });
  if (!result.ok) showToast({ tone: 'danger', text: result.message });
}
