import { defineSetting, z } from '@/data';

export type Project = {
  /** `https://<проект>.supabase.co` */
  url: string;
  /** Публичный ключ: `sb_publishable_…` или старый `anon`. */
  key: string;
};

/** Не секрет: публичный ключ ничего не открывает без входа. Остаётся на этом устройстве. */
export const projectSetting = defineSetting<Project | null>({
  key: 'sync.project',
  schema: z.object({ url: z.string(), key: z.string() }).nullable(),
  fallback: null,
  scope: 'device',
});

export type ProjectCheck = { ok: true; project: Project } | { ok: false; field: 'url' | 'key'; message: string };

/** Другие адреса закрывает CSP, поэтому свой домен не подойдёт. */
const host = /^[a-z0-9-]+\.supabase\.co$/;

/** Содержимое ключа старого вида (JWT). Подпись не проверяется: нужен только вид ключа. */
function readJwt(key: string): Record<string, unknown> | null {
  const [, payload, signature] = key.split('.');
  if (!payload || !signature) return null;
  try {
    const value: unknown = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const secretKey = 'Это секретный ключ: он открывает все данные проекта в обход защиты. Сюда нужен публичный (publishable или anon).';

/** Проверка до первого запроса: секретный ключ не должен уйти ни в сеть, ни в хранилище. */
export function checkProject(rawUrl: string, rawKey: string): ProjectCheck {
  const [urlText, key] = [rawUrl.trim(), rawKey.trim()];
  const withScheme = /^[a-z]+:\/\//i.test(urlText) ? urlText : `https://${urlText}`;
  const url = URL.canParse(withScheme) ? new URL(withScheme) : null;
  const badUrl = (message: string) => ({ ok: false, field: 'url', message }) as const;
  if (url && url.protocol !== 'https:') return badUrl('Адрес должен начинаться с https://');
  if (!url || !host.test(url.hostname) || url.port || url.username || url.password) {
    return badUrl('Нужен адрес проекта вида https://abcd1234.supabase.co');
  }

  const badKey = (message: string) => ({ ok: false, field: 'key', message }) as const;
  if (/^sb_secret_/i.test(key)) return badKey(secretKey);
  const jwt = readJwt(key);
  if (jwt && jwt.role !== 'anon') {
    return badKey(jwt.role === 'service_role' ? secretKey : 'Это не публичный ключ. Нужен publishable или anon.');
  }
  if (jwt && typeof jwt.ref === 'string' && jwt.ref !== url.hostname.split('.')[0]) {
    return badKey('Этот ключ от другого проекта Supabase.');
  }
  if (!jwt && !/^sb_publishable_[\w-]+$/.test(key)) return badKey('Публичный ключ начинается с sb_publishable_ или с eyJ.');
  return { ok: true, project: { url: `https://${url.hostname}`, key } };
}
