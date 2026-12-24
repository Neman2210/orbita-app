import { useCallback, useEffect, useRef, useState } from 'react';
import { RecordOutdatedError, repos } from '@/data';
import { askClaude } from './claude';
import { pickOption, say, type Outcome, type Reply, type Services, type Session } from './dialogue';
import { clockAt, type Question } from './draft';
import { save, undo, type Added } from './write';

export interface Message extends Reply {
  id: number;
  from: 'me' | 'app';
  /** Записи этого сообщения уже отменены. */
  isUndone?: boolean;
}

interface Chat {
  messages: Message[];
  session: Session;
  /** Набранное, но не отправленное. */
  text: string;
}

const empty: Chat = { messages: [], session: [], text: '' };
/** Разговор переживает закрытие окна, но не перезапуск: вопрос без ответа не должен пропасть. */
let kept: Chat = empty;
let lastId = 0;

/** Только для тестов. */
export const forgetChat = () => void (kept = empty);

const folders = async () => (await repos.folders.list()).map(({ id, name }) => ({ id, name }));

export function useAssistant() {
  const [chat, setChat] = useState(kept);
  const [isBusy, setBusy] = useState(false);
  const running = useRef<AbortController | null>(null);

  const change = useCallback((next: (chat: Chat) => Chat) => {
    kept = next(kept);
    setChat(kept);
  }, []);
  const setText = useCallback((text: string) => change((current) => ({ ...current, text })), [change]);

  // Окно закрыли, пока думает Claude: ответ уже некому показать, поэтому он ничего не запишет.
  useEffect(() => () => running.current?.abort(), []);

  const run = async (mine: string, action: (services: Services) => Promise<Outcome>) => {
    if (running.current) return;
    const controller = new AbortController();
    running.current = controller;
    setBusy(true);
    change((current) => ({ ...current, text: '', messages: [...current.messages, { id: ++lastId, from: 'me', text: mine }] }));
    let outcome: Outcome;
    try {
      outcome = await action({ clock: () => clockAt(new Date()), folders, ask: askClaude, save, signal: controller.signal });
    } catch {
      outcome = { session: kept.session, replies: [{ text: 'Что-то пошло не так, ничего не записал. Попробуй ещё раз.', again: mine }] };
    }
    const again = outcome.replies.find((reply) => reply.again)?.again ?? '';
    change((current) => ({
      session: outcome.session,
      messages: [...current.messages, ...outcome.replies.map((reply) => ({ ...reply, id: ++lastId, from: 'app' as const }))],
      text: current.text || again,
    }));
    running.current = null;
    setBusy(false);
  };

  const send = (text: string) => (text.trim() ? run(text.trim(), (services) => say(kept.session, text, services)) : Promise.resolve());
  const pick = (question: Question, value: string) =>
    run(question.options.find((option) => option.value === value)?.label ?? '', (services) => pickOption(kept.session, question, value, services));

  const revert = async (id: number, added: readonly Added[]) => {
    try {
      await undo(added);
      change((current) => ({ ...current, messages: current.messages.map((message) => (message.id === id ? { ...message, isUndone: true } : message)) }));
    } catch (error) {
      const text = error instanceof RecordOutdatedError ? 'Запись изменена в новой версии. Обнови приложение, чтобы её убрать.' : 'Не получилось отменить. Попробуй ещё раз.';
      change((current) => ({ ...current, messages: [...current.messages, { id: ++lastId, from: 'app', text }] }));
    }
  };
  const tell = (text: string) => change((current) => ({ ...current, messages: [...current.messages, { id: ++lastId, from: 'app', text }] }));

  return { ...chat, question: chat.session[0]?.question, isBusy, setText, send, pick, revert, tell, stop: () => running.current?.abort() };
}
