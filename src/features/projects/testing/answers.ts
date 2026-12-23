/**
 * Ответы GitHub REST и YouTube Data API v3 для тестов. Поля по официальной документации
 * (docs.github.com/rest/repos, /releases, /commits; developers.google.com/youtube/v3/docs), имена и цифры выдуманы.
 */
export interface DemoReply {
  status?: number;
  headers?: Record<string, string>;
  body: unknown;
}

const limitHeaders = (remaining: number, reset = Date.now() + 1_800_000): Record<string, string> => ({
  'x-ratelimit-limit': '60',
  'x-ratelimit-remaining': String(remaining),
  'x-ratelimit-used': String(60 - remaining),
  'x-ratelimit-resource': 'core',
  'x-ratelimit-reset': String(Math.ceil(reset / 1000)),
});

export const githubRepo = (stars = 128, full = 'Sputnik-Lab/Antenna'): DemoReply => ({
  headers: limitHeaders(57),
  body: {
    id: 1000001,
    name: full.split('/')[1],
    full_name: full,
    private: false,
    html_url: `https://github.com/${full}`,
    description: 'Выдуманный репозиторий',
    stargazers_count: stars,
    watchers_count: stars,
    forks_count: 14,
    open_issues_count: 6,
    default_branch: 'main',
    archived: false,
    pushed_at: '2026-12-22T09:30:00Z',
  },
});

const release = (tag: string, extra: object = {}) => ({
  tag_name: tag,
  name: `Антенна ${tag}`,
  draft: false,
  prerelease: false,
  html_url: `https://github.com/Sputnik-Lab/Antenna/releases/tag/${tag}`,
  created_at: '2026-12-10T08:00:00Z',
  published_at: '2026-12-10T08:15:00Z',
  ...extra,
});
export const githubReleases: DemoReply = {
  headers: limitHeaders(56),
  body: [release('v2.0.0-beta', { prerelease: true }), release('v1.4.0'), release('v1.3.0')],
};
export const githubCommits: DemoReply = {
  headers: limitHeaders(55),
  body: [
    {
      sha: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678',
      html_url: 'https://github.com/Sputnik-Lab/Antenna/commit/a1b2c3d4e5f60718293a4b5c6d7e8f9012345678',
      commit: {
        message: 'Точнее наводим антенну\n\nПодробности в описании.',
        author: { name: 'Тест', email: 'test@example.com', date: '2026-12-22T09:00:00Z' },
        committer: { name: 'Тест', email: 'test@example.com', date: '2026-12-22T09:25:00Z' },
      },
    },
  ],
};
export const githubEmptyCommits: DemoReply = { status: 409, body: { message: 'Git Repository is empty.', status: '409' } };
export const githubMissing: DemoReply = { status: 404, headers: limitHeaders(50), body: { message: 'Not Found', status: '404' } };
export const githubBadKey: DemoReply = { status: 401, body: { message: 'Bad credentials', status: '401' } };
export const githubLimit = (reset: number): DemoReply => ({
  status: 403,
  headers: limitHeaders(0, reset),
  body: { message: 'API rate limit exceeded for 192.0.2.1.' },
});
export const githubSecondaryLimit: DemoReply = {
  status: 429,
  headers: { ...limitHeaders(40), 'retry-after': '120' },
  body: { message: 'You have exceeded a secondary rate limit.' },
};

export const channelId = 'UCdemoOrbitaChannel00001';

export const youtubeChannel = (statistics: object = {}): DemoReply => ({
  body: {
    kind: 'youtube#channelListResponse',
    pageInfo: { totalResults: 1, resultsPerPage: 5 },
    items: [
      {
        kind: 'youtube#channel',
        id: channelId,
        snippet: { title: 'Орбитальная мастерская', customUrl: '@orbital-demo', publishedAt: '2024-02-01T10:00:00Z' },
        contentDetails: { relatedPlaylists: { likes: '', uploads: 'UUdemoOrbitaChannel00001' } },
        statistics: { viewCount: '48210', subscriberCount: '1240', hiddenSubscriberCount: false, videoCount: '37', ...statistics },
      },
    ],
  },
});
/** Скрытое число подписчиков: поле может прийти нулём или не прийти совсем. */
export const youtubeHidden = youtubeChannel({ subscriberCount: '0', hiddenSubscriberCount: true });
export const youtubeNothing: DemoReply = {
  body: { kind: 'youtube#channelListResponse', pageInfo: { totalResults: 0, resultsPerPage: 5 } },
};
const video = (videoId: string, title: string, videoPublishedAt?: string) => ({
  kind: 'youtube#playlistItem',
  snippet: { title, publishedAt: '2026-12-01T10:00:00Z' },
  contentDetails: { videoId, ...(videoPublishedAt ? { videoPublishedAt } : {}) },
});
export const youtubeVideos: DemoReply = {
  body: {
    kind: 'youtube#playlistItemListResponse',
    items: [
      video('demoVid0001', 'Собираем спутник из картона', '2026-12-18T12:00:00Z'),
      video('demoVid0002', 'Private video'),
      video('demoVid0003', 'Как ловить сигнал дома', '2026-12-20T12:00:00Z'),
    ],
  },
};
const youtubeError = (status: number, reason: string, detail?: string): DemoReply => ({
  status,
  body: {
    error: {
      code: status,
      message: 'Текст ошибки',
      errors: [{ message: 'Текст ошибки', domain: 'global', reason }],
      ...(detail
        ? { details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: detail, domain: 'googleapis.com' }] }
        : {}),
    },
  },
});
export const youtubeBadKey = youtubeError(400, 'badRequest', 'API_KEY_INVALID');
export const youtubeDisabled = youtubeError(403, 'accessNotConfigured', 'SERVICE_DISABLED');
export const youtubeQuota = youtubeError(403, 'quotaExceeded');
export const youtubeTooFast = youtubeError(403, 'rateLimitExceeded', 'RATE_LIMIT_EXCEEDED');
export const youtubeForbiddenChannel = youtubeError(403, 'channelForbidden');

/** Ответы по части адреса. Более длинные части стоят раньше. */
export type DemoApi = Record<string, DemoReply>;
export const demoApi = (): DemoApi => ({
  '/releases': githubReleases,
  '/commits': githubCommits,
  'api.github.com/repos/sputnik-lab/antenna': githubRepo(),
  '/youtube/v3/playlistItems': youtubeVideos,
  '/youtube/v3/channels': youtubeChannel(),
});
