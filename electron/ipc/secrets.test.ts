// @vitest-environment node
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

type Handler = (...args: unknown[]) => unknown;
const handlers = vi.hoisted(() => new Map<string, Handler>());
const state = vi.hoisted(() => ({ folder: '', available: true, broken: false }));
const secret = 'очень-тайное-значение';

vi.mock('electron', () => ({
  app: { getPath: () => state.folder, isPackaged: true },
  safeStorage: {
    isEncryptionAvailable: () => state.available,
    encryptString: (value: string) => {
      if (state.broken) throw new Error(`не шифруется ${value}`);
      return Buffer.from([...Buffer.from(value)].map((byte) => byte ^ 0x5a));
    },
    decryptString: (data: Buffer) => {
      if (state.broken) throw new Error('чужой профиль');
      return Buffer.from([...data].map((byte) => byte ^ 0x5a)).toString();
    },
  },
}));
vi.mock('./guard.ts', () => ({ handle: (channel: string, _args: unknown, run: Handler) => handlers.set(channel, run) }));

const { registerSecrets } = await import('./secrets.ts');
const call = (channel: string, ...args: unknown[]) => Promise.resolve(handlers.get(`secrets:${channel}`)?.(...args));
const path = () => join(state.folder, 'secrets.json');

beforeEach(async () => {
  Object.assign(state, { folder: await mkdtemp(join(tmpdir(), 'orbita-secrets-')), available: true, broken: false });
  registerSecrets();
});
afterEach(() => rm(state.folder, { recursive: true, force: true }));

it('хранит зашифрованным, переживает перезапуск и битый файл, удаляет и из копии', async () => {
  await call('set', 'github', secret);
  await call('set', '__proto__', 'второй');
  expect(await readFile(path(), 'utf8')).not.toContain(secret);
  await writeFile(path(), '{"values":[[');
  registerSecrets();
  expect(await call('get', 'github')).toBe(secret);
  expect(await call('get', '__proto__')).toBe('второй');
  await call('delete', 'github');
  const left = (await readFile(path(), 'utf8')) + (await readFile(`${path()}.bak`, 'utf8'));
  expect(left).not.toContain('github');
  expect(await call('get', 'github')).toBeNull();
});

it('без шифрования ключ живёт только в памяти, на диск не попадает', async () => {
  state.available = false;
  expect(await call('is-persistent')).toBe(false);
  await call('set', 'github', secret);
  expect(await call('get', 'github')).toBe(secret);
  await expect(readFile(path())).rejects.toThrow();
  registerSecrets();
  expect(await call('get', 'github')).toBeNull();
});

it('значение не попадает в ошибку, а нечитаемый ключ считается отсутствующим', async () => {
  await call('set', 'github', secret);
  state.broken = true;
  expect(await call('get', 'github')).toBeNull();
  const error = await call('set', 'github', secret).then(() => null, String);
  expect(error).toContain('не смогла зашифровать');
  expect(error).not.toContain(secret);
});
