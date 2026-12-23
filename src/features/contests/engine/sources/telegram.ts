import { addDays } from '@/lib/date';
import {
  callWords, classify, closedWords, contestWords, kazakhstanWords, notContestWords, pastWords, russiaOnlyWords,
} from '../classify';
import { dateOf, dateRange, findDates, findDeadline } from '../dates';
import { unescapeAttribute } from '../entities';
import { makeEvent, type ContestEvent, type Geo } from '../event';
import { pattern } from '../pattern';
import { eachPage, isEvent, pageCount, recognised, type ParseContext, type Source } from '../source';
import { between, head, inside, textOf, trimChars } from '../text';

const upper = 'А-ЯЁA-Z';
/** Шапка поста «▞ ХАКАТОН · ОНЛАЙН»: сначала тип, потом место. */
const headerLine = pattern(String.raw`^\W*[${upper}][${upper} /-]* · [${upper}· -]+$`, 'u');
const headerType = pattern(String.raw`^\W*([${upper}][${upper} /-]*) · `, 'u');
const onlineWords = /онлайн|online|дистанц|международн/iu;
const onlineFirst = pattern(String.raw`^\W*(?:онлайн|online)`);
const leadingMarks = pattern(String.raw`^[^\w«"(]+`);
const notLetters = pattern(String.raw`\W+`, 'gu');
/** Имя канала hackathon_kz само содержит «kz». */
const channelName = /(?<!\S)\S*hackathon[._]kz\S*/g;
const checkKazakhstan = 'проверь, берут ли из Казахстана';

function parsePost(block: string, channel: string, { config, today }: ParseContext): ContestEvent | null {
  const markup = inside(block, 'js-message_text', '</div>');
  const post = between(block, 'data-post="', '"');
  const posted = dateOf(/<time[^>]{1,500}?datetime="([^"]{1,40})/.exec(block)?.[1]);
  if (markup === null || !post || !posted || posted < addDays(today, -config.telegramMaxAgeDays)) return null;

  const body = textOf(markup);
  const beginning = head(body, 400);
  if (!contestWords.test(beginning) || !callWords.test(body)) return null;
  if (pastWords.test(beginning) || closedWords.test(body)) return null;

  const dates = findDates(body, posted);
  const ahead = dates.map(({ date }) => date).filter((date) => date >= today);
  const deadline = findDeadline(body, posted, today, dates);
  if (!ahead.length || (deadline && deadline < today)) return null;

  // Название это первая содержательная строка. Шапка и строки из одних значков не считаются.
  const lines = body
    .split('\n')
    .filter((line) => !headerLine.test(line))
    .map((line) => line.replace(leadingMarks, ''))
    .filter((line) => line.replace(notLetters, '').length > 3);
  const [title] = lines;
  const type = headerType.exec(body)?.[1];
  if (!title || notContestWords.test(title) || (type && !contestWords.test(type))) return null;

  const place = /📍\s*([^\n]+)/u.exec(body)?.[1] ?? '';
  const when = /📅\s*([^\n]+)/u.exec(body)?.[1];
  const nearest = ahead.reduce((a, b) => (b < a ? b : a));
  const [start, end] = when ? dateRange(when, posted) : [deadline ? null : nearest, null];
  const prize = /призовой фонд:?\s*([^\n.]+)/iu.exec(body)?.[1] ?? '';
  const local = config.kzChannels.includes(channel);
  const geo: Geo = onlineFirst.test(place)
    ? 'online'
    : kazakhstanWords.test(body.replace(channelName, ''))
      ? 'kz'
      : russiaOnlyWords.test(body)
        ? 'abroad'
        : onlineWords.test(`${place} ${body}`)
          ? 'online'
          : local
            ? 'kz'
            : 'unknown';
  const links = [...markup.matchAll(/href="(https?:\/\/[^"]+)"/g)]
    .map((match) => unescapeAttribute(match[1] ?? ''))
    .filter((url) => !url.includes('t.me/'));

  const event = makeEvent({
    source: `Telegram @${channel}`,
    title,
    url: `https://t.me/${post}`,
    link: links.at(-1),
    about: lines.slice(1).join(' '),
    geo,
    place: place || (geo === 'online' ? 'Онлайн' : ''),
    deadline,
    start,
    end,
    prize: /\d|подар/iu.test(prize) ? trimChars(prize, ' —–-') : '',
    type: classify(head(body, 200)),
  });
  // После пометки о возрасте, как в исходном скрипте.
  if (event && !local && geo !== 'kz') event.notes.push(checkKazakhstan);
  return event;
}

export const parseTelegram = (page: string, channel: string, context: ParseContext): ContestEvent[] =>
  page
    .split('tgme_widget_message_wrap')
    .slice(1)
    .map((block) => parsePost(block, channel, context))
    .filter(isEvent);

/** Публичные каналы через веб-версию t.me/s, несколько страниц истории. */
export const telegram: Source = {
  title: 'Telegram',
  async run(context) {
    const { telegramChannels, telegramPages } = context.config;
    const found = await context.each(
      telegramChannels,
      5,
      async (channel) => {
        const events: ContestEvent[] = [];
        let before = '';
        await eachPage(context, `@${channel}`, pageCount(telegramPages, 20), async () => {
          const url = `https://t.me/s/${encodeURIComponent(channel)}${before}`;
          // У закрытого или несуществующего канала истории на странице нет.
          const page = recognised(await context.get(url), 'tgme_channel_history');
          events.push(...parseTelegram(page, channel, context));
          const ids = [...page.matchAll(/data-post="[^"/]{1,64}\/(\d{1,12})/g)].map((match) => Number(match[1]));
          const oldest = ids.reduce((a, b) => Math.min(a, b), Infinity);
          before = `?before=${oldest}`;
          return Number.isFinite(oldest) && oldest > 1;
        });
        return events;
      },
      (channel) => `@${channel}`,
    );
    return found.flat();
  },
};
