// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { merge, prizeUsd } from './assemble';
import * as words from './classify';
import { defaultConfig } from './config';
import { findDates, findDeadline } from './dates';
import { makeEvent, type ContestEvent } from './event';
import { sourceNames, sources, type SourceName } from './sources';
import type { ParseContext } from './source';
import { parseDrivenData } from './sources/drivendata';
import { parseFeed } from './sources/feeds';
import { parseMlh } from './sources/mlh';
import { parseOlymphack } from './sources/olymphack';
import { parseSearch } from './sources/search';
import { parseStavleak } from './sources/stavleak';
import { parseTelegram } from './sources/telegram';
import { oneLine, plain, textOf } from './text';

const context: ParseContext = { config: defaultConfig, today: '2026-12-23', season: 2027 };
const size = 200_000;
const fill = (piece: string) => piece.repeat(Math.ceil(size / piece.length));

/** Квадратичный шаблон на 200 тысячах знаков работал бы минуты, линейному хватает долей секунды. */
const hostile = [
  ...['a', 'я', ' ', '\n', '\r', '\u2003', '1', '1 ', '1 января', '1 may ', 'jan ', '- ', '/ · ', ' · ', 'А · '],
  ...['срок', 'submi', 'заяв', 'январ', 'граждан', 'набор ', 'hack', '18', 'от 18 ', 'получили ', 'deadline ', 'до '],
  ...['<', '<a ', '<a href="', '<script', '<svg ', '<!--', '<br ', '</', '&', '&#', '&amp', '"', "'", String.raw`\'`],
  ...['-', '—', '/', '.', ',', '5 ,', '0'],
  ...['𝗛', 'Ⅷ', '𝗛 '],
  ...['📅', '📍 ', 'href="https://', 'hackathon_kz', '\ud83d'],
].map(fill);

const sample = { ...makeEvent({ source: 'x', title: 'Хакатон', url: 'https://a.example' }) } as ContestEvent;

const parsers: Record<string, (text: string) => unknown> = {
  текст: (text) => [textOf(text), oneLine(text, 280), plain(text)],
  даты: (text) => [findDates(text, context.today), findDeadline(text, context.today, context.today)],
  слова: (text) => Object.values(words).map((word) => (word instanceof RegExp ? word.test(text) : word(text))),
  событие: (text) => makeEvent({ source: 'x', title: text, url: 'https://a.example', about: text, prize: text }),
  telegram: (text) =>
    parseTelegram(
      `tgme_widget_message_wrap data-post="c/1" js-message_text">Хакатон, регистрация до 5 января\n${text}</div><time datetime="2026-12-20"`,
      'c',
      context,
    ),
  'приз telegram': (text) =>
    parseTelegram(
      `tgme_widget_message_wrap data-post="c/1" js-message_text">Хакатон, регистрация до 5 января\n` +
        `Призовой фонд: 5 ${text}x</div><time datetime="2026-12-20"`,
      'c',
      context,
    ),
  'приз и адрес': (text) => [
    prizeUsd(`$5${text}x`),
    merge([{ ...sample, url: `https://a.example/${text}x` }]),
  ],
  stavleak: (text) => parseStavleak(`${text}<a href="https://a.example">data-card-title="true">${text}`, 'kz', context),
  olymphack: (text) =>
    parseOlymphack(`olympiads: [\n  { slug: 'x', title: '${text}', stages: [{ name: 'a' ${text}\n  schools: [`, context),
  лента: (text) => {
    try {
      return parseFeed(`<rss><channel><item><title>Конкурс</title><link>https://a.example</link><description>${text}`, { name: 'x', notes: [] }, context);
    } catch {
      return null;
    }
  },
  поиск: (text) => parseSearch(`class="result__title" class="result__a" href="https://a.example">Конкурс 2027 ${text}</a>${text}`, context),
  mlh: (text) => parseMlh(`itemType="https://schema.org/Event"${text}<h4${text}`),
  drivendata: (text) => parseDrivenData(`data-start_date=data-status_active="1"panel-competition-title">${text}`),
};

// «Ⅷ» после разбора в четыре раза длиннее, и на занятом ПК это до 1,6 с. Рост при этом линейный (50, 100, 200 тысяч: 125, 235, 484 мс).
const limit = 4_000_000;

/** Время процессора, мкс. На занятом компьютере один замер бывает втрое больше, а квадратичный шаблон медленный всегда. */
function cost(run: () => void): number {
  let best = Infinity;
  for (let attempt = 0; attempt < 3 && best > limit; attempt++) {
    const cpu = process.cpuUsage();
    run();
    best = Math.min(best, process.cpuUsage(cpu).user);
  }
  return best;
}

describe('длинные враждебные строки', () => {
  it.each(Object.entries(parsers))('%s', { timeout: 60_000 }, (_name, parse) => {
    const slow: string[] = [];
    for (const text of hostile) {
      const user = cost(() => parse(text));
      if (user > limit) slow.push(`${JSON.stringify(text.slice(0, 12))}: ${Math.round(user / 1000)} мс`);
    }
    expect(slow).toEqual([]);
  });

  it('много маркеров подряд', () => {
    const marks = ['tgme_widget_message_wrap', 'data-card-title="true"', 'class="result__title"class="result__a" href="', 'data-start_date=', '<item>'];
    for (const text of marks.map(fill)) {
      const user = cost(() => {
        parseTelegram(text, 'c', context);
        parseStavleak(text, 'any', context);
        parseSearch(text, context);
        parseDrivenData(text);
        expect(() => parseFeed(text, { name: 'x', notes: [] }, context)).toThrow();
      });
      expect(user).toBeLessThan(limit);
    }
  });
});

it('у каждого источника есть подпись', () => {
  expect(sourceNames.map((name: SourceName) => sources[name].title).every(Boolean)).toBe(true);
});
