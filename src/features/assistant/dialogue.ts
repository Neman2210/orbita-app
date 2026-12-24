import { choose, readAnswer } from './answers';
import type { AskClaude, ClaudeAnswer, Turn } from './claude';
import { finish, nextQuestion, settle, titleOf, type Clock, type Context, type Draft, type FolderName, type Question } from './draft';
import { draftsFromModel } from './fromModel';
import { isTimeOnly, isUnsure } from './guard';
import { readPhrase } from './rules';
import type { Action } from './schema';
import { word } from './speech';
import { describe, type Added } from './write';

/** Фраза, на которую ещё нет ответа. До ответа в базу ничего не пишется. */
export interface Pending {
  drafts: Draft[];
  /** О каком черновике вопрос. */
  index: number;
  question: Question;
  /** Что можно отправить в Claude: слова владельца и наши вопросы без названий папок. */
  turns: Turn[];
}
/** Последний вопрос сверху. Новая фраза вместо ответа откладывает прежний вопрос, а не стирает его. */
export type Session = readonly Pending[];

export interface Reply {
  text: string;
  question?: Question;
  added?: Added[];
  /** Предложить добавить ключ. */
  needsKey?: boolean;
  /** Вернуть в поле ввода: фразу стоит поправить. */
  again?: string;
}

export interface Services {
  clock: () => Clock;
  folders: () => Promise<FolderName[]>;
  ask: AskClaude;
  save: (actions: readonly Action[], today: string) => Promise<Added[]>;
  signal: AbortSignal;
}

export interface Outcome {
  session: Session;
  replies: Reply[];
}

const maxQuestions = 5;
const cancelWords = word('отмена|отмени|забудь|не\\s+надо|не\\s+нужно|не\\s+записывай|стоп|передумал[а]?');
const isCancel = (text: string) => text.trim().split(/\s+/).length <= 3 && cancelWords.test(text);

const failures: Record<Exclude<ClaudeAnswer, { ok: true }>['reason'], string> = {
  'no-key': 'Не понял фразу, ничего не записал. Скажи проще, например «встреча в пятницу в 15:00», или добавь ключ Claude в настройках: он разбирает сложное.',
  key: 'Сам не понял, а Claude не принял ключ. Проверь его в настройках. Ничего не записал.',
  limit: 'Сам не понял, а у Claude кончились деньги или запросы на ключе. Скажи проще или попробуй позже. Ничего не записал.',
  offline: 'Сам не понял, а до Claude не достучаться: нет сети. Скажи проще, например «встреча в пятницу в 15:00». Ничего не записал.',
  busy: 'Сам не понял, а Claude сейчас перегружен. Попробуй через минуту. Ничего не записал.',
  cancelled: 'Остановлено, ничего не записал.',
  'bad-answer': 'Не удалось разобрать фразу, ничего не записал. Скажи проще или раздели на две.',
  slow: 'Сам не понял, а Claude долго не отвечает. Скажи проще или попробуй позже. Ничего не записал.',
  failed: 'Сам не понял, а Claude не ответил. Скажи проще или попробуй ещё раз. Ничего не записал.',
};

const contextOf = async (services: Services): Promise<Context> => ({ clock: services.clock(), folders: await services.folders() });

/** Возвращает к отложенному вопросу. */
function resume(session: Session, replies: Reply[]): Outcome {
  const top = session[0];
  if (!top) return { session, replies };
  const title = top.drafts.map(titleOf).find(Boolean);
  return { session, replies: [...replies, { text: `Вернёмся${title ? ` к «${title}»` : ' к прошлому вопросу'}. ${top.question.text}`, question: top.question }] };
}

