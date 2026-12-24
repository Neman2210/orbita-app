import { expect, launch, test } from './helpers.ts';
import { addWidget, openSettings } from './widgetWindows.ts';

test.describe.configure({ timeout: 240_000 });

// Скрытый режим клавиш не нажимает, main только записывает просьбу.
test('голосовой ввод открывает главное окно, виджету он закрыт', async ({ userData }) => {
  const app = await launch(userData);
  const asked: string[] = [];
  app.on('console', (message) => void (message.text().startsWith('Голосовой ввод') && asked.push(message.text())));
  const view = await app.firstWindow();
  await openSettings(view);
  const widget = await addWidget(app, view, 'Топ-3', 'today-top3');

  const refused = await widget.evaluate(() => window.orbita?.speech.openTyping().then(() => 'прошло', () => 'отклонено'));
  expect(refused).toBe('отклонено');
  expect(asked).toEqual([]);

  expect(await view.evaluate(() => window.orbita?.speech.openTyping())).toEqual({ ok: true });
  await expect.poll(() => asked).toEqual(['Голосовой ввод: просили открыть']);
  await app.close();
});
