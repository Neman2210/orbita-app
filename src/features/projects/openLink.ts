import type { MouseEvent } from 'react';
import { showToast } from '@/design';
import { getPlatform } from '@/platform';

/** Обычная ссылка, но открывает её платформа: на ПК в браузере владельца, на iPhone внутри приложения. */
export const linkProps = (url: string) => ({
  href: url,
  target: '_blank',
  rel: 'noopener noreferrer',
  onClick: (event: MouseEvent) => {
    event.preventDefault();
    const failed = (text: string) => showToast({ tone: 'danger', text });
    getPlatform()
      .openTarget({ kind: 'url', url })
      .then(
        (result) => void (result.ok || failed(result.message)),
        () => failed('Не удалось открыть ссылку.'),
      );
  },
});