/** Спрашивает дальше или сохраняет, если вопросов не осталось. */
async function advance(drafts: Draft[], turns: Turn[], rest: Session, services: Services): Promise<Outcome> {
  const context = await contextOf(services);
  const settled = drafts.map((draft) => settle(draft, context));
  const questions = settled.map((draft) => nextQuestion(draft, context));
  const index = questions.findIndex((found) => found !== null);
  const question = questions[index];
  if (question) {
    const isPrivate = question.id === 'folder' || question.id === 'folderChoice';
    return { session: [{ drafts: settled, index, question, turns: isPrivate ? turns : [...turns, { from: 'app', text: question.text }] }, ...rest], replies: [{ text: question.text, question }] };
  }
  if (services.signal.aborted) return resume(rest, [{ text: failures.cancelled }]);
  if (settled.some(({ open }) => open.confirm)) {
    const lines = settled.map((draft) => describe(finish(draft), context.clock.today));
    const confirm: Question = {
      id: 'confirm',
      text: `Записать так?\n${lines.join('\n')}`,
      options: [
        { label: 'Записать', value: 'yes' },
        { label: 'Нет', value: 'no' },
      ],
    };
    return { session: [{ drafts: settled, index: 0, question: confirm, turns: [...turns, { from: 'app', text: confirm.text }] }, ...rest], replies: [{ text: confirm.text, question: confirm }] };
  }
  try {
    const added = await services.save(settled.map(finish), context.clock.today);
    return resume(rest, [{ text: added.length === 1 ? 'Добавил' : `Добавил записей: ${added.length}`, added }]);
  } catch {
    return resume(rest, [{ text: 'Не получилось сохранить, ничего не записал. Попробуй ещё раз.', again: turns[0]?.text ?? '' }]);
  }
}

async function viaClaude(turns: Turn[], rest: Session, services: Services): Promise<Outcome | ClaudeAnswer> {
  const clock = services.clock();
  const answer = await services.ask(turns, clock, services.signal);
  if (!answer.ok) return answer;
  if (services.signal.aborted) return { ok: false, reason: 'cancelled' };
  if (answer.question !== null) {
    if (turns.filter(({ from }) => from === 'app').length >= maxQuestions) return { ok: false, reason: 'bad-answer' };
    const question: Question = { id: 'free', text: answer.question, options: [] };
    return { session: [{ drafts: [], index: 0, question, turns: [...turns, { from: 'app', text: question.text }] }, ...rest], replies: [{ text: question.text, question }] };
  }
  if (answer.actions.length === 0) return { ok: false, reason: 'bad-answer' };
  const phrases = turns.filter(({ from }) => from === 'me').map(({ text }) => text);
  return advance(draftsFromModel(answer.actions, phrases, clock), turns, rest, services);
}

const isOutcome = (result: Outcome | ClaudeAnswer): result is Outcome => 'session' in result;

async function startPhrase(text: string, rest: Session, services: Services): Promise<Outcome> {
  const reading = readPhrase(text, await contextOf(services));
  if (reading.type === 'say') return resume(rest, [{ text: reading.text, ...(reading.again && { again: text }) }]);
  const turns: Turn[] = [{ from: 'me', text }];
  if (reading.type === 'drafts') return advance(reading.drafts, turns, rest, services);
  const result = await viaClaude(turns, rest, services);
  if (isOutcome(result)) return result;
  const reason = result.ok ? 'failed' : result.reason;
  return resume(rest, [{ text: failures[reason], again: text, ...((reason === 'no-key' || reason === 'key') && { needsKey: true }) }]);
}

/** Ответ владельца на верхний вопрос применился: идём дальше с тем же черновиком. */
function applied(top: Pending, next: Draft | 'cancel', said: string, rest: Session, services: Services): Promise<Outcome> | Outcome {
  if (next === 'cancel') return resume(rest, [{ text: 'Хорошо, не записываю.' }]);
  const isPrivate = top.question.id === 'folder' || top.question.id === 'folderChoice';
  return advance(top.drafts.with(top.index, next), isPrivate ? top.turns : [...top.turns, { from: 'me', text: said }], rest, services);
}

const yes = /^(?:да|ага|угу|записать|запиши|записывай|верно|вс[её]\s+верно|так|ок|окей|хорошо)[\s,.!]*(?:записать|запиши|записывай|верно|так)?[\s.!]*$/iu;
const nope = /^(?:нет|неа|не\s+так|неверно|неправильно)[\s.!]*$/iu;

