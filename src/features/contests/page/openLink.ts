import type { MouseEvent } from 'react';
import { showToast } from '@/design';
import { getPlatform } from '@/platform';

/** Обычная ссылка, но открывает её платформа: на iPhone внутри приложения, на ПК в браузере владельца. */
export const linkProps = (url: string) => ({
  href: url,
  target: '_blank',
  rel: 'noopener noreferrer',
  onClick: (event: MouseEvent) => {
    event.preventDefault();
    const failed = (message: string) => showToast({ tone: 'danger', text: message });
    getPlatform()
      .openTarget({ kind: 'url', url })
      .then(
        (result) => void (result.ok || failed(result.message)),
        () => failed('Не удалось открыть ссылку.'),
      );
  },
});
