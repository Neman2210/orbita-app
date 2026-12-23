import { classify } from '../classify';
import { dateOf } from '../dates';
import { makeEvent, type ContestEvent } from '../event';
import { list, obj, rows, str } from '../json';
import { isEvent, type Source } from '../source';
import { textOf } from '../text';

const kinds = ['hackathons', 'competitions'] as const;
type Kind = (typeof kinds)[number];

export const parseUnstop = (data: unknown, kind: Kind): ContestEvent[] =>
  rows(obj(obj(data).data).data)
    .filter((item) => item.region === 'online')
    .map((item) => {
      const title = str(item.title);
      const who = list(item.filters).map((filter) => str(obj(filter).name));
      return makeEvent({
        source: 'Unstop',
        title,
        url: str(item.seo_url),
        about: textOf(str(item.details)),
        geo: 'abroad',
        place: 'Онлайн, Индия',
        end: dateOf(item.end_date),
        deadline: dateOf(obj(item.regnRequirements).end_regn_dt),
        notes: ['проверь, берут ли не из Индии'],
        type: classify(title, kind === 'hackathons' ? 'Хакатон' : 'Конкурс'),
        audience: [
          ...(who.includes('School Students') ? ['школьники'] : []),
          ...(who.includes('Undergraduate') ? ['студенты'] : []),
        ],
      });
    })
    .filter(isEvent);

/** Крупный индийский агрегатор: берём только онлайн, но часто участвовать могут лишь студенты из Индии. */
export const unstop: Source = {
  title: 'Unstop',
  async run(context) {
    const found = await context.each(
      kinds,
      1,
      async (kind) => {
        const query = `opportunity=${kind}&oppstatus=open&per_page=60`;
        return parseUnstop(await context.json(`https://unstop.com/api/public/opportunity/search-result?${query}`), kind);
      },
      (kind) => (kind === 'hackathons' ? 'хакатоны' : 'конкурсы'),
    );
    return found.flat();
  },
};
