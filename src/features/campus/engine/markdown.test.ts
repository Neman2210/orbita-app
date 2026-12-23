import { describe, expect, it } from 'vitest';
import { parseBody, parseMarkdown, plainText, type Block, type Inline } from './markdown';
import { createRandom, randomInt } from './testing/random';

const text = (value: string, bold = false, href: string | null = null): Inline => ({ text: value, bold, href });
const inline = (source: string) => {
  const [block] = parseMarkdown(source);
  return block && block.type !== 'list' ? block.content : [];
};
const links = (blocks: readonly Block[]) =>
  blocks.flatMap((block) => (block.type === 'list' ? block.items.flatMap(({ content }) => content) : block.content)).flatMap(({ href }) => (href === null ? [] : [href]));

describe('блоки', () => {
  it('абзацы, заголовок, списки, черта', () => {
    const source = '# Встреча #\r\nПервый\r\nвторой\r\n\r\n- раз\r\n  продолжение\r\n  - вложенный\r\n* два\r\n\r\n1. один\r\n2) два\r\n\r\n---\r\nКонец';
    expect(parseMarkdown(source)).toEqual([
      { type: 'heading', content: [text('Встреча')] },
      { type: 'paragraph', content: [text('Первый\nвторой')] },
      { type: 'list', ordered: false, items: [{ depth: 0, content: [text('раз\nпродолжение')] }, { depth: 1, content: [text('вложенный')] }, { depth: 0, content: [text('два')] }] },
      { type: 'list', ordered: true, items: [{ depth: 0, content: [text('один')] }, { depth: 0, content: [text('два')] }] },
      { type: 'paragraph', content: [text('Конец')] },
    ]);
  });

  it('пустая строка между пунктами не рвёт список, а абзац после него отдельный', () => {
    expect(parseMarkdown('- а\n\n- б\n\nтекст').map(({ type }) => type)).toEqual(['list', 'paragraph']);
  });

  it('дефис и число в тексте это не список', () => {
    expect(parseMarkdown('-5 градусов\n2026.год')).toEqual([{ type: 'paragraph', content: [text('-5 градусов\n2026.год')] }]);
  });

  it('пустой текст', () => {
    expect(parseMarkdown('')).toEqual([]);
    expect(parseMarkdown(' \n\n ')).toEqual([]);
  });
});

describe('внутри строки', () => {
  it('жирный, курсив, экранирование', () => {
    expect(inline('до **важно, қызық** после')).toEqual([text('до '), text('важно, қызық', true), text(' после')]);
    expect(inline('слово**жирно**слово')).toEqual([text('слово'), text('жирно', true), text('слово')]);
    expect(inline('__да__ и *курсив* и _тоже_')).toEqual([text('да', true), text(' и курсив и тоже')]);
    expect(inline('**_оба_** \\*нет\\* &amp; &lt;b&gt;')).toEqual([text('оба', true), text(' *нет* & <b>')]);
  });

  it('незакрытые метки и звёздочки в тексте не пропадают', () => {
    for (const source of ['цена ** 5', '**забыл закрыть', '5*3 и 2*4', 'snake_case_name', 'a__b__c', '2 * 3 * 4', 'конец **', '[без адреса]', '[а](', '![', '\\'])
      expect(inline(source), source).toEqual([text(source)]);
  });

  it('ссылки', () => {
    expect(inline('см. [**план** работ](https://example.com/a_(b) "подсказка").')).toEqual([
      text('см. '),
      text('план', true, 'https://example.com/a_(b)'),
      text(' работ', false, 'https://example.com/a_(b)'),
      text('.'),
    ]);
    expect(inline('Адрес https://example.com/x?a=1, дальше')).toEqual([text('Адрес '), text('https://example.com/x?a=1', false, 'https://example.com/x?a=1'), text(', дальше')]);
    expect(inline('<https://example.com>')).toEqual([text('https://example.com', false, 'https://example.com/')]);
    expect(inline('[файл](/api/files/1)')).toEqual([text('файл', false, 'https://campus.example.edu/api/files/1')]);
    expect(inline('![схема](https://example.com/i.png)')).toEqual([text('схема', false, 'https://example.com/i.png')]);
  });
});

