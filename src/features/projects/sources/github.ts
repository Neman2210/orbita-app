import { z } from '@/data';
import { getJson, oneLine, pauseUntil, urlFrom, type Reply } from './http';
import { failure, type Adapter, type ItemKind, type SourceItem } from './types';

const site = 'https://github.com';
const api = 'https://api.github.com';
const hour = 3_600_000;

const count = z.number().int().nonnegative();
const repoSchema = z.object({
  full_name: z.string().min(1),
  html_url: z.string(),
  stargazers_count: count,
  forks_count: count,
  open_issues_count: count,
});
const releasesSchema = z.array(
  z.object({
    tag_name: z.string(),
    name: z.string().nullish(),
    html_url: z.string(),
    draft: z.boolean(),
    prerelease: z.boolean(),
    published_at: z.iso.datetime({ offset: true }).nullable(),
  }),
);
const signature = z.object({ date: z.iso.datetime({ offset: true }) }).nullish();
const commitsSchema = z.array(
  z.object({
    sha: z.string(),
    html_url: z.string(),
    commit: z.object({ message: z.string(), author: signature, committer: signature }),
  }),
);
const messageSchema = z.object({ message: z.string() });

/** Конец паузы по заголовкам или `null`, если лимит ещё есть. */
function limitOf(reply: Reply): number | null {
  const after = Number(reply.header('retry-after') ?? NaN);
  const reset = Number(reply.header('x-ratelimit-reset') ?? NaN);
  const refused = reply.status === 403 || reply.status === 429;
  if (refused && after > 0) return pauseUntil(Date.now() + after * 1000, 24 * hour);
  if (reply.header('x-ratelimit-remaining') === '0') return pauseUntil(reset > 0 ? reset * 1000 : 0, 1.1 * hour);
  const message = messageSchema.safeParse(reply.data).data?.message ?? '';
  if (reply.status === 429 || (refused && /rate limit/i.test(message))) return pauseUntil(0, hour);
  return null;
}

const owner = /^[a-z\d](?:[a-z\d-]{0,38})$/i;
const repo = /^(?!\.{1,2}$)[\w.-]{1,100}$/;

/** Служебные страницы самого GitHub: владельца с таким именем быть не может. */
const reserved = new Set(
  `about account apps codespaces collections contact customer-stories dashboard enterprise events explore features issues
   join login logout marketplace new notifications organizations orgs pricing pulls readme search security sessions settings
   signup site sponsors stars team topics trending users watching`.split(/\s+/),
);

function parse(input: string): string | null {
  const path = input
    .trim()
    .replace(/^git@github\.com:/i, '')
    .replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//i, '');
  const [first = '', second = ''] = path.split(/[?#]/)[0]?.split('/') ?? [];
  const name = second.replace(/\.git$/i, '');
  if (!owner.test(first) || reserved.has(first.toLowerCase()) || !repo.test(name)) return null;
  // Короткая запись это ровно owner/repo: иначе за неё сошёл бы путь с другого сайта.
  if (path === input.trim() && path.split('/').filter(Boolean).length !== 2) return null;
  // GitHub не различает регистр, а история цифр привязана к точной записи.
  return `${first}/${name}`.toLowerCase();
}

export const github: Adapter = {
  id: 'github',
  title: 'GitHub',
  secret: 'github.token',
  needsKey: false,
  // 60 запросов в час, по три на репозиторий.
  perHour: 20,
  metrics: [
    { id: 'stars', title: 'Звёзды', short: 'звёзды' },
    { id: 'forks', title: 'Форки', short: 'форки' },
    {
      id: 'openIssues',
      title: 'Открытые issues и PR',
      short: 'issues и PR',
      note: 'GitHub считает открытые issues и pull requests вместе.',
    },
  ],
  parse,
  pageUrl: (ref) => `${site}/${ref}`,
  async load(ref, key, signal) {
    const ask = (path: string) =>
      getJson(
        `${api}/repos/${ref}${path}`,
        {
          accept: 'application/vnd.github+json',
          'x-github-api-version': '2022-11-28',
          ...(key ? { authorization: `Bearer ${key}` } : {}),
        },
        signal,
        // Переименованный репозиторий GitHub отдаёт через перенаправление внутри своего адреса.
        'follow',
      );

    const main = await ask('');
    if (!main) return failure('offline');
    const paused = limitOf(main);
    if (main.status !== 200) {
      if (main.status === 401) return failure('key');
      if (paused !== null && main.status !== 404) return failure('limit', paused);
      return failure([403, 404, 451].includes(main.status) ? 'missing' : 'failed');
    }
    const parsed = repoSchema.safeParse(main.data);
    if (!parsed.success) return failure('failed');
    const { full_name: name, html_url: page, ...counts } = parsed.data;
    const url = urlFrom(site, page, `${site}/${ref}`);

    const items: SourceItem[] = [];
    const missed: ItemKind[] = [];
    let pausedUntil = paused;
    // Список вместо `releases/latest`: тот отвечает 404, если выпусков нет, и браузер пишет это в консоль как ошибку.
    if (pausedUntil === null) {
      const reply = await ask('/releases?per_page=10');
      pausedUntil = reply && limitOf(reply);
      const releases = reply?.status === 200 ? releasesSchema.safeParse(reply.data).data : undefined;
      const latest = releases?.find((release) => !release.draft && !release.prerelease && release.published_at);
      if (!releases) missed.push('release');
      else if (latest?.published_at) {
        const title = oneLine(latest.name || latest.tag_name) || latest.tag_name;
        items.push({ kind: 'release', title, url: urlFrom(site, latest.html_url, url), at: latest.published_at });
      }
    } else missed.push('release');
    if (pausedUntil === null) {
      const reply = await ask('/commits?per_page=1');
      pausedUntil = reply && limitOf(reply);
      const commits = reply?.status === 200 ? commitsSchema.safeParse(reply.data).data : undefined;
      const last = commits?.[0];
      const at = last?.commit.committer?.date ?? last?.commit.author?.date;
      if (last && at) {
        const title = oneLine(last.commit.message) || last.sha.slice(0, 7);
        items.push({ kind: 'commit', title, url: urlFrom(site, last.html_url, url), at });
      } else if (!commits && reply?.status !== 409) missed.push('commit'); // 409: репозиторий пустой.
    } else missed.push('commit');

    const values = { stars: counts.stargazers_count, forks: counts.forks_count, openIssues: counts.open_issues_count };
    return { ok: true, data: { name, url, values, hidden: [], items }, missed, pausedUntil };
  },
};
