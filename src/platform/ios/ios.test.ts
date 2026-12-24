import { beforeEach, expect, it, vi } from 'vitest';
import { iosPlatform } from '.';
import { native } from './native';
import { decodePage } from './text';

vi.mock('./native', () => ({
  native: Object.fromEntries(
    [
      'open', 'secretsAvailable', 'secretGet', 'secretSet', 'secretDelete',
      'campusLogin', 'campusGet', 'campusLogout', 'httpRequest', 'httpCancel', 'widgetsPublish', 'widgetsMarks', 'widgetsInstalled',
      'speechStart', 'speechStop',
    ].map((name) => [name, vi.fn()]),
  ),
}));

const mock = vi.mocked(native);
const base64 = (bytes: Iterable<number>) => btoa(String.fromCharCode(...bytes));
const page = { ok: true, status: 200, finalUrl: 'https://site.test/', contentType: 'text/html', body: '' } as const;
const input = { url: 'https://site.test/', method: 'GET', timeoutMs: 1_000 } as const;

beforeEach(() => {
  vi.resetAllMocks();
  mock.secretsAvailable.mockResolvedValue({ value: true });
  mock.httpCancel.mockResolvedValue(undefined);
});

it('ярлык открывается ссылкой, без ссылки честно отказывает', async () => {
  mock.open.mockResolvedValue({ ok: true });
  expect(await iosPlatform.openTarget({ kind: 'launcherItem', id: 'a', url: 'tg://' })).toEqual({ ok: true });
  expect(mock.open).toHaveBeenCalledExactlyOnceWith({ url: 'tg://' });
  expect(await iosPlatform.openTarget({ kind: 'launcherItem', id: 'a', url: null })).toMatchObject({ reason: 'unsupported' });
  expect(mock.open).toHaveBeenCalledOnce();
});

it('Telegram не установлен: понятная причина', async () => {
  mock.open.mockResolvedValue({ ok: false, code: 'not-installed' });
  expect(await iosPlatform.openTarget({ kind: 'url', url: 'tg://' })).toEqual({
    ok: false,
    reason: 'not-found',
    message: 'Приложение не установлено на этом iPhone.',
  });
});

it('ключи лежат в связке ключей', async () => {
  mock.secretGet.mockResolvedValue({ value: 'v' });
  expect(await iosPlatform.secrets.isPersistent()).toBe(true);
  await iosPlatform.secrets.set('k', 'v');
  expect(mock.secretSet).toHaveBeenCalledExactlyOnceWith({ key: 'k', value: 'v' });
  expect(await iosPlatform.secrets.get('k')).toBe('v');
  await iosPlatform.secrets.delete('k');
  expect(mock.secretDelete).toHaveBeenCalledExactlyOnceWith({ key: 'k' });
});

it('без связки ключей значение живёт только в памяти', async () => {
  mock.secretsAvailable.mockResolvedValue({ value: false });
  expect(await iosPlatform.secrets.isPersistent()).toBe(false);
  await iosPlatform.secrets.set('k', 'v');
  expect(await iosPlatform.secrets.get('k')).toBe('v');
  await iosPlatform.secrets.delete('k');
  expect(await iosPlatform.secrets.get('k')).toBeNull();
  expect(mock.secretSet).not.toHaveBeenCalled();
  expect(mock.secretGet).not.toHaveBeenCalled();
});

it('отказ связки ключей не прячется', async () => {
  mock.secretSet.mockRejectedValue(new Error('Не удалось сохранить ключ'));
  await expect(iosPlatform.secrets.set('k', 'v')).rejects.toThrow('сохранить');
  mock.secretGet.mockResolvedValue({ value: null });
  expect(await iosPlatform.secrets.get('k')).toBeNull();
});

