import { describe, expect, it } from 'vitest';
import { merge } from '../assemble';
import { defaultConfig } from '../config';
import type { ParseContext } from '../source';
import { parseCodeforces } from './codeforces';
import { parseCtftime } from './ctftime';
import { parseDevfolio } from './devfolio';
import { parseDevpost } from './devpost';
import { parseDrivenData } from './drivendata';
import { parseFeed } from './feeds';
import { parseHackClub } from './hackclub';
import { parseMlh } from './mlh';
import { parseOlymphack } from './olymphack';
import { parseSearch } from './search';
import { parseStavleak } from './stavleak';
import { parseTelegram } from './telegram';
import { parseUnstop } from './unstop';
import { parseZindi } from './zindi';

// Все страницы здесь придуманы: чужие ответы в репозиторий не кладём.
const context: ParseContext = { config: defaultConfig, today: '2026-12-23', season: 2027 };

describe('Telegram', () => {
  const post = (id: number, body: string, when = '2026-12-20T10:00:00+00:00') =>
    `<div class="tgme_widget_message_wrap"><div data-post="c/${id}"></div>` +
    `<div class="text js-message_text" dir="auto">${body}</div><time class="t" datetime="${when}"></time></div>`;
  const parse = (bodies: string[], { channel = 'hackathon_kz', when = '2026-12-20T10:00:00+00:00' } = {}) =>
    parseTelegram(bodies.map((body, id) => post(id, body, when)).join(''), channel, context);

  it('карточка канала', () => {
    const events = parse(
      ['Girls Go First Hackathon', 'Another Hack'].map(
        (name) =>
          `▞ ХАКАТОН · АЛМАТЫ<br/>${name}<br/>📅 18–30 января 2027<br/>📍 Алматы<br/>⏳ Дедлайн 17 января<br/>🏆 Призовой фонд: 1 000 000 ₸`,
      ),
    );
    expect(events[0]).toMatchObject({
      title: 'Girls Go First Hackathon', type: 'Хакатон', geo: 'kz', deadline: '2027-01-17', prize: '1 000 000 ₸',
      url: 'https://t.me/c/0', start: '2027-01-18', end: '2027-01-30', place: 'Алматы',
    });
    // Одинаковая шапка не склеивает разные события.
    expect(merge(events)).toHaveLength(2);
  });

  it('онлайн, хотя срок указан по Астане', () => {
    const [event] = parse([
      '▞ ХАКАТОН · ОНЛАЙН<br/>Voice AI Hackathon<br/>📅 1 декабря 2026 – 25 января 2027<br/>📍 Онлайн<br/>⏳ Дедлайн 25 января, 23:00 по Астане',
    ]);
    expect(event).toMatchObject({ geo: 'online', start: '2026-12-01', end: '2027-01-25', deadline: '2027-01-25' });
  });

  it('шум отсеивается', () => {
    expect(
      parse([
        'Итоги хакатона: победители получили призы, регистрация на следующий 5 января',
        'Хакатон, регистрация до 1 декабря 2026',
        'Питч 25 декабря. Набор проектов уже завершён, регистрация зрителей открыта',
        '◆ МИТАП · ОНЛАЙН<br/>Разбор хакатона<br/>📅 5 января 2027<br/>Регистрация открыта',
        'Просто болтовня 5 января',
      ]),
    ).toEqual([]);
    expect(parse(['Хакатон, регистрация до 5 января'], { when: '2026-08-01T10:00:00+00:00' })).toEqual([]);
  });

  it('название стилизованными буквами и с римской цифрой', () => {
    const events = parse([
      '𝗛𝗮𝗰𝗸𝗮𝘁𝗵𝗼𝗻 𝗔𝗹𝗺𝗮𝘁𝘆<br/>Хакатон для всех, регистрация до 5 января',
      '🔥 Ⅷ Республиканский конкурс<br/>Регистрация до 5 января',
    ]);
    expect(events.map(({ title }) => title)).toEqual(['𝗛𝗮𝗰𝗸𝗮𝘁𝗵𝗼𝗻 𝗔𝗹𝗺𝗮𝘁𝘆', 'Ⅷ Республиканский конкурс']);
  });

  it('ссылка на событие и пометка чужого канала', () => {
    const [event] = parse(
      ['Хакатон для всех<br/>Регистрация до 5 января: <a href="https://t.me/x">канал</a> <a href="https://e.example/a?b=1&amp;c=2">сайт</a>'],
      { channel: 'codenrock' },
    );
    expect(event).toMatchObject({
      link: 'https://e.example/a?b=1&c=2', geo: 'unknown', deadline: '2027-01-05', notes: ['проверь, берут ли из Казахстана'],
    });
  });
});

