import { dateOf } from '../dates';
import { makeEvent, type ContestEvent } from '../event';
import { num, obj, rows, str } from '../json';
import { isEvent, type Source } from '../source';

export const parseCodeforces = (data: unknown): ContestEvent[] =>
  rows(obj(data).result)
    .filter((item) => item.phase === 'BEFORE')
    .map((item) =>
      makeEvent({
        source: 'Codeforces',
        title: str(item.name),
        url: 'https://codeforces.com/contests',
        type: 'Алгоритмы',
        geo: 'online',
        place: 'Онлайн',
        about: 'Соревнование по программированию',
        start: dateOf(num(item.startTimeSeconds)),
        end: dateOf(num(item.startTimeSeconds) + num(item.durationSeconds)),
      }),
    )
    .filter(isEvent);

export const codeforces: Source = {
  title: 'Codeforces',
  run: async (context) => parseCodeforces(await context.json('https://codeforces.com/api/contest.list')),
};