it('кампус: нет сети и нет ответа это разные причины', async () => {
  mock.campusGet.mockResolvedValueOnce({ ok: false, code: 'offline' });
  expect(await iosPlatform.campus.get('/ru')).toMatchObject({ reason: 'offline', message: 'Нет сети.' });
  mock.campusGet.mockResolvedValueOnce({ ok: false, code: 'timeout' });
  expect(await iosPlatform.campus.get('/ru')).toMatchObject({ reason: 'timeout', message: 'Кампус не ответил вовремя.' });
  mock.campusGet.mockResolvedValueOnce({ ...page, body: 'текст' });
  expect(await iosPlatform.campus.get('/ru')).toMatchObject({ ok: true, body: 'текст' });
});

it('вход: закрытое окно и чужой сайт', async () => {
  expect(iosPlatform.campus.available).toBe(true);
  mock.campusLogin.mockResolvedValueOnce({ ok: false, code: 'cancelled' });
  expect(await iosPlatform.campus.openLogin()).toMatchObject({ reason: 'cancelled', message: 'Вход в кампус не завершён.' });
  mock.campusLogin.mockResolvedValueOnce({ ok: false, code: 'foreign', site: 'https://login.test' });
  expect(await iosPlatform.campus.openLogin()).toEqual({
    ok: false,
    reason: 'denied',
    message: 'Вместо входа кампус отправил на login.test. Приложение туда не переходит.',
  });
  mock.campusLogin.mockResolvedValueOnce({ ok: true });
  expect(await iosPlatform.campus.openLogin()).toEqual({ ok: true });
  mock.campusLogout.mockResolvedValueOnce({ ok: false, code: 'logout' });
  expect(await iosPlatform.campus.logout()).toMatchObject({ reason: 'failed' });
});

it('открытая страница: байты превращаются в текст', async () => {
  mock.httpRequest.mockResolvedValue({ ...page, body: base64(new TextEncoder().encode('привет')) });
  expect(await iosPlatform.http.request(input)).toEqual({ ...page, body: 'привет' });
  expect(mock.httpRequest).toHaveBeenCalledExactlyOnceWith({ id: expect.any(String) as string, ...input });
  mock.httpRequest.mockResolvedValue({ ok: false, code: 'local' });
  expect(await iosPlatform.http.request(input)).toMatchObject({ ok: false, reason: 'denied' });
});

it('сигнал отмены уходит с id запроса', async () => {
  let finish: (value: { ok: false; code: 'cancelled' }) => void = () => undefined;
  mock.httpRequest.mockReturnValue(new Promise((resolve) => (finish = resolve)));
  const controller = new AbortController();
  const pending = iosPlatform.http.request({ ...input, signal: controller.signal });
  controller.abort();
  expect(mock.httpCancel).toHaveBeenCalledExactlyOnceWith({ id: mock.httpRequest.mock.calls[0]?.[0].id });
  finish({ ok: false, code: 'cancelled' });
  expect(await pending).toMatchObject({ reason: 'cancelled' });
  expect(await iosPlatform.http.request({ ...input, signal: controller.signal })).toMatchObject({ reason: 'cancelled' });
  expect(mock.httpRequest).toHaveBeenCalledOnce();
});

it('кодировка: заголовок, затем документ, затем UTF-8', () => {
  const windows1251 = [0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2];
  expect(decodePage(base64(windows1251), 'text/html; charset=windows-1251')).toBe('Привет');
  const meta = [...new TextEncoder().encode('<meta charset="windows-1251">'), ...windows1251];
  expect(decodePage(base64(meta), 'text/html')).toContain('Привет');
  expect(decodePage(base64(new TextEncoder().encode('Привет')), 'text/html; charset=no-such')).toBe('Привет');
  expect(decodePage('', '')).toBe('');
});

it('снимок виджетов уходит нативной части, отказ приходит значением', async () => {
  mock.widgetsPublish.mockResolvedValueOnce({ ok: true });
  expect(await iosPlatform.phoneWidgets?.publish('{"version":1}', ['a'])).toEqual({ ok: true });
  expect(mock.widgetsPublish).toHaveBeenCalledExactlyOnceWith({ snapshot: '{"version":1}', settled: ['a'] });
  mock.widgetsPublish.mockResolvedValueOnce({ ok: false, code: 'failed' });
  expect(await iosPlatform.phoneWidgets?.publish('{}', [])).toMatchObject({ ok: false, reason: 'failed' });
  mock.widgetsMarks.mockResolvedValueOnce({ ok: true, marks: ['a', 'мусор'] });
  expect(await iosPlatform.phoneWidgets?.marks()).toEqual(['a', 'мусор']);
  // Недоступная связка ключей это не «отметок нет».
  mock.widgetsMarks.mockResolvedValueOnce({ ok: false, code: 'failed' });
  await expect(iosPlatform.phoneWidgets?.marks()).rejects.toThrow('failed');
});

