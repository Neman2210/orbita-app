import type { IsoDate } from '@/lib/date';
import { classify, kazakhstanWords } from '../classify';
import { dateOf } from '../dates';
import { makeEvent, type ContestEvent, type Geo } from '../event';
import type { ParseContext, Source } from '../source';

const quoted = String.raw`'((?:[^'\\]|\\.)*)'`;
const fieldPatterns = new Map(
  ['title', 'summary', 'level', 'format', 'city'].map((key) => [
    key,
    new RegExp(String.raw`(?<!\w)${key}: (?:\{\s*ru: )?${quoted}`, 'su'),
  ]),
);
/** Русское значение поля: `title: 'Имя'` или `title: { ru: 'Имя', kk: … }`. */
const field = (key: string, text: string): string =>
  (fieldPatterns.get(key)?.exec(text)?.[1] ?? '').replaceAll(String.raw`\'`, "'");

interface Stage {
  name: string;
  start: IsoDate | null;
  end: IsoDate | null;
  city: string;
}

/** Этапы идут по порядку: у каждого имя, затем даты. */
function stagesOf(text: string): Stage[] {
  const stages: Stage[] = [];
  const name = new RegExp(String.raw`\{\s*name: (?:\{\s*ru: )?${quoted}`, 'gsu');
  const dates = /start: (?:'([\d-]+)'|null)(?:,\s*end: (?:'([\d-]+)'|null))?/g;
  for (let found = name.exec(text); found; found = name.exec(text)) {
    dates.lastIndex = name.lastIndex;
    const period = dates.exec(text);
    if (!period) break;
    name.lastIndex = dates.lastIndex;
    const nextName = text.indexOf('name:', text.indexOf('name:', found.index) + 5);
    const start = dateOf(period[1]);
    stages.push({
      name: found[1] ?? '',
      start,
      end: dateOf(period[2]) ?? start,
      city: field('city', text.slice(found.index, Math.min(dates.lastIndex + 700, nextName < 0 ? Infinity : nextName))),
    });
  }
  return stages;
}

export function parseOlymphack(script: string, { today }: ParseContext): ContestEvent[] {
  const from = script.indexOf('olympiads: [');
  const to = script.indexOf('\n  schools: [', from);
  if (from < 0 || to < 0) throw new Error('формат страницы изменился');
  const parts = script.slice(from, to).split(/\n[ \t]+\{\s*slug: /).slice(1);
  if (!parts.length) throw new Error('формат страницы изменился');
  const events: ContestEvent[] = [];
  for (const part of parts) {
    const slug = new RegExp(`^${quoted}`, 's').exec(part)?.[1];
    if (!slug) continue;
    const stagesAt = part.indexOf('stages: [');
    const sourcesAt = part.indexOf('sources: [', stagesAt);
    const about = stagesAt < 0 ? part : part.slice(0, stagesAt);
    const stages = stagesAt < 0 ? [] : stagesOf(part.slice(stagesAt, sourcesAt < 0 ? undefined : sourcesAt));
    const international = field('level', part).includes('international');

    let ahead = stages.filter(({ start, end }) => start && end && end >= today);
    // Даты следующего этапа ещё не объявлены.
    if (!ahead.length && !international) ahead = stages.filter(({ start }) => !start).slice(0, 1);
    const [first, ...others] = ahead;
    if (!first) continue;
    const stage = others.reduce((a, b) => ((b.start ?? today) < (a.start ?? today) ? b : a), first);

    const openForKz = part.includes('kzOpen: {');
    const notes = [`этап: ${stage.name}`];
    if (!stage.start) notes.push('даты этапа ещё не объявлены');
    if (stages.some(({ start, end }) => start && end && end < today)) notes.push('отбор уже начался');
    if (/national team|сборной/.test(about)) notes.push('через сборную');
    if (openForKz) notes.push('открыта для Казахстана');

    const grades = (/grades: \[([\d, ]*)\]/.exec(part)?.[1]?.match(/\d+/g) ?? []).map(Number);
    const city = stage.city || field('city', part);
    const geo: Geo =
      field('format', part) === 'online'
        ? 'online'
        : !international || kazakhstanWords.test(city)
          ? 'kz'
          : openForKz
            ? 'unknown'
            : 'abroad';
    const title = field('title', part);
    const summary = field('summary', part);
    const event = makeEvent({
      source: 'olymphack.kz',
      title,
      url: `https://olymphack.kz/olympiad?slug=${encodeURIComponent(slug)}`,
      about: grades.length ? `${Math.min(...grades)}–${Math.max(...grades)} классы. ${summary}` : summary,
      geo,
      place: city || (geo === 'online' ? 'Онлайн' : geo === 'kz' ? 'Казахстан' : ''),
      start: stage.start,
      end: stage.end,
      notes,
      audience: grades.length ? ['школьники'] : undefined,
      major: international,
      type: classify(title, 'Олимпиада'),
    });
    if (event) events.push(event);
  }
  return events;
}

/** Олимпиады и конкурсы для школьников Казахстана с датами этапов. */
export const olymphack: Source = {
  title: 'olymphack.kz',
  run: async (context) => parseOlymphack(await context.get('https://olymphack.kz/assets/js/data.js'), context),
};
