import { expect, launch, test } from './helpers.ts';

test('закрытие сразу после последней буквы не теряет текст', async ({ userData }) => {
  test.setTimeout(120_000);
  let written = '';
  /** Как закончилось: окно закрыли, приложение вышло, процесс убили через 300 мс или в тот же миг. */
  for (const end of ['window', 'quit', 'kill later', 'kill now', null] as const) {
    const app = await launch(userData);
    const view = await app.firstWindow();
    await view.getByRole('link', { name: 'Заметки' }).click();
    if (written) await view.locator('main li a').first().click();
    else await view.getByRole('button', { name: 'Новая запись' }).click();
    const text = view.locator('.tiptap');
    await expect(text).toHaveText(written);
    if (end) {
      await text.click();
      await view.keyboard.press('Control+End');
      const word = `${end}.`;
      await view.keyboard.type(word);
      written += word;
      if (end === 'window') await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close());
      if (end === 'kill later') await view.waitForTimeout(300);
      if (end.startsWith('kill')) app.process().kill();
    }
    await app.close().catch(() => undefined);
  }
});
