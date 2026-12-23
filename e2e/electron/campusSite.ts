import { createSign, generateKeyPairSync } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { demoSite, type DemoResponse } from '../../src/features/campus/engine/testing/site.ts';

/** Поддельный кампус на этом компьютере: настоящие https, cookies и перенаправления, все данные выдуманы. */

const tlv = (tag: number, ...parts: Buffer[]): Buffer => {
  const body = Buffer.concat(parts);
  const size = body.length < 128 ? [body.length] : [0x82, body.length >> 8, body.length & 0xff];
  return Buffer.concat([Buffer.from([tag, ...size]), body]);
};
const text = (tag: number, value: string) => tlv(tag, Buffer.from(value));

/** Сертификат на один запуск теста: ключей в репозитории нет. Верит ему только сессия внутри теста. */
function certificate(): { key: string; cert: string } {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const algorithm = tlv(0x30, tlv(0x06, Buffer.from('2a864886f70d01010b', 'hex')), tlv(0x05));
  const name = tlv(0x30, tlv(0x31, tlv(0x30, tlv(0x06, Buffer.from('550403', 'hex')), text(0x0c, 'Orbita test'))));
  const dates = tlv(0x30, text(0x17, '250101000000Z'), text(0x17, '490101000000Z'));
  const body = tlv(0x30, tlv(0xa0, tlv(0x02, Buffer.from([2]))), tlv(0x02, Buffer.from([1])), algorithm, name, dates, name, publicKey.export({ type: 'spki', format: 'der' }));
  const signature = createSign('sha256').update(body).sign(privateKey);
  const der = tlv(0x30, body, algorithm, tlv(0x03, Buffer.from([0]), signature));
  return {
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
    cert: `-----BEGIN CERTIFICATE-----\n${der.toString('base64').replace(/(.{64})/g, '$1\n')}\n-----END CERTIFICATE-----\n`,
  };
}

export const demoPassword = 'придуманный-пароль';

export interface CampusServer {
  port: number;
  /** Все запросы: метод и адрес. */
  requests: string[];
  site: Record<string, DemoResponse>;
  /** Сервер забывает всех, кто вошёл. */
  expire(): void;
  /** Ответы вместо обычных: `null` значит «как всегда». */
  answer: (request: IncomingMessage, response: ServerResponse) => boolean;
  close(): Promise<void>;
}

const loginPage = `<!DOCTYPE html><html lang="ru"><meta charset="utf-8"><title>Поддельный заголовок</title>
<form method="post" action="/ru/login"><input name="password" type="password"><button>Войти</button></form>
<a id="stranger" href="https://example.com/">Чужой сайт</a><a id="window" href="https://example.com/" target="_blank">Новое окно</a>
<a id="help" href="/ru/help">Помощь</a></html>`;

export async function startCampus(now: Date): Promise<CampusServer> {
  const sessions = new Set<string>();
  let count = 0;
  const server = createServer(certificate(), (request, response) => {
    const { method = '', url = '' } = request;
    state.requests.push(`${method} ${url}`);
    if (state.answer(request, response)) return;
    const send = (status: number, headers: Record<string, string | string[]>, body = '') => {
      response.writeHead(status, headers);
      response.end(body);
    };
    const html = { 'content-type': 'text/html; charset=utf-8' };
    const cookies = (request.headers.cookie ?? '').split('; ');
    const isKnown = cookies.some((cookie) => sessions.has(cookie)) && cookies.includes('strict=1');
    const path = url.split('?')[0] ?? '';

    if (path === '/ru/login' && method === 'POST') {
      let form = '';
      request.on('data', (chunk) => (form += String(chunk)));
      request.on('end', () => {
        if (new URLSearchParams(form).get('password') !== demoPassword) return send(303, { location: '/ru/login' });
        count += 1;
        sessions.add(`session=${count}`);
        // Как у настоящих сайтов: и Lax, и Strict обязаны дойти до приложения.
        const attributes = 'Path=/; Secure; HttpOnly; Max-Age=86400';
        send(303, { location: '/__queue?next=/ru', 'set-cookie': [`session=${count}; ${attributes}; SameSite=Lax`, `strict=1; ${attributes}; SameSite=Strict`] });
      });
    } else if (path === '/ru/login') send(200, html, loginPage);
    else if (path === '/__queue') send(200, html, '<!DOCTYPE html><meta http-equiv="refresh" content="0;url=/ru">Очередь');
    else if (path === '/ru/help') send(200, html, '<!DOCTYPE html><a href="/ru/login">Назад</a>');
    else if (path === '/ru/auth/clear') send(307, { location: '/ru/login', 'set-cookie': 'session=; Path=/; Max-Age=0' });
    else if (!isKnown) {
      if (path.startsWith('/api/')) send(401, { 'content-type': 'application/json' }, '{"error":"Unauthorized"}');
      else send(307, { location: '/ru/auth/clear?next=/login' });
    } else {
      const page = state.site[url];
      send(page?.status ?? 404, { 'content-type': page?.contentType ?? 'text/html' }, page?.body);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const state: CampusServer = {
    port: (server.address() as AddressInfo).port,
    requests: [],
    site: demoSite({ now }),
    expire: () => sessions.clear(),
    answer: () => false,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
  return state;
}

/** Имя кампуса ведёт на этот сервер, остальные имена университета не находятся, системный прокси не участвует. */
export const campusArgs = ({ port }: CampusServer): string[] => [
  `--host-resolver-rules=MAP campus.example.edu 127.0.0.1:${port}, MAP *.example.edu ~NOTFOUND`,
  '--no-proxy-server',
];
