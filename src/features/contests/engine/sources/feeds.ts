import type { IsoDate } from '@/lib/date';
import { closedWords, contestWords, kazakhstanWords, notContestWords, russiaOnlyWords } from '../classify';
import type { FeedConfig } from '../config';
import { findDeadline, makeDate } from '../dates';
import { unescapeHtml } from '../entities';
import { makeEvent, type ContestEvent, type Geo } from '../event';
import { eachPage, isEvent, pageCount, type ParseContext, type Source } from '../source';
import { textOf } from '../text';
import { rssItems } from '../xml';

const places: Record<Geo, string> = { abroad: 'Россия', kz: 'Казахстан', online: 'Международный', unknown: 'Международный' };
const monthNames = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** День публикации из `Tue, 22 Dec 2026 10:00:00 +0000`. */
function pubDate(value: string): IsoDate | null {
  const [, day, month = '', year] = /(\d{1,2})\s+([a-z]{3})[a-z]*\s+(\d{4})/i.exec(value) ?? [];
  return makeDate(Number(year), monthNames.indexOf(month.toLowerCase()) + 1, Number(day));
}

export const parseFeed = (xml: string, feed: Pick<FeedConfig, 'name' | 'notes'>, { today }: ParseContext): ContestEvent[] =>
  rssItems(xml)
    .map((item) => {
      const get = (name: string) => item.get(name) ?? '';
      const title = unescapeHtml(get('title')).trim();
      if (!contestWords.test(title) || closedWords.test(title) || notContestWords.test(title)) return null;
      const body = `${textOf(get('description'))}\n${textOf(get('content:encoded'))}`;
      const text = `${title}\n${body}`;
      const geo: Geo = russiaOnlyWords.test(text) ? 'abroad' : kazakhstanWords.test(title) ? 'kz' : 'online';
      return makeEvent({
        source: feed.name,
        title,
        url: get('link'),
        about: body,
        geo,
        deadline: findDeadline(text, pubDate(get('pubDate')) ?? today, today),
        place: places[geo],
        notes: geo === 'online' ? feed.notes : [],
      });
    })
    .filter(isEvent);

export const feeds: Source = {
  title: 'Ленты с конкурсами',
  async run(context) {
    const found = await context.each(
      context.config.feeds,
      5,
      async (feed) => {
        const events: ContestEvent[] = [];
        await eachPage(context, feed.name, pageCount(feed.pages, 10), async (page) => {
          const suffix = page > 1 ? `${feed.url.includes('?') ? '&' : '?'}paged=${page}` : '';
          events.push(...parseFeed(await context.get(feed.url + suffix), feed, context));
          return true;
        });
        return events;
      },
      (feed) => feed.name,
    );
    return found.flat();
  },
};
