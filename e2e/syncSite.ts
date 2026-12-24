import type { BrowserContext, Page } from '@playwright/test';
import type { PushItem } from '../src/sync/protocol.ts';
import { MemoryServer } from '../src/sync/testing/memoryServer.ts';

export const project = 'https://demo.supabase.co';
export const publicKey = 'sb_publishable_demo';
export const password = 'придуманный-пароль';
const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** Выдуманный проект Supabase: вход и две функции поверх тестового сервера. В сеть ничего не уходит. */
export async function fakeSupabase(context: BrowserContext, server = new MemoryServer()) {
  const requests: string[] = [];
  const state = { broken: null as { status: number; body: object } | null };
  await context.route('https://*.supabase.co/**', async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    const reply = (status: number, body: unknown) => route.fulfill({ status, headers, json: body });
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    requests.push(pathname);
    const body = (request.postDataJSON() ?? {}) as Record<string, unknown>;
    if (pathname === '/auth/v1/token') {
      if (body.password !== password) return reply(400, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
      const expires = Math.floor(Date.now() / 1000) + 3600;
      const email = String(body.email);
      const token = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: email, exp: expires, role: 'authenticated' })}.подпись`;
      return reply(200, {
        access_token: encodeURI(token),
        token_type: 'bearer',
        expires_in: 3600,
        expires_at: expires,
        refresh_token: 'refresh',
        user: { id: email, email, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-12-24T00:00:00Z' },
      });
    }
    if (pathname === '/auth/v1/logout') return route.fulfill({ status: 204, headers });
    if (state.broken) return reply(state.broken.status, state.broken.body);
    const payload = (request.headers().authorization ?? '').split('.')[1];
    const user = payload ? (JSON.parse(Buffer.from(payload, 'base64url').toString()) as { sub: string }).sub : null;
    const api = server.connect(user);
    if (pathname === '/rest/v1/rpc/orbita_push') return reply(200, await api.push(JSON.parse(String(body.p_items)) as PushItem[]));
    if (pathname === '/rest/v1/rpc/orbita_pull') return reply(200, await api.pull(Number(body.p_after)));
    return reply(404, {});
  });
  return { server, requests, state };
}

export const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
/** Состояние синхронизации, а не область сообщений: у неё та же роль. */
export const card = (page: Page) => page.locator('main').getByRole('status');
export const status = (page: Page, name: string | RegExp) => card(page).getByRole('heading', { name });
export const synced = /^Синхронизировано /;

export async function signIn(page: Page, email = 'one@example.com', secret = password) {
  await page.getByLabel('Адрес проекта').fill(project);
  await page.getByLabel('Публичный ключ').fill(publicKey);
  await page.getByLabel('Почта').fill(email);
  await page.getByLabel('Пароль').fill(secret);
  // В приложении для ПК такая же кнопка есть у кампуса.
  await page.locator('form').getByRole('button', { name: 'Войти', exact: true }).click();
}
