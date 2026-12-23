import { safeUrl } from './fields';

/**
 * Небольшое подмножество Markdown для чужих текстов: абзацы, списки, жирный, ссылки. Результат это
 * данные, а не HTML: теги из текста остаются обычными буквами, рисует их React.
 */

export type Inline = { text: string; bold: boolean; href: string | null };

export type Block =
  | { type: 'paragraph'; content: Inline[] }
  | { type: 'heading'; content: Inline[] }
  | { type: 'list'; ordered: boolean; items: { depth: number; content: Inline[] }[] };

const maxLength = 50_000;
/** Длиннее подписей и адресов не бывает, а поиск закрывающей скобки остаётся быстрым. */
const maxLabel = 500;
const maxUrl = 2000;

const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", nbsp: '\u00a0' };
const decodeEntities = (text: string) =>
  text.replace(/&(amp|lt|gt|quot|apos|#39|nbsp);/g, (whole, name: string) => entities[name] ?? whole);

/** Адрес из `mailto:` без темы письма. Приложение почту не открывает, поэтому адрес показывается текстом. */
function mailAddress(url: string): string | null {
  const address = /^\s*mailto:([^?\s]+)/i.exec(url)?.[1];
  if (address === undefined) return null;
  try {
    return decodeURIComponent(address);
  } catch {
    return address;
  }
}

const isWord = (char: string | undefined) => char !== undefined && /[\p{L}\d]/u.test(char);

interface Style {
  bold: boolean;
  href: string | null;
}

function parseInline(source: string, style: Style = { bold: false, href: null }): Inline[] {
  const result: Inline[] = [];
  let bold = style.bold;
  let plain = '';
  const push = (text: string, href = style.href, strong = bold) => {
    if (text === '') return;
    const last = result.at(-1);
    if (last?.bold === strong && last.href === href) last.text += text;
    else result.push({ text, bold: strong, href });
  };
  const flush = () => {
    push(decodeEntities(plain));
    plain = '';
  };
  // Открытые метки и те, для которых закрывающей уже не нашлось: повторять поиск незачем.
  const open = new Set<string>();
  const unclosed = new Set<string>();
  const closesLater = (mark: string, from: number) => {
    if (unclosed.has(mark)) return false;
    if (source.includes(mark, from)) return true;
    unclosed.add(mark);
    return false;
  };

  for (let position = 0; position < source.length; ) {
    const char = source[position] ?? '';
    const rest = source.slice(position, position + 12);

    if (char === '\\' && /^[\\`*_{}[\]()#+\-.!<>~|]/.test(rest.slice(1))) {
      // Экранированный символ не участвует в разметке, но `&` рядом с ним остаётся как был.
      plain += rest[1] ?? '';
      position += 2;
      continue;
    }

    const mark = /^(?:\*\*|__|\*|_)/.exec(rest)?.[0];
    if (mark !== undefined) {
      const after = source[position + mark.length];
      // Внутри слова метка это буква: `snake_case`, `5*3`. Только `**` ставят и вплотную.
      const isEdge = (neighbour: string | undefined) => mark === '**' || !isWord(neighbour);
      const closes = open.has(mark) && isEdge(after);
      const opens =
        !open.has(mark) &&
        after !== undefined &&
        !/\s/.test(after) &&
        isEdge(source[position - 1]) &&
        closesLater(mark, position + mark.length + 1);
      if (closes) open.delete(mark);
      else if (opens) open.add(mark);
      else plain += mark;
      const next = style.bold || open.has('**') || open.has('__');
      if (next !== bold) {
        flush();
        bold = next;
      }
      position += mark.length;
      continue;
    }

    const isImage = char === '!' && rest[1] === '[';
    if ((char === '[' || isImage) && style.href === null) {
      const start = position + (isImage ? 2 : 1);
      const middle = source.slice(start, start + maxLabel).indexOf('](');
      if (middle !== -1) {
        const label = source.slice(start, start + middle);
        const urlStart = start + middle + 2;
        const target = readTarget(source.slice(urlStart, urlStart + maxUrl));
        if (target && !label.includes('\n\n')) {
          flush();
          const href = safeUrl(target.url);
          const address = mailAddress(target.url);
          // Опасная ссылка превращается в обычный текст подписи. Картинки не загружаются, остаётся ссылка.
          const content = parseInline(label, { bold, href });
          if (content.length > 0) content.forEach((item) => push(item.text, item.href, item.bold));
          else if (href !== null) push(href, href);
          if (address !== null) {
            const shown = content.map((item) => item.text).join('');
            if (!shown.includes(address)) push(shown === '' ? address : ` (${address})`);
          }
          position = urlStart + target.length;
          continue;
        }
      }
    }

    if (char === '<' && style.href === null) {
      const lineBreak = /^<br\s*\/?>/i.exec(rest)?.[0];
      if (lineBreak !== undefined) {
        plain += '\n';
        position += lineBreak.length;
        continue;
      }
      const auto = /^<((?:https?:\/\/|mailto:)[^\s<>]+)>/i.exec(source.slice(position, position + maxUrl));
      const target = auto?.[1] ?? '';
      const href = safeUrl(target);
      const address = mailAddress(target);
      if (auto && (href !== null || address !== null)) {
        flush();
        push(address ?? target, href);
        position += auto[0].length;
        continue;
      }
    }

    if ((char === 'h' || char === 'H') && style.href === null && !isWord(source[position - 1]) && /^https?:\/\//i.test(rest)) {
      const found = /^https?:\/\/[^\s<>[\]"*]+/i.exec(source.slice(position, position + maxUrl))?.[0] ?? '';
      // Точка и скобка в конце принадлежат предложению, а не адресу.
      const url = trimEndOf(found, found.includes('(') ? ".,;:!?'" : ".,;:!?')");
      const href = safeUrl(url);
      if (href !== null) {
        flush();
        push(url, href);
        position += url.length;
        continue;
      }
    }

    plain += char;
    position += 1;
  }
  flush();
  return result;
}

/** Убирает с конца знаки из набора. Регулярное выражение с `+$` на длинных повторах работает квадратично. */
function trimEndOf(text: string, chars: string): string {
  let end = text.length;
  while (end > 0 && chars.includes(text[end - 1] ?? '')) end -= 1;
  return text.slice(0, end);
}

/** Всё до подсказки: первой кавычки, перед которой стоит пробел. */
function withoutHint(text: string): string {
  const quote = /\s["']/.exec(text);
  return quote ? text.slice(0, quote.index).trimEnd() : text;
}

/** Адрес из `(адрес "подсказка")`: учитывает скобки внутри. `length` вместе с закрывающей скобкой. */
function readTarget(source: string): { url: string; length: number } | null {
  let depth = 0;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    // Глубже скобок в адресах не бывает, а повторы `[](` иначе просматривались бы заново каждый раз.
    if (char === '\n' || depth > 5) return null;
    if (char === '(') depth += 1;
    if (char === ')') {
      if (depth > 0) depth -= 1;
      else return { url: withoutHint(source.slice(0, index).trim()).replace(/^<(.*)>$/, '$1'), length: index + 1 };
    }
  }
  return null;
}

const listItem = /^([ \t]*)(?:([-*+•])|(\d{1,9})[.)])[ \t]+(\S.*)$/;
const headingStart = /^ {0,3}#{1,6}[ \t]+/;
const rule = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;

/** Текст заголовка без решёток по краям. `null`: это не заголовок. */
function readHeading(line: string): string | null {
  const start = headingStart.exec(line)?.[0].length;
  if (start === undefined) return null;
  const text = trimEndOf(line.slice(start), ' \t');
  const bare = trimEndOf(text, '#');
  // Решётки в конце это разметка, только если перед ними пробел: `C#` остаётся как есть.
  return bare !== text && /[ \t]$/.test(bare.slice(-1)) ? trimEndOf(bare, ' \t') : text;
}

export function parseMarkdown(source: string): Block[] {
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let list: { ordered: boolean; items: { depth: number; lines: string[] }[] } | null = null;

  const closeParagraph = () => {
    const content = parseInline(paragraph.join('\n').trim());
    if (content.length > 0) blocks.push({ type: 'paragraph', content });
    paragraph = [];
  };
  const closeList = () => {
    const items = list?.items.map(({ depth, lines }) => ({ depth, content: parseInline(lines.join('\n')) })) ?? [];
    if (list && items.length > 0) blocks.push({ type: 'list', ordered: list.ordered, items });
    list = null;
  };
  const closeAll = () => {
    closeParagraph();
    closeList();
  };

  let afterBlank = false;
  for (const line of source.slice(0, maxLength).replace(/\r\n?/g, '\n').split('\n')) {
    if (line.trim() === '') {
      closeParagraph();
      afterBlank = true;
      continue;
    }
    const wasBlank = afterBlank;
    afterBlank = false;

    if (rule.test(line)) {
      closeAll();
      continue;
    }
    const title = readHeading(line);
    if (title !== null) {
      closeAll();
      const content = parseInline(title);
      if (content.length > 0) blocks.push({ type: 'heading', content });
      continue;
    }
    const item = listItem.exec(line);
    if (item) {
      closeParagraph();
      const [, indent = '', bullet, , text = ''] = item;
      const depth = Math.min(3, Math.floor(indent.replaceAll('\t', '  ').length / 2));
      const ordered = bullet === undefined;
      if (list && depth === 0 && list.ordered !== ordered) closeList();
      list ??= { ordered, items: [] };
      list.items.push({ depth, lines: [text.trim()] });
      continue;
    }
    // Строка сразу после пункта продолжает его, а после пустой строки только с отступом.
    if (list && (!wasBlank || /^\s{2,}/.test(line))) {
      list.items.at(-1)?.lines.push(line.trim());
      continue;
    }
    closeList();
    paragraph.push(line.replace(/^ {0,3}>[ \t]?/, '').trim());
  }
  closeAll();
  return blocks;
}

/** Текст объявления в том формате, который назвал сайт. Незнакомый формат показывается как обычный текст. */
export function parseBody(body: string, format: string | null): Block[] {
  if (format === null || format.toUpperCase() === 'MARKDOWN') return parseMarkdown(body);
  return body
    .slice(0, maxLength)
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .map((text) => text.trim())
    .filter(Boolean)
    .map((text) => ({ type: 'paragraph', content: [{ text, bold: false, href: null }] }));
}

/** Одна строка для списка и виджета. */
export const plainText = (blocks: readonly Block[]): string =>
  blocks
    .flatMap((block) => (block.type === 'list' ? block.items.map(({ content }) => content) : [block.content]))
    .map((content) => content.map(({ text }) => text).join(''))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
