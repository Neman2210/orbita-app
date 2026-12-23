import { makeDate } from '../dates';
import { unescapeAttribute } from '../entities';
import { makeEvent, type ContestEvent } from '../event';
import { isEvent, recognised, type Source } from '../source';
import { between, textOf } from '../text';

const site = 'https://www.drivendata.org';
const cardMark = 'data-start_date=';
/** Рамка списка: она есть и тогда, когда соревнований нет. */
const listMark = 'competition-list"';

function parseCard(card: string): ContestEvent | null {
  if (!card.slice(0, 700).includes('data-status_active="1"')) return null;
  const heading = between(card, 'panel-competition-title">', '</a>');
  const link = /^\s*<a href="([^"]+)"[^>]*>/.exec(heading ?? '');
  if (!heading || !link) return null;
  const href = unescapeAttribute(link[1] ?? '');
  const until = /data-deadline="-?1?(20\d\d)(\d\d)(\d\d)"/.exec(card);
  const end = until ? makeDate(Number(until[1]), Number(until[2]), Number(until[3])) : null;
  const purse = Number(/data-total_prize_purse="([\d.]{1,20})"/.exec(card)?.[1] ?? 0);
  return makeEvent({
    source: 'DrivenData',
    title: textOf(heading.slice(link[0].length)),
    url: URL.canParse(href, site) ? new URL(href, site).href : null,
    type: 'ML / данные',
    geo: 'online',
    place: 'Онлайн',
    end,
    deadline: end,
    audience: [],
    about: textOf(between(card, 'color-body">', '<span')),
    prize: purse > 0 ? `$${Math.round(purse).toLocaleString('en-US')}` : '',
  });
}

export const parseDrivenData = (page: string): ContestEvent[] =>
  page.split(cardMark).slice(1).map(parseCard).filter(isEvent);

export const drivendata: Source = {
  title: 'DrivenData',
  run: async (context) => parseDrivenData(recognised(await context.get(`${site}/competitions/`), cardMark, listMark)),
};
