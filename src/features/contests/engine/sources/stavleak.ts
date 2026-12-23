import { classify } from '../classify';
import { dateRange } from '../dates';
import { unescapeAttribute } from '../entities';
import { makeEvent, type ContestEvent, type Geo } from '../event';
import { range, recognised, type ParseContext, type Source } from '../source';
import { oneLine, textParts } from '../text';

type Region = 'kz' | 'any';
const cardMark = 'data-card-title="true"';

const kzPlaces: Record<string, string> = { Офлайн: 'Казахстан, очно', Гибридный: 'Казахстан, очно и онлайн' };

/** Последняя ссылка перед названием: карточка целиком лежит внутри `<a>`. */
function lastLink(markup: string): string | null {
  let at = markup.length;
  for (let tries = 0; tries < 50 && at > 0; tries++) {
    at = markup.lastIndexOf('<a ', at - 1);
    if (at < 0) return null;
    const tag = markup.slice(at, at + 4000).split('>', 1)[0] ?? '';
    const href = /\shref="(https:\/\/[^"]+)"/.exec(tag)?.[1];
    if (href) return unescapeAttribute(href);
  }
  return null;
}

export function parseStavleak(page: string, region: Region, { today }: ParseContext): ContestEvent[] {
  const events: ContestEvent[] = [];
  const chunks = page.split(cardMark);
  for (const [index, chunk] of chunks.slice(1).entries()) {
    const card = chunk.split('</a>', 1)[0] ?? '';
    const parts = textParts(card.slice(card.indexOf('>') + 1));
    const [title] = parts;
    const url = lastLink(chunks[index] ?? '');
    if (!title || !url || parts.includes('Завершён') || parts.includes('Закрыт')) continue;
    const format = parts.find((part) => part === 'Онлайн' || part === 'Офлайн' || part === 'Гибридный') ?? '';
    const when = parts.find((part) => part.length < 200 && /\d.*20\d\d г/.test(part)) ?? '';
    const [start, end] = dateRange(when, today);
    const prizeAt = parts.indexOf('призовой фонд');
    const geo: Geo =
      region === 'kz' && format !== 'Онлайн' ? 'kz' : format === 'Онлайн' || format === 'Гибридный' ? 'online' : 'abroad';
    const event = makeEvent({
      source: 'Stavleak',
      title,
      url,
      geo,
      place: region === 'kz' ? (kzPlaces[format] ?? format) : format,
      start,
      end,
      prize: prizeAt > 0 ? parts[prizeAt - 1] : '',
      type: classify(title, 'Хакатон'),
      about: oneLine(
        parts
          .slice(-4)
          .filter((part) => part !== when && part !== '+' && !/^\d+$/.test(part))
          .join(' · '),
      ),
    });
    if (event) events.push(event);
  }
  return events;
}

/** Казахстанский каталог хакатонов: сначала местные события, потом все. */
export const stavleak: Source = {
  title: 'Stavleak',
  async run(context) {
    const jobs: [Region, number][] = [
      ...range(1, 3).map((page): [Region, number] => ['kz', page]),
      ...range(1, 6).map((page): [Region, number] => ['any', page]),
    ];
    const pages = await context.each(
      jobs,
      3,
      async ([region, page]) => {
        const query = `page=${page}${region === 'kz' ? '&geography=kazakhstan' : ''}`;
        const answer = await context.get(`https://www.stavleak.com/ru/hackathons?${query}`);
        // Каталог может кончиться раньше шестой страницы: тогда карточек нет, а меню сайта на месте.
        const marks = page === 1 ? [cardMark] : [cardMark, 'href="/ru/hackathons'];
        return parseStavleak(recognised(answer, ...marks), region, context);
      },
      ([region, page]) => `${region === 'kz' ? 'Казахстан' : 'все'}, страница ${page}`,
    );
    // При повторе остаётся запись с пометкой «Казахстан»: она нашлась раньше.
    const byUrl = new Map(pages.flat().reverse().map((event) => [event.url, event]));
    return [...byUrl.values()].reverse();
  },
};
