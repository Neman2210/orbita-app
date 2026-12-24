import { describe, expect, it, vi } from 'vitest';
import type { SecretsApi } from '@/platform';
import { checkProject } from './project';
import { describeStatus, type StatusInput } from './status';
import { createVault } from './vault';

const jwt = (payload: object) => `eyJhbGciOiJIUzI1NiJ9.${btoa(JSON.stringify(payload)).replace(/=+$/, '')}.подпись`;
const url = 'https://demo.supabase.co';

describe('адрес и ключ', () => {
  it('принимает публичные ключи и приводит адрес к началу', () => {
    for (const key of ['sb_publishable_abc-DEF_1', jwt({ role: 'anon', ref: 'demo' })]) {
      expect(checkProject(` ${url}/rest/v1/ `, ` ${key} `)).toEqual({ ok: true, project: { url, key } });
    }
    expect(checkProject('demo.supabase.co', 'sb_publishable_a')).toMatchObject({ ok: true, project: { url } });
  });

  it('отклоняет секретные и чужие ключи и не повторяет их в сообщении', () => {
    for (const key of [jwt({ role: 'service_role', ref: 'demo' }), 'sb_secret_abcdef']) {
      const result = checkProject(url, key);
      expect(result).toMatchObject({ ok: false, field: 'key', message: expect.stringContaining('секретный') as string });
      expect(JSON.stringify(result)).not.toContain(key);
    }
    for (const key of ['', 'abc', jwt({ role: 'authenticated' }), jwt({ role: 'anon', ref: 'other' }), 'a.b.c']) {
      expect(checkProject(url, key), key).toMatchObject({ ok: false, field: 'key' });
    }
  });

  it('пускает только https и только проекты Supabase', () => {
    for (const bad of ['http://demo.supabase.co', 'https://example.com', 'https://demo.supabase.co.evil.com', 'https://a:b@demo.supabase.co', 'https://demo.supabase.co:8443', 'javascript:alert(1)', '']) {
      expect(checkProject(bad, 'sb_publishable_a'), bad).toMatchObject({ ok: false, field: 'url' });
    }
  });
});

describe('хранение сессии', () => {
  const secrets = (persistent: boolean) => {
    const saved = new Map<string, string>();
    const set = vi.fn((key: string, value: string) => Promise.resolve(void saved.set(key, value)));
    const api: SecretsApi = {
      isPersistent: () => Promise.resolve(persistent),
      get: (key) => Promise.resolve(saved.get(key) ?? null),
      set,
      delete: (key) => Promise.resolve(void saved.delete(key)),
    };
    return { api, saved, set };
  };

  it('до подтверждения входа в хранилище ничего нет, после выхода тоже', async () => {
    const { api, saved } = secrets(true);
    const vault = createVault(api, false);
    await vault.write('сессия');
    expect(saved.size).toBe(0);
    await vault.keep();
    expect(await createVault(api, true).read()).toBe('сессия');
    await vault.clear();
    expect(saved.size).toBe(0);
  });

  it('без постоянного хранилища сессия живёт в памяти, отказ хранилища не мешает работать', async () => {
    const { api, set } = secrets(false);
    const vault = createVault(api, true);
    await vault.write('сессия');
    expect(set).not.toHaveBeenCalled();
    expect(await vault.read()).toBe('сессия');
    const broken = createVault({ ...secrets(true).api, set: () => Promise.reject(new Error('нет')) }, true);
    await broken.write('сессия');
    expect(await broken.read()).toBe('сессия');
  });
});

it('каждому состоянию соответствует свой статус', () => {
  const input: StatusInput = {
    runtime: { session: 'in', isRunning: false, isPersistent: true, email: 'я' },
    account: { id: '1', email: 'a@b.c' },
    lastRun: { at: 1, problem: null },
    queue: { waiting: 0, rejected: 0, rejectedWhy: null, outdated: 0 },
    isOnline: true,
  };
  const title = (change: Partial<StatusInput>) => describeStatus({ ...input, ...change }).title;
  expect(title({ account: null })).toBe('Не подключено');
  expect(title({})).toMatch(/^Синхронизировано /);
  expect(title({ isOnline: false })).toBe('Нет сети');
  expect(title({ lastRun: { at: 1, problem: 'setup' } })).toBe('Не получилось синхронизировать');
  expect(title({ runtime: { ...input.runtime, session: 'out' } })).toBe('Нужно войти снова');
  const { notes } = describeStatus({ ...input, queue: { waiting: 21, rejected: 2, rejectedWhy: 'причина', outdated: 5 } });
  expect(notes).toEqual([
    'Ждёт отправки: 21 запись.',
    'Не отправлены 2 записи: причина. Попробую ещё раз позже.',
    expect.stringContaining('Ждут обновления приложения: 5 записей.'),
  ]);
});
