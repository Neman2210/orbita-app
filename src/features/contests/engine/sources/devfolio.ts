import { dateOf } from '../dates';
import { makeEvent, type ContestEvent } from '../event';
import { obj, rows, str } from '../json';
import { isEvent, type Source } from '../source';
import { textOf } from '../text';

export const parseDevfolio = (data: unknown): ContestEvent[] =>
  rows(obj(obj(data).hits).hits)
    .map((hit) => {
      const item = obj(hit._source);
      const settings = obj(item.hackathon_setting);
      const name = str(settings.subdomain) || str(item.slug);
      const online = Boolean(item.is_online);
      return makeEvent({
        source: 'Devfolio',
        title: str(item.name),
        // Имя становится частью адреса сайта, поэтому только буквы, цифры и дефис.
        url: /^[\w-]+$/.test(name) ? `https://${name}.devfolio.co/` : null,
        type: 'Хакатон',
        about: textOf(str(item.desc) || str(item.tagline)),
        geo: online ? 'online' : 'abroad',
        place: online ? 'Онлайн' : [str(item.city), str(item.country)].filter(Boolean).join(', '),
        start: dateOf(item.starts_at),
        end: dateOf(item.ends_at),
        deadline: dateOf(settings.reg_ends_at),
      });
    })
    .filter(isEvent);

export const devfolio: Source = {
  title: 'Devfolio',
  run: async (context) =>
    parseDevfolio(
      await context.json('https://api.devfolio.co/api/search/hackathons', { type: 'application_open', from: 0, size: 50 }),
    ),
};
