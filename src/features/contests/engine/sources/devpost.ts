import { classify, kazakhstanWords } from '../classify';
import { dateRange } from '../dates';
import { makeEvent, type ContestEvent } from '../event';
import { list, num, obj, rows, str } from '../json';
import { isEvent, pageCount, range, type ParseContext, type Source } from '../source';
import { textOf } from '../text';

export const parseDevpost = (data: unknown, { today }: ParseContext): ContestEvent[] =>
  rows(obj(data).hackathons)
    .filter((item) => !item.invite_only)
    .map((item) => {
      const title = str(item.title);
      const place = str(obj(item.displayed_location).location);
      const [start, end] = dateRange(str(item.submission_period_dates), today);
      const prize = textOf(str(item.prize_amount));
      const themes = list(item.themes).map((theme) => str(obj(theme).name));
      return makeEvent({
        source: 'Devpost',
        title,
        url: str(item.url),
        type: classify(title, 'Хакатон'),
        start,
        end,
        deadline: end,
        geo: place.toLowerCase() === 'online' ? 'online' : kazakhstanWords.test(place) ? 'kz' : 'abroad',
        place,
        prize: /^\D*0$/.test(prize) ? '' : prize,
        about: `${themes.join(', ')}. Организатор: ${str(item.organization_name) || '—'}`,
      });
    })
    .filter(isEvent);

export const devpost: Source = {
  title: 'Devpost',
  async run(context) {
    const load = (page: number) =>
      context.json(`https://devpost.com/api/hackathons?status%5B%5D=upcoming&status%5B%5D=open&page=${page}`);
    const first = await load(1);
    const { total_count: total, per_page: size } = obj(obj(first).meta);
    const pages = Math.min(pageCount(context.config.devpostPages, 30), Math.ceil(num(total) / (num(size) || 9)));
    const events = parseDevpost(first, context);
    if (pages < 2) return events;
    const rest = await context.each(
      range(2, pages),
      3,
      async (page) => parseDevpost(await load(page), context),
      (page) => `страница ${page}`,
      false,
    );
    return [...events, ...rest.flat()];
  },
};