it('Stavleak: карточки каталога', () => {
  const card = (slug: string, name: string, ...parts: string[]) =>
    `<a class="c" href="https://${slug}.stavleak.example/ru"><h3 data-card-title="true" class="t">${name}</h3>` +
    `${parts.map((part) => `<span>${part}</span>`).join('')}</a>`;
  const events = parseStavleak(
    card('a', 'Physical AI Hackathon', 'Регистрация открыта', 'Офлайн', '18 февр. – 21 февр. 2027 г.', 'Robotics') +
      card('b', 'Old Hack', 'Завершён', 'Офлайн', '1 мая 2026 г.') +
      card('c', 'Jam', 'Идёт хакатон', 'Онлайн', '415 $', 'призовой фонд'),
    'kz',
    context,
  );
  expect(events).toHaveLength(2);
  expect(events[0]).toMatchObject({
    title: 'Physical AI Hackathon', url: 'https://a.stavleak.example/ru', geo: 'kz', start: '2027-02-18', prize: '',
    place: 'Казахстан, очно', about: 'Регистрация открыта · Офлайн · Robotics',
  });
  expect(events[1]).toMatchObject({ title: 'Jam', url: 'https://c.stavleak.example/ru', geo: 'online', start: null, prize: '415 $' });
});

describe('olymphack', () => {
  const script = (...items: string[]) => `var DATA = {\n  olympiads: [${items.join(',')}\n  ],\n  schools: [\n  ]\n};`;
  const olympiad = (slug: string, body: string, stages: string) =>
    `\n    {\n slug: '${slug}',\n ${body},\n stages: [${stages}],\n sources: [{ title: 'чужое' }]\n }`;

  it('берёт ближайший этап', () => {
    const [event] = parseOlymphack(
      script(
        olympiad(
          'math-cup',
          `title: { ru: 'Кубок \\'Сан\\'', kk: 'Сан кубогы' }, level: 'national', format: 'offline', city: 'Алматы', grades: [7, 8, 11], summary: { ru: 'Описание' }`,
          `{ name: { ru: 'Отбор' }, start: '2026-11-01', end: '2026-11-02' }, ` +
            `{ name: { ru: 'Финал' }, city: 'Астана', start: '2027-02-05', end: null }, ` +
            `{ name: 'Запасной', start: '2027-03-05' }`,
        ),
      ),
      context,
    );
    expect(event).toMatchObject({
      title: "Кубок 'Сан'", url: 'https://olymphack.kz/olympiad?slug=math-cup', geo: 'kz', place: 'Астана', start: '2027-02-05',
      end: '2027-02-05', notes: ['этап: Финал', 'отбор уже начался'], about: '7–11 классы. Описание', type: 'Олимпиада', major: false,
    });
  });

  it('этап без дат и международные', () => {
    const events = parseOlymphack(
      script(
        olympiad('a', `title: 'А', level: 'national', format: 'online'`, `{ name: 'Отбор', start: null, end: null }`),
        olympiad('b', `title: 'Б', level: 'international', format: 'offline', kzOpen: { yes: 1 }`, `{ name: 'Отбор', start: null }`),
        olympiad('c', `title: 'В', level: 'international', format: 'offline', kzOpen: { yes: 1 }`, `{ name: 'Тур', start: '2027-01-01' }`),
        olympiad('d', `title: 'Г', level: 'national', format: 'offline'`, `{ name: 'Тур', start: '2026-01-01' }`),
      ),
      context,
    );
    expect(events.map(({ title, geo, major }) => [title, geo, major])).toEqual([['А', 'online', false], ['В', 'unknown', true]]);
    expect(events[0]?.notes).toEqual(['этап: Отбор', 'даты этапа ещё не объявлены']);
  });

  it('смена формата видна как ошибка', () => {
    expect(() => parseOlymphack('var x = 1', context)).toThrow('формат');
  });
});

it('Devpost', () => {
  const item = (title: string, extra: object = {}) => ({
    title, url: `https://${title.length}.devpost.example/`, invite_only: false, displayed_location: { location: 'Online' },
    submission_period_dates: 'Dec 01, 2026 - Jan 11, 2027', prize_amount: '$<span data-currency-value>5,000</span>',
    themes: [{ name: 'AI' }, { name: 'Health' }], organization_name: null, ...extra,
  });
  const events = parseDevpost(
    {
      hackathons: [
        item('Good &amp; New'),
        item('Closed one', { invite_only: true }),
        item('In Almaty', { displayed_location: { location: 'Almaty' }, prize_amount: '$<span>0</span>' }),
        null,
      ],
    },
    context,
  );
  expect(events).toHaveLength(2);
  expect(events[0]).toMatchObject({
    title: 'Good & New', geo: 'online', prize: '$5,000', start: '2026-12-01', deadline: '2027-01-11', type: 'Хакатон',
    about: 'AI, Health. Организатор: —',
  });
  expect(events[1]).toMatchObject({ geo: 'kz', prize: '' });
  expect(() => parseDevpost({ message: 'moved' }, context)).toThrow('формат');
});

