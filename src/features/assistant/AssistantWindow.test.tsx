import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { repos } from '@/data';
import { setPlatformForTests, type ActionResult, type SpeechApi, type SpeechEvents } from '@/platform';
import { webPlatform } from '@/platform/web';
import AssistantWindow from './AssistantWindow';
import { forgetChat } from './useAssistant';

beforeAll(() => {
  // В jsdom нет модальных окон: здесь проверяем голос и поле, а окно видно в e2e.
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  window.matchMedia = (query) => ({ matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined }) as unknown as MediaQueryList;
});
beforeEach(() => forgetChat());
afterEach(() => setPlatformForTests(undefined));

function show(speech?: SpeechApi) {
  setPlatformForTests({ ...webPlatform, ...(speech && { speech }) });
  return render(
    <MemoryRouter>
      <AssistantWindow onClose={() => undefined} />
    </MemoryRouter>,
  );
}
const field = () => screen.getByLabelText('Что записать');

function listener() {
  let events: SpeechEvents | undefined;
  const stop = vi.fn();
  const speech: SpeechApi = {
    kind: 'listen',
    listen: (given) => {
      events = given;
      return stop;
    },
  };
  return { speech, stop, tell: (run: (events: SpeechEvents) => void) => act(() => void (events && run(events))) };
}

it('нет голоса: кнопки микрофона нет', () => {
  show();
  expect(screen.queryByRole('button', { name: 'Сказать голосом' })).toBeNull();
});

it('iPhone: текст по ходу, итог остаётся в поле и сам не отправляется', async () => {
  const user = userEvent.setup();
  const { speech, stop, tell } = listener();
  show(speech);
  await user.type(field(), 'завтра');
  await user.click(screen.getByRole('button', { name: 'Сказать голосом' }));
  tell((events) => events.onText('в девять'));
  expect(field()).toHaveValue('завтра в девять');
  await user.click(screen.getByRole('button', { name: 'Закончить диктовку' }));
  expect(stop).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Дописываю сказанное…')).toBeVisible();
  tell((events) => events.onEnd('в девять утра встреча'));
  expect(field()).toHaveValue('завтра в девять утра встреча');
  expect(await repos.tasks.list()).toEqual([]);
});

it('iPhone: ничего не сказано и отказ в доступе объясняются, набранное цело', async () => {
  const user = userEvent.setup();
  const { speech, tell } = listener();
  show(speech);
  await user.type(field(), 'завтра');
  await user.click(screen.getByRole('button', { name: 'Сказать голосом' }));
  tell((events) => events.onEnd(''));
  expect(screen.getByText(/Ничего не услышал/)).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Сказать голосом' }));
  tell((events) => events.onFail({ ok: false, reason: 'denied', message: 'Нет доступа к микрофону' }));
  expect(screen.getByText('Нет доступа к микрофону')).toBeInTheDocument();
  expect(field()).toHaveValue('завтра');
});

it('iPhone: закрытие окна отпускает микрофон, поздний итог ничего не меняет', async () => {
  const user = userEvent.setup();
  const { speech, stop, tell } = listener();
  const first = show(speech);
  await user.click(screen.getByRole('button', { name: 'Сказать голосом' }));
  first.unmount();
  expect(stop).toHaveBeenCalledTimes(1);
  tell((events) => events.onEnd('поздний текст'));
  show(speech);
  expect(field()).toHaveValue('');
});

it('Windows: фокус в поле до вызова, видно ожидание и причину отказа', async () => {
  const user = userEvent.setup();
  let answer: (result: ActionResult) => void = () => undefined;
  const openTyping = vi.fn(() => {
    expect(field()).toHaveFocus();
    return new Promise<ActionResult>((resolve) => void (answer = resolve));
  });
  show({ kind: 'system', openTyping });
  const button = screen.getByRole('button', { name: 'Сказать голосом' });
  await user.click(button);
  expect(screen.getByText(/Открываю голосовой ввод/)).toBeVisible();
  // Второе нажатие, пока открывается, выключило бы ввод обратно.
  await user.click(button);
  expect(openTyping).toHaveBeenCalledTimes(1);
  act(() => answer({ ok: false, reason: 'failed', message: 'Голосовой ввод выключен' }));
  await waitFor(() => expect(screen.getByText('Голосовой ввод выключен')).toBeInTheDocument());
});
