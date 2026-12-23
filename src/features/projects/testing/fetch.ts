import { afterEach, expect, vi } from 'vitest';
import type { DemoApi, DemoReply } from './answers';

/**
 * Общий запрет: настоящего fetch в этих тестах нет вообще. Он снят при загрузке файла, поэтому и `unstubAllGlobals`
 * возвращает запрет, а не сеть. Каждое неподменённое обращение роняет свой тест.
 */
const leaked: string[] = [];
globalThis.fetch = (input) => {
  leaked.push(input instanceof Request ? input.url : input.toString());
  return Promise.reject(new TypeError('Сеть в тестах запрещена'));
};
afterEach(() => expect(leaked.splice(0)).toEqual([]));

export interface Asked {
  url: string;
  headers: Record<string, string>;
  redirect: RequestRedirect | undefined;
}
type Answer = (url: string, headers: Record<string, string>) => DemoReply | null | Promise<DemoReply | null>;

const fromApi =
  (api: DemoApi | null): Answer =>
  (url) =>
    api && (Object.entries(api).find(([part]) => url.includes(part))?.[1] ?? { status: 404, body: {} });

/** Подменяет fetch ответами по части адреса или функцией. `null` вместо ответа: сеть пропала. Отмену не замечает: ответ всегда доходит. */
export function fakeFetch(api: DemoApi | null | Answer) {
  const asked: Asked[] = [];
  const pick = (next: typeof api): Answer => (typeof next === 'function' ? next : fromApi(next));
  let answer = pick(api);
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const headers = init.headers as Record<string, string>;
    asked.push({ url, headers, redirect: init.redirect });
    const reply = await answer(url, headers);
    if (!reply) throw new TypeError('Failed to fetch');
    const body = typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body);
    return new Response(body, { status: reply.status ?? 200, headers: reply.headers });
  });
  return { asked, answer: (next: typeof api) => (answer = pick(next)) };
}