it('Devfolio', () => {
  const hit = (slug: string, subdomain?: string) => ({
    _source: {
      name: 'Build It', slug, desc: '<p>Для <b>студентов</b></p>', is_online: false, city: 'Pune', country: 'India',
      starts_at: '2027-01-10T04:00:00+00:00', ends_at: '2027-01-11T20:00:00+00:00',
      hackathon_setting: { subdomain, reg_ends_at: '2027-01-05T10:00:00+00:00' },
    },
  });
  const events = parseDevfolio({ hits: { hits: [hit('a', 'build-it'), hit('evil.example/')] } });
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({
    url: 'https://build-it.devfolio.co/', place: 'Pune, India', geo: 'abroad', start: '2027-01-10', end: '2027-01-12',
    deadline: '2027-01-05', audience: ['студенты'],
  });
});

it('Hack Club', () => {
  const [event] = parseHackClub([
    { name: 'Teen Hacks', website: 'https://t.example', start: '2027-01-10T23:00:00.000Z', end: '2027-01-11T23:00:00.000Z', city: 'Astana', country: 'Kazakhstan', countryCode: 'KZ', virtual: false },
  ]);
  expect(event).toMatchObject({ geo: 'kz', place: 'Astana, Kazakhstan', start: '2027-01-10', end: '2027-01-11', audience: ['школьники'] });
});

it('MLH', () => {
  const card = (name: string, mode: string) =>
    `<div itemType="https://schema.org/Event"><meta itemProp="url" content="https://m.example/?a=1&amp;b=2"/>` +
    `<meta itemProp="startDate" content="2027-01-15T00:00:00Z"/><meta itemProp="endDate" content="2027-01-17T00:00:00Z"/>` +
    `<meta itemProp="eventAttendanceMode" content="https://schema.org/${mode}"/><meta itemProp="addressLocality" content="Austin"/>` +
    `<meta itemProp="addressCountry" content="US"/><h4 class="t">${name}</h4></div>`;
  expect(parseMlh(card('Hack &amp; Go', 'OfflineEventAttendanceMode') + card('Net', 'OnlineEventAttendanceMode'))).toMatchObject([
    { title: 'Hack & Go', url: 'https://m.example/?a=1&b=2', geo: 'abroad', place: 'Austin, US', start: '2027-01-15', end: '2027-01-17' },
    { title: 'Net', geo: 'online', place: 'Онлайн' },
  ]);
});

it('CTFtime', () => {
  const base = { start: '2027-01-02T09:00:00+00:00', finish: '2027-01-03T21:00:00+00:00', description: 'Jeopardy' };
  const events = parseCtftime([
    { ...base, title: 'Open CTF', url: '', ctftime_url: 'https://ctftime.org/event/1/', onsite: false, restrictions: 'Open' },
    { ...base, title: 'Uni Finals', url: 'https://u.example', onsite: true, location: null, restrictions: 'Prequalified' },
  ]);
  expect(events).toMatchObject([
    { url: 'https://ctftime.org/event/1/', geo: 'online', notes: [], start: '2027-01-02', end: '2027-01-04', type: 'CTF' },
    { url: 'https://u.example', geo: 'abroad', place: '', notes: ['Prequalified'] },
  ]);
});

it('Codeforces', () => {
  const startTimeSeconds = Date.UTC(2026, 11, 28, 14) / 1000;
  const events = parseCodeforces({
    result: [
      { name: 'Round 1', phase: 'BEFORE', startTimeSeconds, durationSeconds: 7200 },
      { name: 'Round 0', phase: 'FINISHED', startTimeSeconds, durationSeconds: 7200 },
    ],
  });
  expect(events).toMatchObject([{ title: 'Round 1', start: '2026-12-28', end: '2026-12-28', type: 'Алгоритмы' }]);
});

