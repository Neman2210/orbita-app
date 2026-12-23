import { addDays, type IsoDate } from '../../../lib/date.ts';

/** Ответы сайтов для автотестов. Всё выдумано, в сеть тесты не ходят. */
export interface DemoAnswer {
  status: number;
  body: string;
  /** Ответить не сразу, мс. */
  delay?: number;
}

const themes = ['ИИ и роботы', 'Космос', 'Экология', 'Дизайн игр', 'Финтех', 'Медицина', 'Образование'];
const places = ['Online', 'Almaty, Kazakhstan', 'Berlin, Germany', 'Toronto, Canada', 'Online'];

const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const english = (date: IsoDate) => {
  const [year, month, day] = date.split('-').map(Number);
  return `${monthNames[(month ?? 1) - 1]} ${day}, ${year}`;
};

const json = (value: unknown): DemoAnswer => ({ status: 200, body: JSON.stringify(value) });

/** `count` хакатонов Devpost. У первых трёх постоянные названия, на них смотрят тесты. */
export function devpost(today: IsoDate, count: number): DemoAnswer {
  const named = ['Орбитальный хакатон', 'Qazaq Space Challenge', 'Лунный джем для школьников'];
  const hackathons = Array.from({ length: count }, (_, index) => ({
    title: named[index] ?? `${themes[index % themes.length]}: сезон №${index}`,
    url: `https://demo.example/events/${index}`,
    displayed_location: { location: places[index % places.length] },
    submission_period_dates: `${english(addDays(today, -3))} - ${english(addDays(today, 2 + (index % 90)))}`,
    prize_amount: index % 4 ? '' : `$<span>${(index % 9) + 1},000</span>`,
    themes: [{ name: themes[index % themes.length] }, { name: 'Machine Learning' }],
    organization_name: 'Клуб юных астрономов',
  }));
  return json({ hackathons, meta: { total_count: count, per_page: count } });
}

export const codeforces = (name = 'Demo Round 1'): DemoAnswer =>
  json({
    result: [{ name, phase: 'BEFORE', startTimeSeconds: Math.floor(Date.now() / 1000) + 4 * 86_400, durationSeconds: 7200 }],
  });

export const hackclub = (today: IsoDate): DemoAnswer =>
  json([
    {
      name: 'Звёздная ночь: хакатон школьников Казахстана с очень длинным названием, которое занимает больше одной строки',
      website: 'https://demo.example/stars',
      city: 'Астана',
      country: 'Казахстан',
      countryCode: 'KZ',
      start: addDays(today, 12),
      end: addDays(today, 13),
    },
    // Чужая разметка в названии: на странице она обязана остаться текстом или исчезнуть.
    {
      name: '&lt;img src=x onerror=alert(1)&gt;Опасное название <b>жирным</b>',
      website: 'https://demo.example/danger',
      virtual: true,
      start: addDays(today, 20),
      end: addDays(today, 21),
    },
  ]);

const robotCheck: DemoAnswer = { status: 403, body: 'Подтвердите, что вы не робот' };

/** Ключ это часть адреса. Адрес без ответа получает 403 с проверкой на робота. */
export const demoSites = (today: IsoDate, count = 40): Record<string, DemoAnswer> => ({
  'devpost.com': devpost(today, count),
  'codeforces.com': codeforces(),
  'hackclub.com': hackclub(today),
  'mlh.com': { status: 200, body: '<div data-testid="event-listing-results"></div>' },
  'drivendata.org': { status: 200, body: '<div class="competition-list" id="active_competitions"></div>' },
  'ctftime.org': json([]),
  '*': robotCheck,
});
