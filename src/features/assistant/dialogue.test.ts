import { beforeEach, describe, expect, it, vi } from 'vitest';
import { repos } from '@/data';
import { weekdayOf } from '@/lib/date';
import type { AskClaude, ClaudeAnswer } from './claude';
import { pickOption, say, type Outcome, type Services, type Session } from './dialogue';
import type { Clock } from './draft';
import type { Proposal } from './schema';
import { save, undo } from './write';

/** Четверг, 24 декабря 2026, 14:04. */
const thursday: Clock = { today: '2026-12-24', minutes: 14 * 60 + 4 };
const tables = ['tasks', 'notes', 'goals', 'habits', 'projects', 'launcherItems'] as const;

let clock = thursday;
let session: Session = [];
let last: Outcome;
let ask = vi.fn<AskClaude>();

beforeEach(async () => {
  for (const table of [...tables, 'folders'] as const) for (const { id } of await repos[table].list()) await repos[table].softDelete(id);
  clock = thursday;
  session = [];
  ask = vi.fn<AskClaude>().mockResolvedValue({ ok: false, reason: 'no-key' });
});

const services = (signal = new AbortController().signal): Services => ({
  clock: () => clock,
  folders: async () => (await repos.folders.list()).map(({ id, name }) => ({ id, name })),
  ask,
  save,
  signal,
});
async function tell(text: string, signal?: AbortSignal) {
  last = await say(session, text, services(signal));
  session = last.session;
  return last.replies.map((reply) => reply.text).join(' / ');
}
async function tap(label: string) {
  const question = session[0]?.question;
  const option = question?.options.find((item) => item.label === label);
  if (!question || !option) throw new Error(`Нет варианта «${label}»: ${question?.options.map((item) => item.label).join(', ')}`);
  last = await pickOption(session, question, option.value, services());
  session = last.session;
}
const saved = async () =>
  (await repos.tasks.list({ sort: (a, b) => a.createdAt - b.createdAt })).map(({ title, date, startTime }) => [title, date ?? '-', startTime ?? '-'].join(' '));
async function count() {
  let total = 0;
  for (const table of tables) total += (await repos[table].list()).length;
  return total;
}
const task = (fields: Partial<Extract<Proposal, { kind: 'task' }>>): Proposal => ({ kind: 'task', title: 'Встреча', date: null, startTime: null, endTime: null, recurrence: null, ...fields });
const answers = (...replies: ClaudeAnswer[]) => replies.forEach((reply) => ask.mockResolvedValueOnce(reply));

describe('примеры владельца', () => {
  it('встреча в понедельник в 9 утра записывается сразу', async () => {
    await tell('в понедельник у меня встреча в 9 утра');
    expect(await saved()).toEqual(['Встреча 2026-12-28 09:00']);
    expect(last.replies[0]?.added?.[0]).toMatchObject({ title: 'Встреча', place: 'Неделя', details: 'понедельник, 28 декабря, 09:00–10:00', path: '/week?date=2026-12-28' });
    expect(ask).not.toHaveBeenCalled();
  });

  it('прошедшее время в четверг: сначала вопрос, база пуста', async () => {
    expect(await tell('в четверг в 13:50 встреча')).toBe('Сегодня четверг, и 13:50 уже прошло. Этот четверг или следующий?');
    expect(await count()).toBe(0);
    await tell('следующий');
    expect(await saved()).toEqual(['Встреча 2026-12-31 13:50']);
  });

  it('«этот» записывает сегодня и не спрашивает второй раз', async () => {
    await tell('в четверг в 13:50 встреча');
    await tap('Этот, 24 декабря');
    expect(await saved()).toEqual(['Встреча 2026-12-24 13:50']);
    expect(session).toEqual([]);
  });
});

describe('до ответа ничего не пишется', () => {
  it.each(['завтра в 9 встреча', 'встреча с Димой', 'молоко', 'встреча 30 февраля', 'завтра в 25:00 встреча', 'завтра в 9 утра', 'вчера врач', 'заметка в папку Рецепты: борщ', 'цель бегать', 'привычка читать', 'добавь ярлык ютуб', 'завтра в 10 утра врач, а также купить хлеб'])(
    '%s',
    async (phrase) => {
      await tell(phrase);
      expect(last.replies[0]?.question).toBeDefined();
      expect(await count()).toBe(0);
    },
  );
});

