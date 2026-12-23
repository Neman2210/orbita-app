import { dateOf } from '../dates';
import { makeEvent, type ContestEvent } from '../event';
import { rows, str } from '../json';
import { isEvent, type Source } from '../source';

export const parseHackClub = (data: unknown): ContestEvent[] =>
  rows(data)
    .map((item) =>
      makeEvent({
        source: 'Hack Club',
        title: str(item.name),
        url: str(item.website),
        type: 'Хакатон',
        about: 'Хакатон для школьников',
        audience: ['школьники'],
        geo: item.virtual || item.hybrid ? 'online' : item.countryCode === 'KZ' ? 'kz' : 'abroad',
        place: item.virtual ? 'Онлайн' : [str(item.city), str(item.country)].filter(Boolean).join(', '),
        start: dateOf(str(item.start).slice(0, 10)),
        end: dateOf(str(item.end).slice(0, 10)),
      }),
    )
    .filter(isEvent);

export const hackclub: Source = {
  title: 'Hack Club',
  run: async (context) => parseHackClub(await context.json('https://hackathons.hackclub.com/api/events/upcoming')),
};
