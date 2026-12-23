import { unescapeHtml } from './entities';

/**
 * Разбор разметки без DOMParser: его нет в Web Worker. Всё за один проход: ни одна функция не ищет
 * с начала повторно, поэтому незакрытые теги в испорченной странице не дают квадратичного времени.
 */

const opaque = /^<(script|style|svg)(?!\w)/i;
const lineBreak = /^<(?:br\s*\/?|\/(?:p|div|li|h\d|tr))>$/i;

/** Убирает теги, комментарии, скрипты и картинки. `onTag` решает, что останется на месте тега. */
function withoutTags(markup: string, onTag: (tag: string) => string): string {
  let out = '';
  let from = 0;
  const missing = new Set<string>();
  const find = (needle: RegExp, at: number) => {
    if (missing.has(needle.source)) return -1;
    needle.lastIndex = at;
    const end = needle.exec(markup) ? needle.lastIndex : -1;
    if (end < 0) missing.add(needle.source);
    return end;
  };
  for (let at = markup.indexOf('<'); at >= 0; at = markup.indexOf('<', from)) {
    // «< 5» и «<3» это текст, а не тег.
    if (!/[a-z!/?]/i.test(markup[at + 1] ?? '')) {
      out += markup.slice(from, at + 1);
      from = at + 1;
      continue;
    }
    out += markup.slice(from, at);
    if (markup.startsWith('<!--', at)) {
      const end = find(/-->/g, at + 4);
      if (end < 0) return out;
      from = end;
      continue;
    }
    const block = opaque.exec(markup.slice(at, at + 12))?.[1]?.toLowerCase();
    if (block) {
      const end = find(new RegExp(`</${block}>`, 'gi'), at);
      out += ' ';
      if (end < 0) return out;
      from = end;
      continue;
    }
    const close = markup.indexOf('>', at);
    if (close < 0) return out + markup.slice(at);
    out += onTag(markup.slice(at, Math.min(close + 1, at + 64)));
    from = close + 1;
  }
  return out + markup.slice(from);
}

/** HTML в текст, переносы строк сохраняются. */
export function textOf(markup: string | null | undefined): string {
  if (!markup) return '';
  const text = unescapeHtml(withoutTags(markup, (tag) => (lineBreak.test(tag) ? '\n' : ''))).replaceAll('\xa0', ' ');
  return text
    .split('\n')
    .map((line) => line.trim().replace(/[ \t]+/g, ' '))
    .filter(Boolean)
    .join('\n');
}

/** Непустые куски текста между тегами, каждый в одну строку. */
export const textParts = (markup: string): string[] =>
  withoutTags(markup, () => '\n')
    .split('\n')
    .map((part) => oneLine(unescapeHtml(part)))
    .filter(Boolean);

/** Кусок между двумя метками или `null`. */
export function between(text: string, open: string, close: string, from = 0): string | null {
  const start = text.indexOf(open, from);
  if (start < 0) return null;
  const end = text.indexOf(close, start + open.length);
  return end < 0 ? null : text.slice(start + open.length, end);
}

/** Содержимое элемента: от конца открывающего тега, где встретилось `mark`, до `close`. */
export function inside(text: string, mark: string, close: string): string | null {
  const start = text.indexOf(mark);
  const open = start < 0 ? -1 : text.indexOf('>', start + mark.length);
  const end = open < 0 ? -1 : text.indexOf(close, open + 1);
  return end < 0 ? null : text.slice(open + 1, end);
}

/** Убирает знаки `chars` с обоих концов. Шаблон `[…]+$` на длинной строке из таких знаков квадратичен. */
export function trimChars(text: string, chars: string): string {
  let from = 0;
  let to = text.length;
  while (from < to && chars.includes(text.charAt(from))) from++;
  while (to > from && chars.includes(text.charAt(to - 1))) to--;
  return text.slice(from, to);
}

/** Первые `count` символов. Эмодзи считается одним и не режется пополам. */
export function head(text: string, count: number): string {
  if (text.length <= count) return text;
  return Array.from(text.slice(0, count * 2)).slice(0, count).join('');
}

/** Длина куска в символах, а не в половинках эмодзи. */
export const lengthBetween = (text: string, from: number, to: number): number => {
  let length = Math.max(0, to - from);
  for (let at = from; at < to; at++) {
    const code = text.charCodeAt(at);
    if (code >= 0xd800 && code < 0xdc00) length--;
  }
  return length;
};

export function oneLine(text: string, limit = 0): string {
  const line = text.replace(/\s+/g, ' ').trim();
  if (!limit || line.length <= limit) return line;
  const cut = head(line, limit);
  if (cut === line) return line;
  const space = cut.lastIndexOf(' ');
  return `${space < 0 ? cut : cut.slice(0, space)}…`;
}

/** Управляющие знаки и переключатели направления письма: ими можно подделать вид ссылки или названия. */
// eslint-disable-next-line no-control-regex
const invisible = /[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g;

/** Эти имена в обычном тексте не встречаются. Остальные бывают и словами: `<math olympiad 2027>`. */
const activeTags = new Set(['script', 'style', 'iframe', 'embed', 'svg', 'img', 'meta', 'textarea']);
const textTags = new Set(
  (
    'a abbr address article aside audio b base blockquote body br button center code dd del div dl dt em fieldset figure font footer form h1 h2 h3 h4 ' +
    'h5 h6 head header hr html i input ins label legend li link main mark marquee math nav object ol option p picture pre q s section ' +
    'select small source span strong sub sup table tbody td template th thead title tr tt u ul video wbr'
  ).split(' '),
);

/** Тег HTML, а не слова в угловых скобках вроде `<k-12 2027>`. */
function isTag(name: string, rest: string): boolean {
  const tag = name.toLowerCase();
  return activeTags.has(tag) || (textTags.has(tag) && (rest.includes('=') || /^\s*\/?$/.test(rest)));
}

/** Текст для показа: без тегов, даже если их прислали дважды закодированными. */
export const plain = (text: string): string =>
  text
    .replace(invisible, ' ')
    .replace(/<!--|<\/?([a-z][a-z\d]*)(?![a-z\d-])([^<>]{0,2000})>/gi, (found, name?: string, rest?: string) =>
      name === undefined || isTag(name, rest ?? '') ? ' ' : found,
    );

/** Адрес, который можно показать ссылкой: только http и https, без логина внутри. */
export function safeUrl(value: string | null | undefined): string | null {
  const raw = (value ?? '').trim();
  if (!raw || raw.length > 2048 || !/^https?:\/\//i.test(raw)) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.username || url.password || !url.hostname) return null;
  // Пробел, кавычка или скобка в адресе остаются закодированными.
  return /^[^\s"'<>\\^`{|}\p{Cc}\p{Cf}]+$/u.test(raw) ? raw : url.href;
}
