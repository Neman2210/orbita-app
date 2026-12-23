import { describe, expect, it } from 'vitest';
import { ageNote, audienceOf, classify, kazakhstanWords } from './classify';
import { unescapeAttribute, unescapeHtml } from './entities';
import { makeEvent } from './event';
import { pattern } from './pattern';
import { head, oneLine, plain, safeUrl, textOf, textParts } from './text';
import { rssItems } from './xml';

describe('pattern', () => {
  it('границы слов понимают кириллицу и казахские буквы', () => {
    const word = pattern(String.raw`\bкод\b`);
    expect(word.test('чистый КОД.')).toBe(true);
    expect(word.test('кодекс')).toBe(false);
    expect(word.test('қкод')).toBe(false);
    expect(pattern(String.raw`^\w+$`).test('қазақ_2027')).toBe(true);
    expect(pattern(String.raw`^\W+$`).test('· — 🔥')).toBe(true);
    for (const letters of ['𝗛𝗮𝗰𝗸', 'Ⅷ', '①', '½', 'ＡＢ１', 'ﬁ']) {
      expect(pattern(String.raw`^\w+$`).test(letters), letters).toBe(true);
    }
    for (const marks of ['№', '™', '🔥', '→', '★', '₸', '\u200d', ' ']) {
      expect(pattern(String.raw`^\W+$`).test(marks), marks).toBe(true);
    }
    expect(pattern(String.raw`^[^\w«]+`).exec('▞ «Имя»')?.[0]).toBe('▞ ');
  });
});

describe('классификация', () => {
  it.each([
    ['HackAlem AI', 'Хакатон'],
    ['Decentrathon 7.0', 'Хакатон'],
    ['Brackeys Game Jam', 'Геймджем'],
    ['Pizza Pitch', 'Питч / стартап'],
    ['Республиканская олимпиада', 'Олимпиада'],
    ['New Year CTF', 'CTF'],
    ['Балаларға арналған байқау', 'Конкурс'],
  ])('%s: %s', (text, want) => {
    expect(classify(text, '')).toBe(want);
  });

  it('Казахстан узнаётся только целым словом', () => {
    expect(kazakhstanWords.test('финал в Астане')).toBe(true);
    for (const text of ['для семей', 'перестанет', 'Каменск-Уральск']) expect(kazakhstanWords.test(text)).toBe(false);
  });

  it('возраст', () => {
    expect(ageNote('Строго 21+')).toBe('21+');
    expect(ageNote('участникам от 18 лет')).toBe('18+');
    expect(ageNote('призы $10,000+ и 500+ участников')).toBeNull();
  });

  it('для кого', () => {
    expect(audienceOf('Школьники 9 класса и студенты')).toEqual(['школьники', 'студенты']);
    expect(audienceOf('Women-only hackathon')).toEqual(['девушки']);
  });
});

describe('текст из разметки', () => {
  it('сохраняет строки и убирает остальное', () => {
    expect(textOf('<p>Один&nbsp;&amp; два<br/>три</p><script>alert("<p>")</script>  <b>че</b>тыре')).toBe(
      'Один & два\nтри\nчетыре',
    );
    expect(textOf('до <!-- <p>скрыто</p> > --> после')).toBe('до после');
    expect(textOf('я <3 код и 5 < 7')).toBe('я <3 код и 5 < 7');
    expect(textOf(null)).toBe('');
  });

  it('незакрытое не попадает в текст', () => {
    expect(textOf('а<script>evil()')).toBe('а');
    expect(textOf('а<!-- б')).toBe('а');
  });

  it('части между тегами', () => {
    expect(textParts('<b>Имя</b><span> Онлайн </span><i></i>')).toEqual(['Имя', 'Онлайн']);
  });

  it('сущности', () => {
    expect(unescapeHtml('&laquo;&#1040;&#x42;&raquo; &hellip; &#150; &unknown; &copy2026 &amp;lt;')).toBe(
      '«АB» … – &unknown; ©2026 &lt;',
    );
    expect(unescapeAttribute('?a=1&copy=2&amp;b=3')).toBe('?a=1&copy=2&b=3');
    expect(unescapeHtml('&#0;&#xD800;&#99999999;')).toBe('\ufffd\ufffd\ufffd');
  });

  it('обрезает по слову и не режет эмодзи', () => {
    expect(oneLine('  раз \n два   три ', 7)).toBe('раз…');
    expect(oneLine('раз два')).toBe('раз два');
    expect(head('🔥🔥🔥', 2)).toBe('🔥🔥');
  });
});