describe('ответы', () => {
  it.each([
    ['завтра в 9 встреча', ['вечера'], 'Встреча 2026-12-25 21:00'],
    ['завтра в 9 встреча', ['в 9 утра'], 'Встреча 2026-12-25 09:00'],
    ['завтра в 9 встреча', ['21:30'], 'Встреча 2026-12-25 21:30'],
    ['встреча с Димой', ['давай в пятницу в 10 утра'], 'Встреча с Димой 2026-12-25 10:00'],
    ['встреча с Димой', ['в пятницу в 10', 'утра'], 'Встреча с Димой 2026-12-25 10:00'],
    ['встреча с Димой', ['28', 'без времени'], 'Встреча с Димой 2026-12-28 -'],
    ['на следующей неделе встреча', ['в среду', 'в 15:00'], 'Встреча 2026-12-30 15:00'],
    ['встреча 30 февраля', ['28 февраля', 'в 7 вечера'], 'Встреча 2027-02-28 19:00'],
    ['встреча 23 декабря в 18:00', ['следующий год'], 'Встреча 2027-12-23 18:00'],
    ['завтра утром пробежка', ['в 7'], 'Пробежка 2026-12-25 07:00'],
    ['завтра вечером кино', ['в 9'], 'Кино 2026-12-25 21:00'],
    ['позвонить маме', ['сегодня вечером', 'в 8'], 'Позвонить маме 2026-12-24 20:00'],
    ['позвонить маме', ['завтра утром', 'восемь'], 'Позвонить маме 2026-12-25 08:00'],
    ['позвонить маме', ['завтра днём', 'в 2'], 'Позвонить маме 2026-12-25 14:00'],
    ['позвонить маме', ['в субботу утром', 'в 10:30'], 'Позвонить маме 2026-12-26 10:30'],
    ['позвонить маме', ['сегодня вечером', 'без времени'], 'Позвонить маме вечером 2026-12-24 -'],
    ['завтра встреча', ['семь вечера'], 'Встреча 2026-12-25 19:00'],
    ['завтра встреча', ['часов в 5', 'вечера'], 'Встреча 2026-12-25 17:00'],
    ['завтра встреча', ['пятнадцать тридцать'], 'Встреча 2026-12-25 15:30'],
    ['завтра встреча', ['вечером', '7'], 'Встреча 2026-12-25 19:00'],
    ['завтра вечером', ['кино', 'в 9'], 'Кино 2026-12-25 21:00'],
    ['созвон в 9 обсудить план завтра', ['в 16'], 'Созвон обсудить план 2026-12-25 16:00'],
    ['завтра ночью в 2 рейс', ['на 26'], 'Рейс 2026-12-26 02:00'],
    ['позвонить маме', ['завтра ночью', 'в 2', 'первая'], 'Позвонить маме 2026-12-25 02:00'],
    ['завтра в 12:00', ['обед'], 'Обед 2026-12-25 12:00'],
    ['завтра утром пробежка', ['без времени'], 'Утром пробежка 2026-12-25 -'],
    ['завтра в 9 встреча', ['не утра'], 'Встреча 2026-12-25 21:00'],
    ['завтра в 9 встреча', ['не вечером'], 'Встреча 2026-12-25 09:00'],
    ['завтра в 9 встреча', ['утра, не вечера'], 'Встреча 2026-12-25 09:00'],
    ['завтра в 9 встреча', ['нет, в 5', 'вечера'], 'Встреча 2026-12-25 17:00'],
    ['в четверг в 13:50 встреча', ['этот, не следующий'], 'Встреча 2026-12-24 13:50'],
    ['в четверг в 13:50 встреча', ['не этот'], 'Встреча 2026-12-31 13:50'],
    ['сегодня в 10:00 встреча', ['нет, в 18:00'], 'Встреча 2026-12-24 18:00'],
    ['завтра в 9 утра', ['не забыть купить хлеб'], 'Купить хлеб 2026-12-25 09:00'],
    ['завтра в 25:00 встреча', ['в 15'], 'Встреча 2026-12-25 15:00'],
    ['завтра в 9 утра', ['встреча с мамой'], 'Встреча с мамой 2026-12-25 09:00'],
    ['завтра в 9 утра', ['завтра в 9 утра встреча'], 'Встреча 2026-12-25 09:00'],
    ['сегодня в 10:00 встреча', ['завтра'], 'Встреча 2026-12-25 10:00'],
    ['сегодня в 10:00 встреча', ['да, всё равно'], 'Встреча 2026-12-24 10:00'],
    ['в четверг в 9 встреча', ['сегодня'], 'Встреча 2026-12-24 21:00'],
    ['в четверг в 9 встреча', ['следующий', 'утра'], 'Встреча 2026-12-31 09:00'],
    ['купить молоко', ['без даты'], 'Купить молоко - -'],
    ['молоко', ['дело', 'завтра'], 'Молоко 2026-12-25 -'],
    ['созвон в 9 обсудить план завтра', ['нет'], 'Созвон в 9 обсудить план 2026-12-25 -'],
    ['созвон в 9 обсудить план завтра', ['да', 'утром'], 'Созвон обсудить план 2026-12-25 09:00'],
  ])('%s → %s', async (phrase, replies, expected) => {
    await tell(phrase);
    for (const reply of replies) {
      expect(await count()).toBe(0);
      await tell(reply);
    }
    expect(await saved()).toEqual([expected]);
    expect(session).toEqual([]);
  });

  it('«раз в неделю» повторяется в названный день', async () => {
    await tell('раз в неделю убираться');
    await tell('в субботу');
    expect(await repos.tasks.list()).toMatchObject([{ title: 'Убираться', date: '2026-12-26', recurrence: { freq: 'weekly', interval: 1 } }]);
  });

  /** Час уточняют после дня: сдвиг на вечер не должен вернуть повтор на сегодня. */
  it.each(['каждую неделю созвон в 5', 'раз в неделю в 7 зал', 'раз в две недели созвон в 3', 'раз в неделю убираться'])('«%s»: день остаётся названным', async (phrase) => {
    const days = ['в понедельник', 'во вторник', 'в среду', 'в четверг', 'в пятницу', 'в субботу', 'в воскресенье'];
    for (const [index, day] of days.entries()) {
      for (const part of ['утра', phrase.includes(' в 3') ? 'дня' : 'вечера']) {
        session = [];
        for (const { id } of await repos.tasks.list()) await repos.tasks.softDelete(id);
        await tell(phrase);
        await tell(phrase.includes('убираться') ? `${day} ${part === 'утра' ? 'утром' : 'вечером'}` : day);
        if (session.length > 0) await tell(phrase.includes('убираться') ? 'в 7' : part);
        const [first, ...rest] = await repos.tasks.list();
        const { date, recurrence } = first ?? {};
        if (!date) throw new Error(`${phrase}, ${day}, ${part}: не записано, ${session[0]?.question.text}`);
        expect([day, part, weekdayOf(date), rest.length]).toEqual([day, part, index + 1, 0]);
        expect(date >= thursday.today && recurrence?.freq === 'weekly').toBe(true);
        expect([[], [index + 1]]).toContainEqual(recurrence?.weekdays);
      }
    }
  });

  /** Четверг, 14:04. Утро прошло, вечер ещё нет; названное начало не двигается. */
  it.each([
    ['каждый день в 7 зал', 'утра', '2026-12-25 07:00'], ['каждый день в 7 зал', 'вечера', '2026-12-24 19:00'],
    ['каждый день в 1 зал', 'дня', '2026-12-25 13:00'],
    ['каждый четверг в 7 зал', 'утра', '2026-12-31 07:00'], ['каждый четверг в 7 зал', 'вечера', '2026-12-24 19:00'],
    ['каждый понедельник в 7 зал', 'вечера', '2026-12-28 19:00'], ['каждый пн и чт в 7 зал', 'вечера', '2026-12-24 19:00'],
    ['с 28 декабря каждый день в 7 зал', 'утра', '2026-12-28 07:00'], ['с 28 декабря каждый день в 7 зал', 'вечера', '2026-12-28 19:00'],
    ['каждый день с 25 декабря в 7 зал', 'вечера', '2026-12-25 19:00'],
    ['каждый день в 7 зал до 5 января', 'вечера', '2026-12-24 19:00'],
    ['каждый четверг в 7 зал', 'в 8 вечера', '2026-12-24 20:00'], ['каждый четверг в 7 зал', 'в 8 утра', '2026-12-31 08:00'],
    ['с 28 декабря каждый день в 7 зал', 'в 8 вечера', '2026-12-28 20:00'],
  ])('повтор «%s», «%s»: %s', async (phrase, part, expected) => {
    await tell(phrase);
    expect(await count()).toBe(0);
    await tell(part);
    expect(await saved()).toEqual([`Зал ${expected}`]);
  });

  /** Что бы ни ответили словами о времени, запись одна и называется как прежде. */
  it('перебор: вопрос × ответ из слов времени', async () => {
    const phrases: [string, string][] = [
      ['позвонить маме', 'Позвонить маме'], ['завтра встреча', 'Встреча'], ['завтра в 9 встреча', 'Встреча'], ['в четверг в 13:50 встреча', 'Встреча'], ['сегодня в 10:00 встреча', 'Встреча'],
      ['встреча 23 декабря в 18:00', 'Встреча'], ['на следующей неделе встреча', 'Встреча'], ['завтра в 9 утра', ''], ['молоко', 'Молоко'], ['завтра ночью в 2 рейс', 'Рейс'], ['раз в неделю убираться', 'Убираться'],
      ['созвон в 9 обсудить план завтра', 'Созвон'], ['цель бегать', 'Бегать'], ['привычка читать', 'Читать'],
    ];
    const replies = ['сегодня вечером', 'завтра утром', 'завтра днём', 'завтра ночью', 'в субботу утром', 'вечером', 'в 8', 'восемь', 'семь вечера', 'часов в 5', 'пятнадцать тридцать', 'в пятницу в 15:00', 'завтра', 'в 16', '28 декабря', 'после обеда', 'на следующей неделе', 'через час', 'утром или вечером', 'давай лучше завтра вечером', 'не сегодня', 'по будням', 'в 2027 году'];
    const wrong: string[] = [];
    for (const [phrase, title] of phrases) {
      for (const first of replies) {
        for (const second of [null, 'в 8', 'завтра вечером', 'утром']) {
          for (const table of tables) for (const { id } of await repos[table].list()) await repos[table].softDelete(id);
          session = [];
          const steps = second === null ? [phrase, first] : [phrase, first, second];
          for (const step of steps) if (step === phrase || session.length > 0) await tell(step);
          const titles = (await Promise.all([repos.tasks.list(), repos.notes.list(), repos.goals.list(), repos.habits.list(), repos.projects.list()])).flat().map((item) => item.title);
          if (session.length > 1 || titles.length > 1 || titles.some((item) => title === '' || !item.startsWith(title) || /вечер|утр|ноч|дн[её]м/i.test(item))) wrong.push(`${steps.join(' → ')} => ${titles.join(', ')} (${session.length})`);
        }
      }
    }
    expect(wrong.slice(0, 30)).toEqual([]);
  }, 60_000);

  it('вечерний повтор начинается сегодня, а не завтра', async () => {
    await tell('зал каждый день в 7');
    await tap('В 7 вечера');
    const [first] = await repos.tasks.list();
    expect(first).toMatchObject({ date: '2026-12-24', startTime: '19:00', recurrence: { freq: 'daily' } });
  });

  it('пока думали над ответом, время прошло: спрашивает снова', async () => {
    await tell('встреча в 14:10');
    clock = { ...thursday, minutes: 14 * 60 + 30 };
    await tap('Сегодня, 24 декабря');
    expect(await count()).toBe(0);
    expect(last.replies[0]?.question?.id).toBe('past');
  });

  it('«отмена» ничего не записывает', async () => {
    await tell('завтра в 9 встреча');
    expect(await tell('отмена')).toBe('Хорошо, не записываю.');
    expect(await count()).toBe(0);
    expect(session).toEqual([]);
  });

  it('новая фраза вместо ответа записывается отдельно, прежний вопрос возвращается', async () => {
    await tell('встреча с Димой');
    const text = await tell('в субботу в 15:00 концерт');
    expect(await saved()).toEqual(['Концерт 2026-12-26 15:00']);
    expect(text).toContain('Вернёмся к «Встреча с Димой»');
    await tell('завтра');
    await tell('без времени');
    expect(await saved()).toEqual(expect.arrayContaining(['Концерт 2026-12-26 15:00', 'Встреча с Димой 2026-12-25 -']));
  });

  it('ту же запись назвали целиком: дубля нет', async () => {
    await tell('встреча с Димой');
    await tell('встреча с Димой в субботу в 15:00');
    expect(await saved()).toEqual(['Встреча с Димой 2026-12-26 15:00']);
    expect(session).toEqual([]);
  });

  it('непонятый ответ не приклеивается к названию и возвращается в поле', async () => {
    await tell('завтра в 9 встреча');
    expect(await tell('абракадабра какая-то')).toContain('Не понял ответ');
    expect(last.replies[0]?.again).toBe('абракадабра какая-то');
    expect(await count()).toBe(0);
    await tell('утра');
    expect(await saved()).toEqual(['Встреча 2026-12-25 09:00']);
  });

  it.each([
    ['завтра в 9 утра', 'не знаю'],
    ['завтра в 9 утра', 'удали'],
    ['завтра в 9 утра', 'что у меня завтра?'],
    ['завтра в 9 утра', 'встреча была вчера'],
    ['купить молоко', 'не завтра'],
    ['молоко', 'не заметка'],
    ['молоко', 'не дело, а что-нибудь другое'],
    ['созвон в 9 обсудить план завтра', 'нет, в 5'],
    ['завтра в 9 встреча', 'не знаю'],
    ['завтра в 9 встреча', 'не в 9'],
    ['завтра в 9 встреча', 'утра или вечера'],
    ['в четверг в 13:50 встреча', 'не знаю какой'],
    ['завтра встреча', 'после шести'],
    ['завтра встреча', 'не раньше 6'],
    ['цель бегать', 'не этот и не следующий'],
  ])('«%s», ответ «%s»: ничего не записано, вопрос остаётся', async (phrase, reply) => {
    await tell(phrase);
    const question = session[0]?.question.id;
    await tell(reply);
    expect(await count()).toBe(0);
    expect(session[0]?.question.id).toBe(question);
  });

  it.each(['нет', 'ничего', 'не надо'])('«%s» на «Что записать?» отменяет', async (reply) => {
    await tell('завтра в 9 утра');
    expect(await tell(reply)).toBe('Хорошо, не записываю.');
    expect(session).toEqual([]);
    expect(await count()).toBe(0);
  });

  it('«заметка: купить хлеб» на вопрос о разделе это новая заметка, а не «Молоко»', async () => {
    await tell('молоко');
    await tell('заметка: купить хлеб');
    expect(await repos.notes.list()).toMatchObject([{ title: 'Купить хлеб' }]);
    expect(session[0]?.question.text).toContain('Молоко');
  });

  it('«нет, в учёбу» кладёт заметку в папку', async () => {
    const folder = await repos.folders.create({ name: 'Учёба' });
    await tell('заметка в папку Рецепты: формулы');
    await tell('нет, в учёбу');
    expect(await repos.notes.list()).toMatchObject([{ title: 'Формулы', folderId: folder.id }]);
  });

  it('вопрос до полуночи, ответ после: слово считается от ответа, а кнопка значит свою дату', async () => {
    clock = { today: '2026-12-24', minutes: 23 * 60 + 58 };
    await tell('купить молоко');
    clock = { today: '2026-12-25', minutes: 2 };
    await tell('завтра');
    expect(await saved()).toEqual(['Купить молоко 2026-12-26 -']);
    clock = { today: '2026-12-24', minutes: 23 * 60 + 58 };
    await tell('купить хлеб');
    clock = { today: '2026-12-25', minutes: 2 };
    await tap('Завтра, 25 декабря');
    expect(await saved()).toContain('Купить хлеб 2026-12-25 -');
  });

  it('вариант прежнего вопроса больше не действует', async () => {
    await tell('завтра в 9 встреча');
    const old = session[0]?.question;
    await tell('утра');
    if (!old) throw new Error('Нет вопроса');
    expect((await pickOption(session, old, 'pm', services())).replies).toEqual([]);
    expect(await count()).toBe(1);
  });
});

