import { Globe, MessageCircle, Send, Sparkles } from 'lucide-react';
import { showToast } from '@/design';
import { getPlatform } from '@/platform';
import styles from './launcher.module.css';

/** Пока это ссылки. Запуск самих программ добавит задача desktop. */
const links = [
  { title: 'Claude', icon: Sparkles, url: 'https://claude.ai' },
  { title: 'ChatGPT', icon: MessageCircle, url: 'https://chatgpt.com' },
  { title: 'Браузер', icon: Globe, url: 'https://www.google.com' },
  { title: 'Telegram', icon: Send, url: 'https://web.telegram.org' },
];

async function open(url: string) {
  const result = await getPlatform().openTarget({ kind: 'url', url });
  if (!result.ok) showToast({ text: result.message, tone: 'danger' });
}

export function QuickLinks() {
  return (
    <ul className={styles.links}>
      {links.map(({ title, icon: Icon, url }) => (
        <li key={title}>
          <button type="button" className={styles.link} onClick={() => void open(url)}>
            <Icon size={24} strokeWidth={1.9} aria-hidden />
            {title}
          </button>
        </li>
      ))}
    </ul>
  );
}
