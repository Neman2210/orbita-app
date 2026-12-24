import { formatWeekday, fromMinutes, parseIsoDate } from '@/lib/date';
import type { Clock } from './draft';
import { readKey } from './keys';
import { modelReplySchema, type Proposal } from './schema';

/** Одна реплика уточнения. Названий папок и записей владельца здесь не бывает. */
export interface Turn {
  from: 'me' | 'app';
  text: string;
}

export type ClaudeAnswer =
  | { ok: true; actions: Proposal[]; question: string | null }
  | { ok: false; reason: 'no-key' | 'key' | 'limit' | 'offline' | 'busy' | 'slow' | 'cancelled' | 'bad-answer' | 'failed' };

export type AskClaude = (turns: readonly Turn[], clock: Clock, signal: AbortSignal) => Promise<ClaudeAnswer>;

const instructions = `Ты превращаешь фразу владельца личного органайзера в записи. Фраза на русском, часто продиктована голосом.

Верни actions: список новых записей.
- task: дело или встреча. date, startTime, endTime заполняй, только если они сказаны; иначе null. recurrence только для повторов: freq, interval, weekdays (1 понедельник, 7 воскресенье, только для weekly), until. У повтора date это первый день.
- note: заметка. text это сам текст, folder это название папки, если владелец его назвал, иначе null.
- goal: цель на год. year, target, unit только сказанные, иначе null, null и пустая строка.
- habit: привычка. weekdays это дни недели, null, если дни не сказаны. timesPerDay по умолчанию 1.
- project: проект. link: ярлык на сайт, url null, если адреса нет.

Название пиши коротко, словами владельца, с большой буквы, без даты и времени. Одна фраза может дать несколько записей.
Ничего не придумывай. Если фразу можно понять по-разному или не хватает важного (какой день, утро или вечер, что именно записать), верни пустой actions и один короткий вопрос на «ты» в question. Иначе question null.
Ты только добавляешь. Если просят изменить, удалить, найти или ответить на вопрос, верни пустой actions и question null.`;

/** Весь разговор с сервером вместе с повтором и паузой, которую он просит (`retry-after`). */
const patience = 25_000;

async function loadSdk() {
  const [{ Anthropic }, { zodOutputFormat }] = await Promise.all([import('@anthropic-ai/sdk'), import('@anthropic-ai/sdk/helpers/zod')]);
  return { Anthropic, zodOutputFormat };
}

/**
 * Разбирает фразу через Claude по ключу владельца. Уходят только реплики этого уточнения, дата и время.
 * SDK загружается при первом обращении. Ошибки не пишутся в журнал: в них может быть текст запроса.
 */
export const askClaude: AskClaude = async (turns, clock, signal) => {
  if (signal.aborted) return { ok: false, reason: 'cancelled' };
  const controller = new AbortController();
  let stop: (answer: ClaudeAnswer) => void = () => undefined;
  // SDK может спать до повтора и не слышать отмену, поэтому ответ по сроку не ждёт его.
  const stopped = new Promise<ClaudeAnswer>((resolve) => (stop = resolve));
  const cancel = () => stop({ ok: false, reason: 'cancelled' });
  const timer = setTimeout(() => stop({ ok: false, reason: 'slow' }), patience);
  signal.addEventListener('abort', cancel);
  try {
    return await Promise.race([request(turns, clock, controller.signal), stopped]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
    controller.abort();
  }
};

const request: AskClaude = async (turns, { today, minutes }, signal) => {
  const apiKey = await readKey();
  if (!apiKey) return { ok: false, reason: 'no-key' };
  if (!navigator.onLine) return { ok: false, reason: 'offline' };
  const loaded = await loadSdk().catch(() => null);
  if (!loaded) return { ok: false, reason: 'failed' };
  if (signal.aborted) return { ok: false, reason: 'cancelled' };
  const { Anthropic, zodOutputFormat } = loaded;
  try {
    const client = new Anthropic({
      apiKey,
      authToken: null,
      baseURL: 'https://api.anthropic.com',
      // Ключ принадлежит владельцу и лежит на его устройстве: другого сервера у приложения нет.
      dangerouslyAllowBrowser: true,
      timeout: 20_000,
      maxRetries: 1,
      logLevel: 'off',
      openTelemetry: false,
    });
    const { type, schema } = zodOutputFormat(modelReplySchema);
    const response = await client.messages.create(
      {
        model: 'claude-haiku-5-5',
        // Сюда входят и размышления модели.
        max_tokens: 4096,
        system: `${instructions}\n\nСейчас ${formatWeekday(parseIsoDate(today))}, ${today}, ${fromMinutes(minutes)}.`,
        messages: turns.map(({ from, text }) => ({ role: from === 'me' ? ('user' as const) : ('assistant' as const), content: text })),
        output_config: { effort: 'low', format: { type, schema } },
      },
      { signal },
    );
    if (signal.aborted) return { ok: false, reason: 'cancelled' };
    // Отказ, обрыв по длине, несоответствие схеме: такому ответу не верим целиком.
    if (response.stop_reason !== 'end_turn') return { ok: false, reason: 'bad-answer' };
    const text = response.content.map((block) => (block.type === 'text' ? block.text : '')).join('');
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return { ok: false, reason: 'bad-answer' };
    }
    const reply = modelReplySchema.safeParse(json);
    return reply.success ? { ok: true, actions: reply.data.actions, question: reply.data.question || null } : { ok: false, reason: 'bad-answer' };
  } catch (error) {
    if (signal.aborted || error instanceof Anthropic.APIUserAbortError) return { ok: false, reason: 'cancelled' };
    if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) return { ok: false, reason: 'key' };
    if (error instanceof Anthropic.RateLimitError || (error instanceof Anthropic.APIError && error.type === 'billing_error')) return { ok: false, reason: 'limit' };
    if (error instanceof Anthropic.APIConnectionError) return { ok: false, reason: 'offline' };
    if (error instanceof Anthropic.InternalServerError) return { ok: false, reason: 'busy' };
    return { ok: false, reason: 'failed' };
  }
};
