import { expect, launch, test } from './helpers.ts';
test('быстрое закрытие Electron', async ({ userData }) => {
  test.setTimeout(120_000);
  let expected = '';
  for (let step = 1; step <= 5; step++) {
    const app = await launch(userData);
    const view = await app.firstWindow();
    const problems: string[] = [];
    view.on('console', (m) => {
      if (['error', 'warning'].includes(m.type())) problems.push(m.text());
    });
    await expect(view.locator('main h1')).toBeVisible();
    await view.getByRole('link', { name: 'Заметки' }).click();
    if (step === 1) await view.getByRole('button', { name: 'Новая запись' }).click();
    else await view.locator('main li a').first().click();
    const text = view.locator('.tiptap');
    await expect(text).toBeVisible();
    await expect(text).toHaveText(expected);
    await text.click();
    await view.waitForTimeout(400);
    await view.keyboard.press('Control+End');
    await view.keyboard.type(`шаг${step}.`);
    expected += `шаг${step}.`;
    if (step === 3) await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close());
    else if (step === 4) {
      await view.waitForTimeout(500);
      app.process().kill();
    }
    await app.close().catch(() => undefined);
    expect(problems).toEqual([]);
  }
  const app = await launch(userData);
  const view = await app.firstWindow();
  await view.getByRole('link', { name: 'Заметки' }).click();
  await view.locator('main li a').first().click();
  await expect(view.locator('.tiptap')).toHaveText(expected);
  const opened = await view.evaluate(async () => {
    const id = location.pathname;
    await window.orbita?.openSection('/notes');
    await window.orbita?.openSection(id);
    return id;
  });
  await expect(view).toHaveURL('app://orbita' + opened);
  await app.close();
});
