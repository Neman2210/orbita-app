import { net } from 'electron';
import { z } from 'zod';
import { createHttpClient } from '../http/client.ts';
import { handle } from './guard.ts';

/** Без Authorization, Cookie, Host и Origin: запрос всегда анонимный. */
const allowedHeaders = [
  'accept',
  'accept-language',
  'content-type',
  'if-modified-since',
  'if-none-match',
  'referer',
  'user-agent',
];

const requestSchema = z
  .strictObject({
    url: z.string().max(4_000),
    method: z.enum(['GET', 'POST']),
    headers: z
      .record(
        z.string().refine((name) => allowedHeaders.includes(name.toLowerCase())),
        z
          .string()
          .max(1_000)
          .regex(/^[\t\x20-\x7e]*$/),
      )
      .optional(),
    body: z.string().max(100_000).optional(),
    timeoutMs: z.number().int().min(100).max(60_000),
  })
  .refine(({ method, body }) => method === 'POST' || body === undefined);

/** Открытые страницы для раздела «Конкурсы». Правила доступа: electron/http/client.ts. */
export function registerHttp(): void {
  const request = createHttpClient();
  const running = new Map<string, AbortController>();

  handle('http:request', [z.uuid(), requestSchema], async (id, input) => {
    if (running.has(id)) throw new Error('Запрос с таким id уже идёт');
    const controller = new AbortController();
    running.set(id, controller);
    try {
      const result = await request({ ...input, signal: controller.signal });
      const lost = !result.ok && (result.reason === 'not-found' || result.reason === 'failed') && !net.isOnline();
      return lost ? { ok: false, reason: 'offline', message: 'Нет сети.' } : result;
    } finally {
      running.delete(id);
    }
  });
  handle('http:cancel', [z.uuid()], (id) => running.get(id)?.abort());
}