/** Ответ на «Записать так?». Черновик проверяется ещё раз: пока думали, время могло пройти. */
function confirmed(top: Pending, isYes: boolean, said: string, rest: Session, services: Services): Promise<Outcome> | Outcome {
  if (!isYes) return resume(rest, [{ text: 'Хорошо, не записываю. Скажи, как правильно.' }]);
  return advance(top.drafts.map(({ action, open }) => ({ action, open: { ...open, confirm: false } })), [...top.turns, { from: 'me', text: said }], rest, services);
}

/** Нажатие на вариант. Вариант старого вопроса уже не действует. */
export async function pickOption(session: Session, question: Question, value: string, services: Services): Promise<Outcome> {
  const [top, ...rest] = session;
  if (!top || top.question !== question) return { session, replies: [] };
  if (question.id === 'confirm') return confirmed(top, value === 'yes', question.options.find((option) => option.value === value)?.label ?? '', rest, services);
  const draft = top.drafts[top.index];
  const next = draft && choose(draft, question, value, await contextOf(services));
  const label = question.options.find((option) => option.value === value)?.label ?? '';
  return next ? applied(top, next, label, rest, services) : { session, replies: [] };
}

export async function say(session: Session, input: string, services: Services): Promise<Outcome> {
  const text = input.trim();
  const [top, ...rest] = session;
  if (!text) return { session, replies: [] };
  if (!top) return isCancel(text) ? { session, replies: [{ text: 'Сейчас нечего отменять. Записанное убирает кнопка «Отменить» под ним.' }] } : startPhrase(text, [], services);
  if (isCancel(text)) return resume(rest, [{ text: 'Хорошо, не записываю.' }]);

  if (top.question.id === 'confirm' && (yes.test(text) || nope.test(text))) return confirmed(top, yes.test(text), text, rest, services);

  const context = await contextOf(services);
  const reading = readPhrase(text, context);
  // «сегодня вечером» новой записью не бывает, о чём бы мы ни спрашивали.
  const isOwn = !isTimeOnly(text) && reading.type === 'drafts' && reading.own && reading.drafts.every((draft) => titleOf(draft) !== '');
  const draft = top.drafts[top.index];

  // «Не забыть купить хлеб» без дня это само название, а не новая фраза.
  const isWhole = isOwn && reading.drafts.some(({ action, open }) => action.kind !== 'task' || action.date !== null || action.startTime !== null || open.which !== undefined);
  if (top.question.id === 'title' && isWhole) {
    // На «Что записать?» повторили фразу целиком: прежний черновик был без названия, терять в нём нечего.
    return top.drafts.length === 1 ? startPhrase(text, rest, services) : startPhrase(text, session, services);
  }
  // «что у меня завтра?» и «удали» на вопрос «Что записать?»: отвечаем и ждём дальше.
  const reply = reading.type === 'say' ? reading.text : null;
  const answer = draft && top.question.id !== 'confirm' && readAnswer(draft, top.question, text, context);
  if (answer) return applied(top, answer, text, rest, services);
  if (isOwn) {
    // Ту же запись назвали заново, уже целиком: прежний вопрос больше не нужен.
    const titles = top.drafts.map((old) => titleOf(old).toLowerCase());
    const isRepeat = reading.drafts.some((fresh) => titles.includes(titleOf(fresh).toLowerCase()));
    return startPhrase(text, isRepeat ? rest : session, services);
  }

  if (reply !== null && !isUnsure(text)) return { session, replies: [{ text: `${reply} Вопрос прежний: ${top.question.text}`, question: top.question }] };

  if (top.question.id !== 'folder' && top.question.id !== 'folderChoice') {
    const result = await viaClaude([...top.turns, { from: 'me', text }], rest, services);
    if (isOutcome(result)) return result;
    if (!result.ok && result.reason !== 'no-key') {
      return { session, replies: [{ text: `${failures[result.reason]} Вопрос прежний: ${top.question.text}`, question: top.question, again: text }] };
    }
  }
  return { session, replies: [{ text: `Не понял ответ. ${top.question.text}`, question: top.question, again: text }] };
}