it('Zindi', () => {
  const item = { id: 'crop-yield', title: 'Crop Yield', start_time: '2026-12-01T00:00:00.000Z', end_time: '2027-02-14T12:00:00.000Z', entries_close_at: null, reward: '$10 000 USD' };
  expect(parseZindi({ data: [item, { ...item, secret_code_required: true }] })).toMatchObject([
    { url: 'https://zindi.africa/competitions/crop-yield', deadline: '2027-02-14', prize: '$10 000 USD', type: 'ML / данные' },
  ]);
});

it('DrivenData', () => {
  const card = (active: number, purse: string, href = '/competitions/1/x/') =>
    `<div data-start_date="20261101" data-deadline="-120270215" data-status_active="${active}" data-total_prize_purse="${purse}">` +
    `<h3 class="panel-competition-title">\n <a href="${href}" class="l">Flood &amp; Fire</a></h3><p class="color-body">Модель <span>ещё</span></p></div>`;
  expect(parseDrivenData(card(1, '50000.0') + card(0, '1') + card(1, '0.0'))).toMatchObject([
    { title: 'Flood & Fire', url: 'https://www.drivendata.org/competitions/1/x/', deadline: '2027-02-15', prize: '$50,000', about: 'Модель' },
    { prize: '' },
  ]);
  // Одна испорченная ссылка не отменяет остальные карточки.
  expect(parseDrivenData(card(1, '1', 'http://[') + card(1, '2'))).toMatchObject([{ prize: '$2' }]);
});

describe('Ленты', () => {
  const item = (title: string, description: string) =>
    `<item><title>${title}</title><link>https://v.example/${title.length}</link>` +
    `<pubDate>Tue, 22 Dec 2026 10:00:00 +0000</pubDate><description>${description}</description></item>`;
  const feed = (...items: string[]) => `<rss><channel>${items.join('')}</channel></rss>`;

  it('берёт только конкурсы', () => {
    const events = parseFeed(
      feed(
        item('Международный конкурс манги', 'Работы принимаются до 15 января'),
        item('Стипендии и гранты', 'до 15 января'),
        item('КонкурсКонкурс прошёл', ''),
        item('Конкурс для граждан РФ', 'до 16 января'),
      ),
      { name: 'Лента', notes: ['проверь'] },
      context,
    );
    expect(events).toMatchObject([
      { title: 'Международный конкурс манги', deadline: '2027-01-15', geo: 'online', notes: ['проверь'] },
      { title: 'Конкурс для граждан РФ', geo: 'abroad', place: 'Россия', notes: [] },
    ]);
  });

  it('DOCTYPE отклоняется', () => {
    expect(() => parseFeed('<!DOCTYPE x [<!ENTITY a "b">]><rss/>', { name: 'Лента', notes: [] }, context)).toThrow('DOCTYPE');
  });
});

it('Unstop: только онлайн', () => {
  const item = {
    title: 'Campus Challenge', seo_url: 'https://unstop.com/c/1', region: 'online', details: '<p>Кейс</p>', end_date: '2027-01-20T18:00:00+05:30',
    regnRequirements: { end_regn_dt: '2027-01-10T00:00:00+05:30' }, filters: [{ name: 'Undergraduate' }],
  };
  expect(parseUnstop({ data: { data: [item, { ...item, region: 'offline' }] } }, 'competitions')).toMatchObject([
    { type: 'Конкурс', deadline: '2027-01-09', end: '2027-01-20', audience: ['студенты'], place: 'Онлайн, Индия', geo: 'abroad' },
  ]);
});

it('Веб-поиск', () => {
  const hit = (url: string, title: string, snippet: string) =>
    `<h2 class="result__title"><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=${encodeURIComponent(url)}&amp;rut=1">${title}</a></h2>` +
    `<a class="result__snippet" href="#">${snippet}</a>`;
  const events = parseSearch(
    hit('https://nu.edu.kz/cup', '<b>Кейс-чемпионат</b> 2027', 'Заявки до 20 января 2027') +
      hit('https://devpost.com/x', 'Hackathon 2027', '') +
      hit('https://www.devpost.com/x', 'Hackathon 2027', 'register') +
      hit('https://a.com', 'Hackathon 2019', 'old') +
      hit('https://c.kz', 'UFC проведёт турнир в Казахстане в 2027', 'участвуют бойцы, регистрация') +
      hit('https://b.com', 'Competitions 2027: 852 open competitions', '') +
      hit('javascript:alert(1)', 'Hackathon 2027', 'register now'),
    context,
  );
  expect(events).toMatchObject([
    { title: 'Кейс-чемпионат 2027', url: 'https://nu.edu.kz/cup', geo: 'kz', deadline: '2027-01-20', source: 'Поиск: nu.edu.kz' },
  ]);
});
