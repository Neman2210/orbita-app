import { Mark, mergeAttributes, type Extensions } from '@tiptap/core';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { Placeholder } from '@tiptap/extensions';
import { StarterKit } from '@tiptap/starter-kit';
import { swatchNames, type SwatchName } from '@/data';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    swatches: {
      /** `null` снимает цвет. */
      setSwatch: (mark: 'textColor' | 'highlight', color: SwatchName | null) => ReturnType;
    };
  }
}

export const isSwatch = (value: unknown): value is SwatchName => (swatchNames as readonly unknown[]).includes(value);

/**
 * Цвет хранится именем из палитры, а не значением: он следует за темой, а чужой цвет из буфера
 * или испорченной записи в стиль не попадает.
 */
const swatchMark = (name: 'textColor' | 'highlight', tag: 'span' | 'mark') =>
  Mark.create({
    name,
    addAttributes: () => ({
      color: {
        default: null,
        parseHTML: (element: HTMLElement) => element.getAttribute('data-color'),
        renderHTML: ({ color }: Record<string, unknown>) =>
          isSwatch(color) ? { 'data-color': color, style: `--mark: var(--swatch-${color})` } : {},
      },
    }),
    parseHTML: () => [
      {
        tag: `${tag}[data-color]`,
        getAttrs: (element: HTMLElement) => (isSwatch(element.getAttribute('data-color')) ? null : false),
      },
    ],
    renderHTML: ({ HTMLAttributes }) => [tag, mergeAttributes(HTMLAttributes, { 'data-mark': name }), 0],
  });

const TextColor = swatchMark('textColor', 'span');
const Highlight = swatchMark('highlight', 'mark').extend({
  addCommands: () => ({
    setSwatch:
      (mark, color) =>
      ({ chain }) =>
        color ? chain().setMark(mark, { color }).run() : chain().unsetMark(mark).run(),
  }),
});

/** Полный адрес, который можно открыть: только http и https. */
export function safeUrl(href: unknown): string | null {
  if (typeof href !== 'string') return null;
  try {
    const url = new URL(href);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

/** Набранное без схемы (`example.edu`) получает https. Чужая схема, даже с пробелами внутри, не проходит. */
export const isAllowedLink = (href: string): boolean =>
  safeUrl(href) !== null || (/^[^\s:/?#]+\.[^\s:/?#]+([:/?#]\S*)?$/.test(href) && safeUrl(`https://${href}`) !== null);

export const extensions: Extensions = [
  StarterKit.configure({
    // У страницы уже есть h1, поэтому заголовки записи начинаются со второго уровня.
    heading: { levels: [2, 3] },
    link: { openOnClick: false, defaultProtocol: 'https', isAllowedUri: isAllowedLink },
    blockquote: false,
    code: false,
    codeBlock: false,
    horizontalRule: false,
    // Дописывал бы пустую строку сам: запись «менялась» бы от одного открытия.
    trailingNode: false,
    dropcursor: { color: 'var(--accent)', width: 2 },
  }),
  TaskList,
  TaskItem.configure({
    nested: true,
    a11y: { checkboxLabel: (node) => `Выполнено: ${node.firstChild?.textContent || 'пустой пункт'}` },
  }),
  TextColor,
  Highlight,
  Placeholder.configure({ placeholder: 'Начни писать' }),
];

const dropped = 'script, style, iframe, object, embed, form, input, button, select, textarea, svg, math, link, meta, base, template';

/**
 * Чужой HTML перед вставкой. Схема редактора и так пропускает только знакомое, здесь остальное:
 * содержимое служебных тегов не становится текстом, ссылки остаются только открытые, заголовки сводятся к двум уровням.
 */
export function cleanPastedHtml(html: string): string {
  // Документ без окна: скрипты в нём не выполняются, картинки не загружаются.
  const { body } = new DOMParser().parseFromString(html, 'text/html');
  // Чек-листы самой «Орбиты» держат отметку в data-checked, поле ввода им не нужно.
  body.querySelectorAll(dropped).forEach((element) => element.remove());
  for (const link of body.querySelectorAll('a')) {
    const url = safeUrl(link.getAttribute('href'));
    if (url) link.setAttribute('href', url);
    else link.replaceWith(...link.childNodes);
  }
  // `start=""` и `start="abc"` Tiptap превратил бы в NaN.
  for (const list of body.querySelectorAll('ol[start]')) {
    if (Number.isNaN(parseInt(list.getAttribute('start') ?? '', 10))) list.removeAttribute('start');
  }
  for (const heading of body.querySelectorAll('h1, h4, h5, h6')) {
    const level = document.createElement(heading.tagName === 'H1' ? 'h2' : 'h3');
    level.append(...heading.childNodes);
    heading.replaceWith(level);
  }
  return body.innerHTML;
}
