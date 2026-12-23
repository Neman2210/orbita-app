import {
  callWords, closedWords, contestWords, kazakhstanWords, listingWords, pastWords, sportWords,
} from '../classify';
import { findDates, findDeadline } from '../dates';
import { unescapeAttribute } from '../entities';
import { makeEvent, type ContestEvent } from '../event';
import { isEvent, type ParseContext, type Source } from '../source';
import { between, inside, safeUrl, textOf } from '../text';

/** Поисковик ведёт через свою страницу перехода, настоящий адрес лежит в `uddg`. */
function targetOf(href: string): string | null {
  try {
    return safeUrl(new URL(href, 'https://duckduckgo.com').searchParams.get('uddg') || href);
  } catch {
    return null;
  }
}

function parseHit(block: string, { config, season, today }: ParseContext): ContestEvent | null {
  const href = between(block, 'class="result__a" href="', '"');
  const url = href === null ? null : targetOf(unescapeAttribute(href));
  if (!url) return null;
  const host = (/^https?:\/\/([^/?#]+)/i.exec(url)?.[1] ?? '').toLowerCase().replace(/^www\./, '');
  if (config.searchSkipHosts.some((skip) => host === skip || host.endsWith(`.${skip}`))) return null;

  const title = textOf(inside(block, 'class="result__a" href="', '</a>'));
  const about = textOf(inside(block, 'class="result__snippet"', '</a>'));
  const text = `${title}\n${about}`;
  if (!contestWords.test(title) || listingWords.test(title) || sportWords.test(title)) return null;
  if (!callWords.test(text) || pastWords.test(text) || closedWords.test(text)) return null;
  const dates = findDates(text, today);
  const fresh = text.includes(String(season)) || dates.some(({ date }) => date >= today);
  const deadline = findDeadline(text, today, today, dates);
  if (!fresh || (deadline && deadline < today)) return null;
  return makeEvent({
    source: `Поиск: ${host}`,
    title,
    url,
    about,
    geo: kazakhstanWords.test(text + url) ? 'kz' : 'unknown',
    deadline,
    notes: ['найдено поиском, проверь условия'],
  });
}

export const parseSearch = (page: string, context: ParseContext): ContestEvent[] =>
  page
    .split('class="result__title"')
    .slice(1)
    .map((block) => parseHit(block, context))
    .filter(isEvent);

/** Обычный веб-поиск: сайты вузов и всё, чего нет в каталогах. Капчу не проходим: поисковик «не отвечает». */
export const search: Source = {
  title: 'Веб-поиск',
  async run(context) {
    let silent = 0;
    const queries = context.config.searchQueries.map((query) => query.replaceAll('{year}', String(context.season)));
    const pages = await context.each(
      queries,
      2,
      async (query) => {
        const page = await context.form('https://html.duckduckgo.com/html/', { q: query, df: 'm' });
        await context.pause(1000);
        if (page.includes('result__a')) return parseSearch(page, context);
        silent++;
        return [];
      },
      (query) => `«${query}»`,
    );
    const found = pages.flat();
    if (silent && !found.length) throw new Error('поисковик временно не отвечает');
    if (silent) context.partial(`без ответа запросов: ${silent}`);
    return found;
  },
};
