import { showToast } from '@/design';
import { getPlatform, type ActionResult, type Failure } from '@/platform';
import { linkOf, titleOf, type Item } from './model';

export async function launchItem(item: Item): Promise<ActionResult> {
  const platform = getPlatform();
  try {
    if (item.kind === 'url') {
      const url = linkOf(item);
      if (!url) return { ok: false, reason: 'denied', message: 'Такую ссылку открывать нельзя. Исправь адрес.' };
      return await platform.openTarget({ kind: 'url', url });
    }
    if (platform.desktop) return await platform.openTarget({ kind: 'launcherItem', id: item.id });
    const url = linkOf(item);
    if (!url) return { ok: false, reason: 'unsupported', message: 'Эта программа открывается только на ПК.' };
    return await platform.openTarget({ kind: 'launcherItem', id: item.id, url });
  } catch {
    return { ok: false, reason: 'failed', message: 'Не получилось открыть. Попробуй ещё раз.' };
  }
}

/** Нажатие на ярлык. `onSetup`: программы на этом ПК нет, её можно выбрать. */
export async function openItem(item: Item, onSetup: (failure: Failure) => void): Promise<void> {
  const result = await launchItem(item);
  if (result.ok) return;
  if (getPlatform().desktop && ['not-configured', 'not-found'].includes(result.reason)) onSetup(result);
  else showToast({ text: `${titleOf(item, getPlatform().desktop !== null)}: ${result.message}`, tone: 'danger' });
}

export interface SetResult {
  total: number;
  failed: { title: string; message: string }[];
}

/** По очереди: одна неудача не мешает остальным. */
export async function launchSet(items: readonly Item[]): Promise<SetResult> {
  const failed: SetResult['failed'] = [];
  for (const item of items) {
    const result = await launchItem(item);
    if (!result.ok) failed.push({ title: titleOf(item, true), message: result.message });
  }
  return { total: items.length, failed };
}

export function describeResult({ total, failed }: SetResult): string {
  if (failed.length === 0) return `Открыто: ${total} из ${total}.`;
  const names = failed.map(({ title }) => title).join(', ');
  return `Открыто: ${total - failed.length} из ${total}. Не открылось: ${names}.`;
}
