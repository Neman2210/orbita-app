import { campusOrigin } from '@/platform';
import type { Inline } from './engine';

/** Похоже на имя сайта: `campus.example.kz`, `https://сайт.рф/путь`. */
const hostPattern = /[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}/gu;

/** Окончания файлов, которые доменами не бывают: `план.pdf` это не адрес. */
const fileEndings = /\.(?:pdf|docx?|xlsx?|pptx?|txt|rtf|csv|od[tsp]|jpe?g|png|gif|webp|svg|heic|mp[34]|wav|avi|mkv|rar|7z|gz|tar|epub|djvu|json|xml|html?|ipynb|cpp|java)$/i;
/** А эти бывают и доменами, поэтому верим им только в имени вложения. */
const doubtfulEndings = /\.(?:zip|mov|py|md|ai|ps|sh|rs|js|ts|pages|numbers|key)$/i;

const bare = (host: string) => host.replace(/^www\./, '').replace(/\.$/, '');

const hostOf = (name: string): string | null => (URL.canParse(`https://${name}`) ? bare(new URL(`https://${name}`).hostname) : null);

/**
 * Настоящий домен ссылки, если её подпись выглядит как другой адрес. `null`: подпись не обманывает или ссылка
 * ведёт на сам кампус.
 * Похожие буквы других алфавитов и невидимые знаки тоже дают несовпадение.
 */
export function hiddenHost(label: string, href: string, { isFile = false } = {}): string | null {
  if (!URL.canParse(href)) return null;
  const real = bare(new URL(href).hostname);
  if (real === bare(new URL(campusOrigin).hostname)) return null;
  const names = label.normalize('NFKC').replace(/\p{Cf}/gu, '').match(hostPattern) ?? [];
  const isFileName = (name: string) => fileEndings.test(name) || (isFile && doubtfulEndings.test(name));
  return names.some((name) => !isFileName(name) && hostOf(name) !== real) ? real : null;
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
