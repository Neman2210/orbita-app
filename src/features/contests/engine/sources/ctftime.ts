import { dateOf } from '../dates';
import { makeEvent, type ContestEvent } from '../event';
import { rows, str } from '../json';
import { isEvent, type Source } from '../source';
import { safeUrl, textOf } from '../text';

export const parseCtftime = (data: unknown): ContestEvent[] =>
  rows(data)
    .map((item) => {
      const onsite = Boolean(item.onsite);
      const restrictions = str(item.restrictions);
      return makeEvent({
        source: 'CTFtime',
        title: str(item.title),
        url: safeUrl(str(item.url)) ?? str(item.ctftime_url),
        type: 'CTF',
        about: textOf(str(item.description)),
        geo: onsite ? 'abroad' : 'online',
        place: onsite ? str(item.location) : 'Онлайн',
        start: dateOf(item.start),
        end: dateOf(item.finish),
        notes: restrictions && restrictions !== 'Open' ? [restrictions] : [],
      });
    })
    .filter(isEvent);

const daysAhead = 75;

export const ctftime: Source = {
  title: 'CTFtime',
  run: async (context) =>
    parseCtftime(
      await context.json(
        `https://ctftime.org/api/v1/events/?limit=60&start=${context.now}&finish=${context.now + 86_400 * daysAhead}`,
      ),
    ),
};
