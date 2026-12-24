import type { ReactNode } from 'react';
import { hiddenHost } from './links';
import { openLink } from './openLink';
import styles from './campus.module.css';

/** Чужая ссылка: открывается в браузере, а поддельная подпись не прячет настоящий сайт. */
export function ExternalLink({
  href,
  label,
  isFile,
  children = label,
}: {
  href: string;
  label: string;
  /** Подпись это имя вложения. */
  isFile?: boolean;
  children?: ReactNode;
}) {
  const host = hiddenHost(label, href, { isFile });
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      title={href}
      className={styles.link}
      onClick={(event) => {
        event.preventDefault();
        void openLink(href);
      }}
    >
      {children}
      {host && <span className={styles.realHost}> (на самом деле {host})</span>}
    </a>
  );
}
