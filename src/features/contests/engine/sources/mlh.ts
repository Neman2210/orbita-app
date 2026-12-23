import { dateOf } from '../dates';
import { unescapeAttribute } from '../entities';
import { makeEvent, type ContestEvent } from '../event';
import { isEvent, recognised, type Source } from '../source';
import { between, inside, textOf } from '../text';

const cardMark = 'itemType="https://schema.org/Event"';
/** Есть на странице и тогда, когда событий ещё нет: в июле начинается новый сезон. */
const listMark = 'data-testid="event-listing-results"';

export const parseMlh = (page: string): ContestEvent[] =>
  page
    .split(cardMark)
    .slice(1)
    .map((card) => {
      const prop = (name: string) => unescapeAttribute(between(card, `itemProp="${name}" content="`, '"') ?? '');
      const online = /Online|Mixed/.test(prop('eventAttendanceMode'));
      return makeEvent({
        source: 'MLH',
        title: textOf(inside(card, '<h4', '</h4>')),
        url: prop('url'),
        type: 'Хакатон',
        about: 'Студенческая лига MLH',
        audience: ['студенты'],
        geo: online ? 'online' : 'abroad',
        start: dateOf(prop('startDate').slice(0, 10)),
        end: dateOf(prop('endDate').slice(0, 10)),
        place: online ? 'Онлайн' : [prop('addressLocality'), prop('addressCountry')].filter(Boolean).join(', '),
      });
    })
    .filter(isEvent);

export const mlh: Source = {
  title: 'MLH',
  async run(context) {
    const [year, month] = context.today.split('-').map(Number);
    // Сезон лиги начинается в июле и называется по следующему году.
    const season = (year ?? 0) + ((month ?? 0) >= 7 ? 1 : 0);
    return parseMlh(recognised(await context.get(`https://www.mlh.com/seasons/${season}/events`), cardMark, listMark));
  },
};
