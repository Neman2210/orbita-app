import { campusOrigin } from '@/platform';
import type { Inline } from './engine';

/** Похоже на имя сайта: `campus.example.kz`, `https://сайт.рф/путь`. */
const hostPattern = /[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}/gu;

const bare = (host: string) => host.replace(/^www\./, '').replace(/\.$/, '');

const hostOf = (name: string): string | null => (URL.canParse(`https://${name}`) ? bare(new URL(`https://${name}`).hostname) : null);

/**
 * Настоящий домен ссылки, если её подпись выглядит как другой адрес. `null`: подпись не обманывает или ссылка
 * ведёт на сам кампус (там лежат файлы вроде `план.pdf`, а расширение похоже на домен).
 * Похожие буквы других алфавитов и невидимые знаки тоже дают несовпадение.
 */
export function hiddenHost(label: string, href: string): string | null {
  if (!URL.canParse(href)) return null;
  const real = bare(new URL(href).hostname);
  if (real === bare(new URL(campusOrigin).hostname)) return null;
  const names = label.normalize('NFKC').replace(/\p{Cf}/gu, '').match(hostPattern) ?? [];
  return names.some((name) => hostOf(name) !== real) ? real : null;
}

export interface LinkGroup {
  href: string | null;
  parts: Inline[];
}

/** Соседние куски одной ссылки вместе: подпись `**goo**gle.com` оценивается целиком. */
export function groupLinks(content: readonly Inline[]): LinkGroup[] {
  const groups: LinkGroup[] = [];
  for (const item of content) {
    const last = groups.at(-1);
    if (last?.href === item.href) last.parts.push(item);
    else groups.push({ href: item.href, parts: [item] });
  }
  return groups;
}