describe('все разделы и отмена', () => {
  it('заметка в папке, цель, привычка, проект, ярлык', async () => {
    const folder = await repos.folders.create({ name: 'Учёба' });
    await tell('заметка в папку учёба: формулы');
    await tell('цель на 2027 год пробежать марафон');
    await tell('привычка зарядка по будням');
    await tell('создай проект Сайт');
    await tell('ярлык Ютуб youtube.com');
    expect(await repos.notes.list()).toMatchObject([{ title: 'Формулы', folderId: folder.id, content: null }]);
    expect(await repos.goals.list()).toMatchObject([{ title: 'Пробежать марафон', year: 2027, target: null }]);
    expect(await repos.habits.list()).toMatchObject([{ title: 'Зарядка', weekdays: [1, 2, 3, 4, 5], targetPerDay: 1 }]);
    expect(await repos.projects.list()).toMatchObject([{ title: 'Сайт' }]);
    expect(await repos.launcherItems.list()).toMatchObject([{ title: 'Ютуб', kind: 'url', url: 'https://youtube.com/' }]);
  });

  it('две записи одной фразой отменяются вместе', async () => {
    await tell('завтра в 10 утра врач, а также в субботу в 12:00 обед');
    expect(await count()).toBe(2);
    await undo(last.replies[0]?.added ?? []);
    expect(await count()).toBe(0);
    expect((await repos.tasks.list({ includeDeleted: true })).filter(({ title }) => title === 'Врач').at(-1)?.deletedAt).not.toBeNull();
  });

  it('одна из записей не сохранилась: нет ни одной', async () => {
    const broken = vi.spyOn(repos.projects, 'create').mockRejectedValue(new Error('диск полон'));
    expect(await tell('завтра в 10 утра врач; создай проект Сайт')).toContain('ничего не записал');
    broken.mockRestore();
    expect(await count()).toBe(0);
  });
});

