import { vi } from 'vitest';
import type { DemoApi } from './answers';

export interface Asked {
  url: string;
  headers: Record<string, string>;
}

/** Подменяет fetch ответами по части адреса. `null` вместо ответа: сеть пропала. */
export function fakeFetch(api: DemoApi | null) {
  const asked: Asked[] = [];
  const state = { api };
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    asked.push({ url, headers: init.headers as Record<string, string> });
    if (!state.api) return Promise.reject(new TypeError('Failed to fetch'));
    const reply = Object.entries(state.api).find(([part]) => url.includes(part))?.[1] ?? { status: 404, body: {} };
    const body = typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body);
    return Promise.resolve(new Response(body, { status: reply.status ?? 200, headers: reply.headers }));
  });
  return { asked, answer: (next: DemoApi | null) => (state.api = next) };
}
