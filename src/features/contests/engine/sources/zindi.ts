import { dateOf } from '../dates';
import { makeEvent, type ContestEvent } from '../event';
import { obj, rows, str } from '../json';
import { isEvent, type Source } from '../source';

export const parseZindi = (data: unknown): ContestEvent[] =>
  rows(obj(data).data)
    .filter((item) => !item.secret_code_required)
    .map((item) =>
      makeEvent({
        source: 'Zindi',
        title: str(item.title),
        url: `https://zindi.africa/competitions/${encodeURIComponent(str(item.id))}`,
        type: 'ML / данные',
        geo: 'online',
        place: 'Онлайн',
        start: dateOf(item.start_time),
        end: dateOf(item.end_time),
        prize: str(item.reward),
        deadline: dateOf(item.entries_close_at) ?? dateOf(item.end_time),
        about: 'Соревнование по машинному обучению',
      }),
    )
    .filter(isEvent);

export const zindi: Source = {
  title: 'Zindi',
  run: async (context) => parseZindi(await context.json('https://api.zindi.africa/v1/competitions?per_page=50')),
};