it('заметки нужны, только когда стоит «Мой день», а ошибка системы это не «нет»', async () => {
  const kinds = (...list: string[]) => mock.widgetsInstalled.mockResolvedValueOnce({ ok: true, kinds: list });
  kinds();
  expect(await iosPlatform.phoneWidgets?.showsNotes()).toBe(false);
  kinds('app.orbita.plan', 'app.orbita.launch');
  expect(await iosPlatform.phoneWidgets?.showsNotes()).toBe(false);
  kinds('app.orbita.plan', 'app.orbita.board');
  expect(await iosPlatform.phoneWidgets?.showsNotes()).toBe(true);
  mock.widgetsInstalled.mockResolvedValueOnce({ ok: false, code: 'failed' });
  await expect(iosPlatform.phoneWidgets?.showsNotes()).rejects.toThrow('failed');
});

function listening() {
  const events = { onText: vi.fn(), onEnd: vi.fn(), onFail: vi.fn() };
  mock.speechStart.mockResolvedValue('1');
  mock.speechStop.mockResolvedValue(undefined);
  const { speech } = iosPlatform;
  if (speech?.kind !== 'listen') throw new Error('Нет голосового ввода');
  const stop = speech.listen(events);
  const [options, send] = mock.speechStart.mock.lastCall ?? [];
  if (!options || !send) throw new Error('Запись не началась');
  return { ...events, stop, send, id: options.id };
}

it('голос: текст по ходу, остановка по id, итог один раз', () => {
  const { onText, onEnd, onFail, stop, send, id } = listening();
  send({ type: 'text', text: 'завтра' });
  send({ type: 'text', text: 'завтра встреча' });
  expect(onText.mock.calls).toEqual([['завтра'], ['завтра встреча']]);
  stop();
  expect(mock.speechStop).toHaveBeenCalledExactlyOnceWith({ id });
  expect(onEnd).not.toHaveBeenCalled();
  send({ type: 'end', text: 'Завтра встреча.' });
  send({ type: 'end', text: 'ещё раз' });
  send({ type: 'text', text: 'поздно' });
  send({ type: 'fail', code: 'failed' });
  stop();
  expect(onEnd).toHaveBeenCalledExactlyOnceWith('Завтра встреча.');
  expect(onText).toHaveBeenCalledTimes(2);
  expect(onFail).not.toHaveBeenCalled();
  expect(mock.speechStop).toHaveBeenCalledOnce();
});

it('голос: у отказов свои причины и русский текст', () => {
  for (const [code, reason, message] of [
    ['mic-denied', 'denied', 'Микрофон'],
    ['speech-denied', 'denied', 'Распознавание речи'],
    ['mic-busy', 'failed', 'занят'],
    ['offline', 'offline', 'речь'],
  ] as const) {
    const { onFail, send } = listening();
    send({ type: 'fail', code });
    expect(onFail).toHaveBeenCalledExactlyOnceWith({ ok: false, reason, message: expect.stringContaining(message) as string });
  }
});

it('голос: сбой моста тоже заканчивает запись одним отказом', async () => {
  const first = listening();
  first.send(null);
  expect(first.onFail).toHaveBeenCalledOnce();
  const second = listening();
  mock.speechStop.mockRejectedValue(new Error('мост'));
  second.stop();
  await vi.waitFor(() => expect(second.onFail).toHaveBeenCalledOnce());
  second.send({ type: 'end', text: 'поздно' });
  expect(second.onEnd).not.toHaveBeenCalled();
});