it('почта показывается адресом, а не ссылкой', () => {
  expect(inline('**[почта](mailto:sky@example.com?subject=x)**')).toEqual([text('почта (sky@example.com)', true)]);
  expect(inline('[sky@example.com](mailto:sky@example.com), <mailto:a%2Bb@example.com>')).toEqual([text('sky@example.com, a+b@example.com')]);
  expect(inline('[](mailto:sky@example.com) [битый](mailto:%zz)')).toEqual([text('sky@example.com битый (%zz)')]);
});

describe('чужой ввод', () => {
  it('HTML остаётся текстом', () => {
    const source = '<img src=x onerror=alert(1)> <script>alert(1)</script>';
    expect(inline(source)).toEqual([text(source)]);
    expect(inline('раз<br/>два')).toEqual([text('раз\nдва')]);
  });

  it('разрешены только http и https', () => {
    const targets = ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'java\tscript:alert(1)', ' javascript:alert(1)', 'data:text/html,x', 'vbscript:x', 'file:///c:/x', '//evil.example', '/\\evil.example', 'tg://x', '&#106;avascript:alert(1)', 'https://'];
    for (const target of targets) {
      const blocks = parseMarkdown(`[ссылка](${target}) <${target}>`);
      expect(links(blocks), target).toEqual([]);
      expect(plainText(blocks), target).toContain('ссылка');
    }
  });

  it('случайный текст: ни исключений, ни опасных ссылок', () => {
    const random = createRandom(11);
    const pieces = ['**', '__', '*', '_', '[', '](', ')', '!', '<', '>', 'https://e.com/', 'javascript:x', 'mailto:a@b', '\n', '\n\n', '- ', '1. ', '# ', '\\', '&lt;', 'слово', ' ', '(', '😀', '<br>'];
    for (let run = 0; run < 2000; run += 1) {
      const source = Array.from({ length: 25 }, () => pieces[randomInt(random, 0, pieces.length - 1)]).join('');
      const blocks = parseMarkdown(source);
      for (const href of links(blocks)) expect(href, source).toMatch(/^https?:\/\//);
    }
  });

  it('длинный враждебный текст разбирается быстро', () => {
    for (const piece of ['[', '[](', '**a', '<', '![a](', '\\', '__ ', 'h', '- ', '*a ', '> ', '#', ' ']) {
      const started = performance.now();
      parseMarkdown(piece.repeat(200_000 / piece.length));
      expect(performance.now() - started, piece).toBeLessThan(1500);
    }
  });
});

it('незнакомый формат показывается как обычный текст', () => {
  expect(parseBody('**а** <b>\n\nвторой', 'HTML')).toEqual([
    { type: 'paragraph', content: [text('**а** <b>')] },
    { type: 'paragraph', content: [text('второй')] },
  ]);
  expect(parseBody('**а**', 'markdown')).toEqual([{ type: 'paragraph', content: [text('а', true)] }]);
});

it('заголовок: решётки и пробелы по краям', () => {
  const titles = { '## а ##': 'а', '# C#': 'C#', '# #': '#', '#   а \t ': 'а', '# а ## #': 'а ##', '   ###### а #': 'а' };
  for (const [source, title] of Object.entries(titles)) expect(parseMarkdown(source), source).toEqual([{ type: 'heading', content: [text(title)] }]);
  for (const source of ['#а', '####### а', '#']) expect(parseMarkdown(source)[0]?.type, source).toBe('paragraph');
});

it('длинные повторы в любой строке разбираются за линейное время', () => {
  const long = 49_000;
  const starts = ['# a', '# ', '- ', '1. ', '---', '> ', '[а](x', '[а](https://e.com/', 'https://e.com/', '<https://e.com/', '**', ''];
  const fills = [' ', '\t', '#', ' #', '-', '- ', '.', ')', '(', '*', '"', ' "', '\u2028', '&', '_ '];
  const ends = ['b', '\u2028', ')'];
  for (const start of starts)
    for (const fill of fills)
      for (const end of ends) {
        const started = performance.now();
        parseMarkdown(start + fill.repeat(long / fill.length) + end);
        // Обычно до 50 мс. Прежнее выражение тратило больше двух секунд уже на первом наборе.
        expect(performance.now() - started, JSON.stringify([start, fill, end])).toBeLessThan(1500);
      }
}, 120_000);
