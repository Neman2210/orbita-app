export interface Reply {
  status: number;
  header: (name: string) => string | null;
  /** `undefined`, если ответ не JSON. */
  data: unknown;
}

const timeoutMs = 20_000;

/**
 * `null`: связи нет или ответ не дошёл. Ключ передаётся только заголовком: адрес виден в журналах и ошибках.
 * Идёт обычным fetch, а не через `platform.http`: тот не пропускает заголовок с ключом и не отдаёт заголовки ответа,
 * а оба API разрешают запросы со страниц.
 */
export async function getJson(url: string, headers: Record<string, string>): Promise<Reply | null> {
  // Без сети запрос не начинаем: браузер записал бы ошибку в консоль.
  if (!navigator.onLine) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      headers,
      signal: controller.signal,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
    });
    const text = await response.text();
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      data = undefined;
    }
    return { status: response.status, header: (name) => response.headers.get(name), data };
  } catch {
    // Текст ошибки не сохраняем и не показываем: в нём бывают подробности запроса.
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Адрес с нужного сайта или запасной: чужая ссылка из ответа на экран не попадает. */
export const urlFrom = (origin: string, value: string, fallback: string): string =>
  URL.canParse(value) && new URL(value).origin === origin ? value : fallback;

/** Первая строка без лишних пробелов, не длиннее 200 знаков. */
export const oneLine = (text: string): string => (text.trim().split('\n')[0] ?? '').trim().slice(0, 200);

const minute = 60_000;
/** Часы устройства могут врать, поэтому пауза не короче минуты и не длиннее `max`. */
export const pauseUntil = (at: number, max: number): number =>
  Math.min(Math.max(at, Date.now() + minute), Date.now() + max);
