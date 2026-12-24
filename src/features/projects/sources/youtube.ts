import { z } from '@/data';
import { getJson, oneLine, pauseUntil, type Reply } from './http';
import { failure, type Adapter, type LoadResult, type SourceItem } from './types';

const site = 'https://www.youtube.com';
const api = 'https://www.googleapis.com/youtube/v3';
const day = 86_400_000;

/** Числа приходят строками. */
const count = z
  .string()
  .regex(/^\d{1,15}$/)
  .transform(Number);
const channelsSchema = z.object({
  // Если ничего не найдено, поля нет совсем.
  items: z
    .array(
      z.object({
        id: z.string(),
        snippet: z.object({ title: z.string() }),
        statistics: z.object({
          viewCount: count.optional(),
          subscriberCount: count.optional(),
          hiddenSubscriberCount: z.boolean().default(false),
          videoCount: count.optional(),
        }),
        contentDetails: z.object({ relatedPlaylists: z.object({ uploads: z.string().optional() }) }).optional(),
      }),
    )
    .default([]),
});
const videosSchema = z.object({
  items: z
    .array(
      z.object({
        snippet: z.object({ title: z.string() }),
        contentDetails: z.object({
          videoId: z.string().regex(/^[\w-]{6,20}$/),
          // Нет у закрытых и удалённых видео.
          videoPublishedAt: z.iso.datetime({ offset: true }).optional(),
        }),
      }),
    )
    .default([]),
});
const reason = z.object({ reason: z.string().default('') });
const errorSchema = z.object({
  error: z.object({ errors: z.array(reason).default([]), details: z.array(reason).default([]) }),
});

/** Квота обновляется в полночь по тихоокеанскому времени. */
function quotaReset(): number {
  const clock = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/Los_Angeles',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const [hours = 0, minutes = 0] = clock.format(new Date()).split(':').map(Number);
  return Date.now() + day - (hours * 60 + minutes) * 60_000;
}

function refusal({ status, data }: Reply): LoadResult & { ok: false } {
  const { errors = [], details = [] } = errorSchema.safeParse(data).data?.error ?? {};
  const reasons = [...errors, ...details].map((item) => item.reason);
  const has = (pattern: RegExp) => reasons.some((text) => pattern.test(text));
  if (has(/^(quotaExceeded|dailyLimitExceeded)$/)) return failure('limit', pauseUntil(quotaReset(), day));
  if (status === 429 || has(/^(rateLimitExceeded|userRateLimitExceeded|RATE_LIMIT_EXCEEDED)$/)) {
    return failure('limit', pauseUntil(0, day));
  }
  // Неверный ключ приходит как 400, а выключенный API и ограничения ключа как 403.
  if (status === 401 || has(/^(API_KEY_.+|SERVICE_DISABLED|ACCESS_DENIED|CONSUMER_.+|keyInvalid|accessNotConfigured|forbidden)$/)) {
    return failure('key');
  }
  return failure(status === 403 || status === 404 ? 'missing' : 'failed');
}

const channelId = /^UC[\w-]{22}$/;
const handle = /^@[\p{L}\p{N}\p{M}._·-]{3,30}$/u;

function parse(input: string): string | null {
  let text = input.trim();
  try {
    text = decodeURIComponent(text);
  } catch {
    // Процент в тексте не кодировка: разбираем как есть.
  }
  const path = text.replace(/^(?:https?:\/\/)?(?:www\.|m\.)?youtube\.com\//i, '').split(/[?#]/)[0] ?? '';
  const isLink = path !== text;
  const [first = '', second = ''] = path.split('/');
  // `@scope/pkg` это пакет npm, а не канал.
  if (handle.test(first) && (isLink || !second)) return first.toLowerCase();
  if (channelId.test(first)) return first;
  if (isLink && first === 'channel' && channelId.test(second)) return second;
  if (isLink && first === 'user' && /^[\w-]{1,60}$/.test(second)) return `user/${second.toLowerCase()}`;
  return null;
}

const selector = (ref: string): [string, string] =>
  ref.startsWith('@') ? ['forHandle', ref] : ref.startsWith('user/') ? ['forUsername', ref.slice(5)] : ['id', ref];

export const youtube: Adapter = {
  id: 'youtube',
  title: 'YouTube',
  secret: 'youtube.key',
  needsKey: true,
  metrics: [
    {
      id: 'subscribers',
      title: 'Подписчики',
      short: 'подписчики',
      note: 'YouTube округляет подписчиков до трёх значащих цифр, поэтому линия идёт ступенями.',
    },
    { id: 'views', title: 'Просмотры', short: 'просмотры' },
    { id: 'videos', title: 'Видео', short: 'видео' },
  ],
  parse,
  pageUrl: (ref) => (channelId.test(ref) ? `${site}/channel/${ref}` : `${site}/${ref}`),
  async load(ref, key, signal) {
    if (!key) return failure('nokey');
    const ask = (method: string, query: Record<string, string>) =>
      getJson(`${api}/${method}?${new URLSearchParams(query).toString()}`, { 'x-goog-api-key': key }, signal, 'error');

    const [name, value] = selector(ref);
    const reply = await ask('channels', { part: 'snippet,statistics,contentDetails', [name]: value });
    if (!reply) return failure('offline');
    if (reply.status !== 200) return refusal(reply);
    const parsed = channelsSchema.safeParse(reply.data);
    if (!parsed.success) return failure('failed');
    const channel = parsed.data.items[0];
    if (!channel) return failure('missing');

    const { hiddenSubscriberCount: isHidden, subscriberCount, viewCount, videoCount } = channel.statistics;
    const values: Record<string, number> = {};
    if (!isHidden && subscriberCount !== undefined) values.subscribers = subscriberCount;
    if (viewCount !== undefined) values.views = viewCount;
    if (videoCount !== undefined) values.videos = videoCount;

    let items: SourceItem[] | null = [];
    let pausedUntil: number | null = null;
    const uploads = channel.contentDetails?.relatedPlaylists.uploads;
    if (uploads && videoCount !== 0) {
      const list = await ask('playlistItems', { part: 'snippet,contentDetails', playlistId: uploads, maxResults: '5' });
      const videos = list?.status === 200 ? videosSchema.safeParse(list.data).data?.items : undefined;
      items =
        videos
          ?.flatMap(({ snippet, contentDetails: { videoId, videoPublishedAt: at } }) =>
            at ? [{ kind: 'video' as const, title: oneLine(snippet.title), url: `${site}/watch?v=${videoId}`, at }] : [],
          )
          .sort((a, b) => Date.parse(b.at) - Date.parse(a.at)) ?? null;
      if (list && list.status !== 200) {
        const { error } = refusal(list);
        if (error.kind === 'limit') pausedUntil = error.retryAt;
      }
    }
    return {
      ok: true,
      data: {
        name: oneLine(channel.snippet.title) || ref,
        url: channelId.test(channel.id) ? `${site}/channel/${channel.id}` : `${site}/${ref}`,
        values,
        hidden: isHidden ? ['subscribers'] : [],
        items: items ?? [],
      },
      missed: items ? [] : ['video'],
      pausedUntil,
    };
  },
};