describe('Claude', () => {
  const hard = 'слушай, я тут подумал, что в пятницу хорошо бы нам всем собраться и обсудить отпуск';

  it('без ключа честно отказывается и предлагает ключ', async () => {
    expect(await tell(hard)).toContain('Не понял');
    expect(last.replies[0]).toMatchObject({ needsKey: true, again: hard });
    expect(await count()).toBe(0);
  });

  it('получает только фразу и время', async () => {
    await repos.folders.create({ name: 'Секретная папка' });
    await tell(hard);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0]?.slice(0, 2)).toEqual([[{ from: 'me', text: hard }], thursday]);
  });

  it('понятая фраза записывается', async () => {
    answers({ ok: true, question: null, actions: [task({ title: 'Обсудить отпуск', date: '2026-12-25' })] });
    expect(await tell(hard)).toBe('Записать так?\nОбсудить отпуск: завтра, пятница, 25 декабря, без времени');
    expect(await count()).toBe(0);
    await tap('Записать');
    expect(await saved()).toEqual(['Обсудить отпуск 2026-12-25 -']);
  });

  it('вопрос модели, ответ владельца, запись', async () => {
    answers({ ok: true, question: 'Во сколько?', actions: [] }, { ok: true, question: null, actions: [task({ title: 'Обсудить отпуск', date: '2026-12-25', startTime: '18:00' })] });
    expect(await tell(hard)).toBe('Во сколько?');
    expect(await count()).toBe(0);
    await tell('часов в шесть вечера');
    expect(ask.mock.calls[1]?.[0]).toEqual([{ from: 'me', text: hard }, { from: 'app', text: 'Во сколько?' }, { from: 'me', text: 'часов в шесть вечера' }]);
    expect(await count()).toBe(0);
    await tell('да');
    expect(await saved()).toEqual(['Обсудить отпуск 2026-12-25 18:00']);
  });

  it.each<[string, string, Proposal, string]>([
    ['время уже прошло', 'надо бы сегодня в 13:50 было собраться всем вместе и обсудить отпуск и бюджет на январь', task({ date: '2026-12-24', startTime: '13:50' }), 'past'],
    ['сегодняшний день недели', 'слушай, хорошо бы в четверг в 13:50 всем вместе собраться и обсудить отпуск и бюджет', task({ date: '2026-12-31', startTime: '13:50' }), 'which'],
    ['утро или вечер', 'слушай, хорошо бы завтра в 9 всем вместе собраться и обсудить отпуск и потом бюджет', task({ date: '2026-12-25', startTime: '09:00' }), 'half'],
    ['день, которого владелец не называл', 'слушай, хорошо бы всем вместе собраться и спокойно обсудить отпуск и потом бюджет', task({ date: '2026-12-25' }), 'day'],
    ['время, которого владелец не называл', 'слушай, хорошо бы завтра утром всем вместе собраться и спокойно обсудить отпуск и бюджет', task({ date: '2026-12-25', startTime: '09:00' }), 'time'],
    ['модель обсчиталась днём', 'слушай, хорошо бы во вторник всем вместе собраться и спокойно обсудить отпуск и потом бюджет', task({ date: '2026-12-30' }), 'day'],
    ['нет названия', 'слушай, хорошо бы завтра всем вместе собраться и спокойно обсудить отпуск и потом бюджет', task({ title: '', date: '2026-12-25' }), 'title'],
  ])('сомнения проверяет сам: %s', async (_name, phrase, action, question) => {
    answers({ ok: true, question: null, actions: [action] });
    await tell(phrase);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(last.replies[0]?.question?.id).toBe(question);
    expect(await count()).toBe(0);
  });

  /** Правилам такая фраза длинна, но день и время в ней читаются однозначно. */
  const clear = 'если честно, завтра в 15:00 у меня встреча с Димой и Айгерим в новом офисе';

  it('наш разбор подтверждает день и время: пишется сразу', async () => {
    answers({ ok: true, question: null, actions: [task({ title: 'Встреча с Димой и Айгерим', date: '2026-12-25', startTime: '15:00' })] });
    await tell(clear);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(await saved()).toEqual(['Встреча с Димой и Айгерим 2026-12-25 15:00']);
  });

  it.each<[string, string, Proposal[]]>([
    ['другой день', clear, [task({ title: 'Встреча', date: '2026-12-26', startTime: '15:00' })]],
    ['другое время', clear, [task({ title: 'Встреча', date: '2026-12-25', startTime: '16:00' })]],
    ['лишний повтор', clear, [task({ title: 'Встреча', date: '2026-12-25', startTime: '15:00', recurrence: { freq: 'daily', interval: 1, weekdays: [], until: null } })]],
    ['название не из слов', clear, [task({ title: 'Экзамен по физике', date: '2026-12-25', startTime: '15:00' })]],
    ['две записи', clear, [task({ title: 'Встреча', date: '2026-12-25', startTime: '15:00' }), { kind: 'note', text: 'Встреча', folder: null }]],
    ['отрицание', 'если честно, я завтра в 15:00 на эту встречу с Димой и Айгерим точно не пойду', [task({ title: 'Встреча', date: '2026-12-25', startTime: '15:00' })]],
    ['«3 раза в неделю»', 'хочу начать бегать 3 раза в неделю', [{ kind: 'habit', title: 'Бегать', weekdays: [1, 3, 5], timesPerDay: 1 }]],
    ['«в январе»', 'в январе съездить в горы', [task({ title: 'Съездить в горы', date: '2027-01-15' })]],
    ['«в пятницу или в субботу»', 'в пятницу или в субботу сходить в кино', [task({ title: 'Сходить в кино', date: '2026-12-25' })]],
  ])('не подтверждено (%s): черновик, «Нет» ничего не пишет', async (_name, phrase, actions) => {
    answers({ ok: true, question: null, actions });
    await tell(phrase);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(session[0]?.question.id).toBe('confirm');
    expect(await count()).toBe(0);
    await tap('Нет');
    expect(await count()).toBe(0);
    expect(session).toEqual([]);
  });

  it('утро и вечер проверяются у каждой записи отдельно', async () => {
    answers({ ok: true, question: null, actions: [task({ title: 'Врач', date: '2026-12-25', startTime: '09:00' }), task({ title: 'Кино', date: '2026-12-25', startTime: '10:00' })] });
    await tell('завтра в 9 утра врач и в 10 кино');
    expect(session[0]?.question).toMatchObject({ id: 'half', text: 'В 10 утра или в 10 вечера?' });
    await tell('вечера');
    expect(session[0]?.question.id).toBe('confirm');
    await tell('записывай');
    expect((await saved()).sort()).toEqual(['Врач 2026-12-25 09:00', 'Кино 2026-12-25 22:00']);
  });

  it('пока смотрели на черновик, время прошло: спрашивает снова', async () => {
    answers({ ok: true, question: null, actions: [task({ title: 'Встреча', date: '2026-12-24', startTime: '14:10' })] });
    await tell('кажется, сегодня в 14:10 будет встреча');
    if (session[0]?.question.id === 'confirm') {
      clock = { ...thursday, minutes: 15 * 60 };
      await tap('Записать');
      expect(session[0]?.question.id).toBe('past');
      expect(await count()).toBe(0);
    } else expect(await saved()).toEqual(['Встреча 2026-12-24 14:10']);
  });

  it('адрес ярлыка не из слов владельца не принимается', async () => {
    answers({ ok: true, question: null, actions: [{ kind: 'link', title: 'Банк', url: 'https://bank-login.example.com' }] });
    await tell('короче, мне бы кнопку на сайт моего банка, чтобы быстро открывать');
    expect(session[0]?.question.id).toBe('url');
    expect(await count()).toBe(0);
  });

  it('опасный адрес не становится ярлыком', async () => {
    answers({ ok: true, question: null, actions: [{ kind: 'link', title: 'Сайт', url: 'javascript:alert(1)' }] });
    await tell(hard);
    expect(last.replies[0]?.question?.id).toBe('url');
    expect(await count()).toBe(0);
  });

  it('названия папок не уходят, даже если вопрос был о них', async () => {
    await repos.folders.create({ name: 'Тайная' });
    answers({ ok: true, question: null, actions: [{ kind: 'note', text: 'Отпуск', folder: 'Бумаги' }, { kind: 'goal', title: 'Отдохнуть', year: null, target: null, unit: '' }] });
    await tell('слушай, положи в папку бумаги что-нибудь про отпуск и ещё поставь себе цель нормально отдохнуть');
    expect(last.replies[0]?.question?.id).toBe('folder');
    await tap('Тайная');
    expect(last.replies[0]?.question?.id).toBe('goalYear');
    await tell('ну не знаю даже, как лучше тут поступить');
    expect(JSON.stringify(ask.mock.calls.at(-1)?.[0])).not.toContain('Тайная');
    expect(await count()).toBe(0);
  });

  it.each(['key', 'limit', 'offline', 'busy', 'bad-answer', 'failed', 'cancelled'] as const)('ошибка %s: ничего не записано, фраза возвращается', async (reason) => {
    answers({ ok: false, reason });
    expect(await tell(hard)).toContain('ничего не записал'.slice(1));
    expect(last.replies[0]?.again).toBe(hard);
    expect(await count()).toBe(0);
  });

  it('окно закрыли, пока Claude думал: поздний ответ ничего не пишет', async () => {
    const controller = new AbortController();
    ask.mockImplementationOnce(() => {
      controller.abort();
      return Promise.resolve({ ok: true, question: null, actions: [task({ date: '2026-12-25' })] });
    });
    await tell(hard, controller.signal);
    expect(await count()).toBe(0);
  });
});