describe('чужие данные', () => {
  it.each([
    'javascript:alert(1)', 'data:text/html,x', '//evil.example', 'ftp://a.example', 'https://', 'https://bank.example@evil.example',
    '', null, `https://a.example/${'x'.repeat(3000)}`,
  ])('ссылка %s отклоняется', (url) => {
    expect(safeUrl(url)).toBeNull();
  });

  it('обычная ссылка не меняется, опасные знаки кодируются', () => {
    expect(safeUrl(' https://a.example/x?q=1 ')).toBe('https://a.example/x?q=1');
    expect(safeUrl('https://a.example/"><b>')).not.toMatch(/[<>"]/);
  });

  it('в событие не попадают разметка и скрытые знаки', () => {
    const event = makeEvent({
      source: 'x',
      title: '&lt;img src=x onerror=alert(1)&gt;Хакатон \u202eзапутан',
      url: 'https://a.example',
      link: 'javascript:alert(1)',
      about: 'текст <script>alert(1)</script>',
      place: '<b>Алматы</b>',
      notes: ['<i>этап</i>'],
    });
    expect(event).toMatchObject({ title: 'Хакатон запутан', link: null, place: 'Алматы', notes: ['этап'] });
    expect(JSON.stringify(event)).not.toMatch(/[<>]/);
    expect(plain('<<b>script>')).not.toMatch(/<\w/);
  });

  it('слова в угловых скобках остаются', () => {
    for (const text of ['<k-12 всероссийский конкурс 2027>', '<b 2027>', '<math olympiad>', 'if a <b and c> d']) expect(plain(text)).toBe(text);
    for (const text of ['<b>', '</p>', '<br/>', '<a href="x">', '<script defer>', '<IMG src=x onerror=alert(1)>', '<!--', '<wbr>', '<dl>', '<marquee loop="1">']) {
      expect(plain(text), text).toBe(' ');
    }
  });

  it('событие без названия или ссылки не создаётся', () => {
    expect(makeEvent({ source: 'x', title: ' ', url: 'https://a.example' })).toBeNull();
    expect(makeEvent({ source: 'x', title: 'Хакатон', url: 'mailto:a@b.example' })).toBeNull();
  });
});

describe('RSS', () => {
  const wrap = (items: string) => `<?xml version="1.0"?><rss version="2.0"><channel><title>Лента</title>${items}</channel></rss>`;

  it('читает CDATA, сущности и вложенные элементы', () => {
    const [item, ...rest] = rssItems(
      wrap(
        '<item><title>A &amp; B</title><media x="a>b"/><image><title>чужое</title></image>' +
          '<content:encoded><![CDATA[<p>до 5 января</p>]]></content:encoded></item>',
      ),
    );
    expect(rest).toEqual([]);
    expect(item?.get('title')).toBe('A & B');
    expect(item?.get('content:encoded')).toBe('<p>до 5 января</p>');
  });

  it.each([
    '<!DOCTYPE x [<!ENTITY a "b">]><rss/>', wrap('<item><title>x</item>'), '<html><body>Ошибка</body></html>', '', 'текст',
    wrap('<item><![CDATA[').slice(0, -20),
  ])('отклоняет %s', (xml) => {
    expect(() => rssItems(xml)).toThrow();
  });
});
